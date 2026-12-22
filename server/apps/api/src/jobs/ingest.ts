import { NonRetriableError, referenceFunction } from "inngest";
import { Types } from "mongoose";
import { Chunk, connectDb, DocumentModel, embedMany, isQuotaExhausted, isTransientGeminiError, transcribeSegment, type EmbedInput } from "@mrag/core";
import {
  formatTimestamp,
  isMediaKind,
  MEDIA_WORKER_APP_ID,
  mediaPrefix,
  SEGMENT_MEDIA_FN_ID,
  SegmentMediaResultSchema,
  type SegmentMediaRequest,
} from "@mrag/shared";
import { maxMediaSeconds } from "../config.js";
import { prepareImage, renderPdfPages } from "../ingest/image.js";
import { extractPageTexts, splitPdfPages } from "../ingest/pdf.js";
import { extractText, splitText } from "../ingest/text.js";
import { deleteBlobPrefix, derivedPrefix, readBlob, writeBlob } from "../services/blobStore.js";
import { captionImage, captionPdfPage } from "../services/captions.js";
import { inngest } from "./client.js";
import { DocumentEventData, INGEST_REQUESTED } from "./events.js";

/** Chunks per embedding request. Media items are larger, so fewer per batch. */
const TEXT_BATCH = 16;
const MEDIA_BATCH = 6;
/** Pages with less extractable text than this get a caption from Claude Haiku. */
const MIN_PAGE_TEXT = 40;
/** Pages with more text than this also get text chunks, so long pages stay findable passage by passage. */
const TEXT_HEAVY_PAGE = 3_000;
/** PDF pages rendered to images per step (about 0.3 s a page). */
const RENDER_BATCH = 10;
/** Audio/video segments transcribed per step (in parallel), and embedded per step (one request each). */
const TRANSCRIBE_BATCH = 4;
const SEGMENT_EMBED_BATCH = 4;
/** How long ingestion waits for the media worker. */
const SEGMENT_TIMEOUT = "2h";

/** The media worker's function (another Inngest app; see server/apps/media-worker). */
const segmentMediaFn = referenceFunction({ appId: MEDIA_WORKER_APP_ID, functionId: SEGMENT_MEDIA_FN_ID });

const CLIP_TYPE = { audio: "audio/mpeg", video: "video/mp4" } as const;

/** A segment's text version: what's said, then (video) what's shown or (audio) other sounds. Never empty. */
export function segmentText(kind: "audio" | "video", t: { transcript: string; visual: string }, label: string): string {
  const parts: string[] = [];
  if (t.transcript) parts.push(kind === "video" ? `Speech:\n${t.transcript}` : t.transcript);
  if (t.visual) parts.push(kind === "video" ? `On screen: ${t.visual}` : `Sound: ${t.visual}`);
  return parts.join("\n\n") || `No speech in ${label}.`;
}

/** Minutes of audio and video the user already has, other than this document. */
async function mediaSecondsUsed(userId: string, documentId: string): Promise<number> {
  const [row] = await DocumentModel.aggregate<{ total: number }>([
    {
      $match: {
        userId: new Types.ObjectId(userId),
        _id: { $ne: new Types.ObjectId(documentId) },
        kind: { $in: ["audio", "video"] },
        status: { $ne: "deleting" },
      },
    },
    { $group: { _id: null, total: { $sum: { $ifNull: ["$durationSec", 0] } } } },
  ]);
  return row?.total ?? 0;
}

/** What the user sees when processing fails: our own messages as they are, provider overloads in plain words. */
const QUOTA_MESSAGE = "The AI service's usage quota for today has run out, so this file couldn't be processed. Try uploading it again tomorrow.";

export function failureMessage(error: Error): string {
  if (isQuotaExhausted(error)) return QUOTA_MESSAGE;
  if (isTransientGeminiError(error)) return "The AI service was too busy to process this file. Try uploading it again in a few minutes.";
  return error.message.slice(0, 500);
}

type NewChunk = {
  modality: "text" | "pdf_page" | "image" | "audio" | "video";
  index: number;
  text: string;
  page?: number;
  startSec?: number;
  endSec?: number;
  mediaUrl?: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  metadata?: Record<string, unknown>;
};

const pageName = (page: number) => String(page).padStart(4, "0");

async function setProgress(documentId: string, stage: string, done: number, total: number, extra: Record<string, unknown> = {}) {
  await DocumentModel.updateOne({ _id: documentId }, { $set: { progress: { stage, done, total }, ...extra } });
}

export const ingestDocument = inngest.createFunction(
  {
    id: "ingest-document",
    triggers: [{ event: INGEST_REQUESTED }],
    retries: 3,
    concurrency: [
      { key: "event.data.userId", limit: 2 }, // per user
      { limit: 5 }, // across all users, to stay inside Gemini rate limits
    ],
    onFailure: async ({ event, error }) => {
      const parsed = DocumentEventData.safeParse(event.data.event.data);
      if (!parsed.success) return;
      await connectDb();
      await DocumentModel.updateOne(
        { _id: parsed.data.documentId, status: { $ne: "deleting" } },
        { $set: { status: "failed", error: failureMessage(error), "progress.stage": "failed" } },
      );
    },
  },
  async ({ event, step }) => {
    const parsed = DocumentEventData.safeParse(event.data);
    if (!parsed.success) throw new NonRetriableError("Invalid event data");
    const { documentId, userId } = parsed.data;

    // 1. Parse and chunk. Chunks are saved without embeddings; later steps fill them in.
    const prepared = await step.run("parse-and-chunk", async () => {
      await connectDb();
      const doc = await DocumentModel.findOne({ _id: documentId, userId });
      if (!doc || doc.status === "deleting") return { skip: true, total: 0, captions: 0, pages: 0, media: null };
      await DocumentModel.updateOne({ _id: documentId }, { $set: { status: "processing", progress: { stage: "parsing", done: 0, total: 0 } }, $unset: { error: 1 } });
      await Chunk.deleteMany({ documentId }); // idempotent on retry

      // Audio and video are cut up by the media worker (next step); nothing to read here.
      if (isMediaKind(doc.kind)) {
        const allowed = maxMediaSeconds() - (await mediaSecondsUsed(userId, documentId));
        if (allowed <= 0) throw new NonRetriableError(`You've used your ${Math.round(maxMediaSeconds() / 60)} minutes of audio and video. Delete some to add more.`);
        await setProgress(documentId, "segmenting", 0, 0);
        const media: SegmentMediaRequest = { documentId, userId, kind: doc.kind, sourcePathname: doc.blobPathname, maxDurationSec: allowed };
        return { skip: false, total: 0, captions: 0, pages: 0, media };
      }

      const data = await readBlob(doc.blobPathname);
      const chunks: NewChunk[] = [];
      let pageCount: number | undefined;

      if (doc.kind === "pdf") {
        const [pages, texts] = await Promise.all([splitPdfPages(data), extractPageTexts(data)]);
        pageCount = pages.length;
        const prefix = derivedPrefix(userId, documentId);
        await Promise.all(
          pages.map((pdf, i) => writeBlob(`${prefix}pages/${String(i + 1).padStart(4, "0")}.pdf`, pdf, "application/pdf")),
        );
        for (let i = 0; i < pages.length; i++) {
          const page = i + 1;
          const text = texts[i] ?? "";
          chunks.push({
            modality: "pdf_page",
            index: chunks.length,
            page,
            text,
            mediaUrl: `${prefix}pages/${String(page).padStart(4, "0")}.pdf`,
            metadata: { needsCaption: text.length < MIN_PAGE_TEXT },
          });
          if (text.length > TEXT_HEAVY_PAGE) {
            for (const part of await splitText(text)) chunks.push({ modality: "text", index: chunks.length, page, text: part });
          }
        }
      } else if (doc.kind === "image") {
        // One chunk: the normalised image (what Claude and the embedder see) and a thumbnail. The caption comes next.
        const prefix = derivedPrefix(userId, documentId);
        let image;
        try {
          image = await prepareImage(data);
        } catch {
          throw new NonRetriableError("This image couldn't be read");
        }
        await Promise.all([
          writeBlob(`${prefix}image.jpg`, image.view, "image/jpeg"),
          writeBlob(`${prefix}thumb.webp`, image.thumbnail, "image/webp"),
        ]);
        chunks.push({
          modality: "image",
          index: 0,
          text: "",
          mediaUrl: `${prefix}image.jpg`,
          imageUrl: `${prefix}image.jpg`,
          thumbnailUrl: `${prefix}thumb.webp`,
          metadata: { needsCaption: true, width: image.width, height: image.height },
        });
      } else if (doc.kind === "text") {
        for (const part of await splitText(await extractText(data, doc.mimeType))) {
          chunks.push({ modality: "text", index: chunks.length, text: part });
        }
      } else {
        throw new NonRetriableError(`Ingestion for ${doc.kind} files isn't available yet`);
      }

      if (chunks.length === 0) throw new NonRetriableError("No text could be extracted from this file");
      await Chunk.insertMany(chunks.map((c) => ({ ...c, userId, documentId })));
      await setProgress(documentId, pageCount ? "rendering" : "embedding", 0, pageCount ?? chunks.length, pageCount ? { pageCount } : {});
      return {
        skip: false,
        total: chunks.length,
        captions: chunks.filter((c) => c.metadata?.needsCaption).length,
        pages: pageCount ?? 0,
        media: null,
      };
    });
    if (prepared.skip) return { skipped: true };

    // Audio / video: the media worker cuts segments, then each is transcribed (Gemini Flash) and embedded.
    let total = prepared.total;
    if (prepared.media) {
      const req = prepared.media;
      const raw = await step.invoke("segment-media", { function: segmentMediaFn, data: req, timeout: SEGMENT_TIMEOUT });
      const result = SegmentMediaResultSchema.parse(raw);
      if (result.status === "too_long") {
        const minutes = (sec: number) => Math.max(1, Math.round(sec / 60));
        throw new NonRetriableError(
          `This recording is ${minutes(result.durationSec)} min long; you have ${minutes(req.maxDurationSec)} min of audio and video left.`,
        );
      }
      if (result.status === "unreadable") throw new NonRetriableError(result.message);

      total = await step.run("store-segments", async () => {
        await connectDb();
        const doc = await DocumentModel.findOne({ _id: documentId, userId }, { status: 1 }).lean();
        if (!doc || doc.status === "deleting") {
          // Deleted while the worker ran: its files landed after the delete job, so remove them here.
          await deleteBlobPrefix(mediaPrefix(userId, documentId));
          return 0;
        }
        await Chunk.deleteMany({ documentId });
        await Chunk.insertMany(
          result.segments.map((seg) => ({
            userId,
            documentId,
            modality: req.kind,
            index: seg.index,
            text: "",
            startSec: seg.startSec,
            endSec: seg.endSec,
            mediaUrl: seg.clipPathname,
            ...(seg.keyframesPathname ? { imageUrl: seg.keyframesPathname, keyframeUrls: [seg.keyframesPathname] } : {}),
            ...(seg.thumbnailPathname ? { thumbnailUrl: seg.thumbnailPathname } : {}),
            metadata: { needsTranscript: true },
          })),
        );
        await setProgress(documentId, "transcribing", 0, result.segments.length, {
          durationSec: result.durationSec,
          ...(result.playbackPathname ? { playbackPathname: result.playbackPathname, playbackMimeType: result.playbackMimeType } : {}),
        });
        return result.segments.length;
      });
      if (total === 0) return { skipped: true };

      for (let batch = 0; ; batch++) {
        const { remaining } = await step.run(`transcribe-batch-${batch}`, async () => {
          await connectDb();
          const doc = await DocumentModel.findOne({ _id: documentId }, { filename: 1 }).lean();
          const pending = await Chunk.find({ documentId, "metadata.needsTranscript": true }).sort({ index: 1 }).limit(TRANSCRIBE_BATCH);
          await Promise.all(
            pending.map(async (c) => {
              const kind = c.modality as "audio" | "video";
              let t;
              try {
                t = await transcribeSegment(await readBlob(c.mediaUrl!), CLIP_TYPE[kind], kind);
              } catch (err) {
                // A quota used up for the day won't come back within the step's retries.
                if (isQuotaExhausted(err)) throw new NonRetriableError(QUOTA_MESSAGE, { cause: err });
                throw err;
              }
              const label = `${doc?.filename ?? "this recording"} at ${formatTimestamp(c.startSec ?? 0)}`;
              await Chunk.updateOne(
                { _id: c._id },
                { $set: { text: segmentText(kind, t, label), "metadata.needsTranscript": false, "metadata.speech": Boolean(t.transcript) } },
              );
            }),
          );
          const left = await Chunk.countDocuments({ documentId, "metadata.needsTranscript": true });
          await setProgress(documentId, left ? "transcribing" : "embedding", left ? total - left : 0, total);
          return { remaining: left };
        });
        if (remaining === 0) break;
      }
    }

    // 2. PDF pages become images (what Claude sees of a page, and UI thumbnails). Best effort: a page that
    //    can't be rendered stays text-only, and if a whole batch fails the rest is skipped.
    for (let first = 1; first <= prepared.pages; first += RENDER_BATCH) {
      const { ok } = await step.run(`render-pages-${first}`, async () => {
        await connectDb();
        const pages = Array.from({ length: Math.min(RENDER_BATCH, prepared.pages - first + 1) }, (_, i) => first + i);
        try {
          const doc = await DocumentModel.findOne({ _id: documentId, userId }, { blobPathname: 1 });
          if (!doc) return { ok: false };
          const rendered = await renderPdfPages(await readBlob(doc.blobPathname), pages);
          const prefix = derivedPrefix(userId, documentId);
          let ok = false;
          for (const [page, image] of rendered) {
            if (!image) continue;
            ok = true;
            const imageUrl = `${prefix}pages/${pageName(page)}.jpg`;
            const thumbnailUrl = `${prefix}thumbs/${pageName(page)}.webp`;
            await Promise.all([writeBlob(imageUrl, image.view, "image/jpeg"), writeBlob(thumbnailUrl, image.thumbnail, "image/webp")]);
            await Chunk.updateOne({ documentId, modality: "pdf_page", page }, { $set: { imageUrl, thumbnailUrl } });
          }
          await setProgress(documentId, "rendering", pages.at(-1)!, prepared.pages);
          return { ok };
        } catch (err) {
          console.error("Rendering PDF pages failed", err);
          return { ok: false };
        }
      });
      if (!ok) break;
    }

    if (prepared.pages) await step.run("start-embedding", () => connectDb().then(() => setProgress(documentId, "embedding", 0, prepared.total)));

    // 3. Images, and pages without extractable text (scans, slides), get a caption so every chunk has a text version.
    if (prepared.captions > 0) {
      await step.run("caption-pages", async () => {
        await connectDb();
        const doc = await DocumentModel.findOne({ _id: documentId }, { filename: 1 }).lean();
        const pending = await Chunk.find({ documentId, "metadata.needsCaption": true });
        for (const c of pending) {
          const media = await readBlob(c.mediaUrl!);
          const caption = c.modality === "image" ? await captionImage(media) : await captionPdfPage(media);
          const fallback = c.modality === "image" ? `Image: ${doc?.filename ?? "untitled"}` : `Page ${c.page}`;
          const text = [c.text, caption].filter(Boolean).join("\n\n") || fallback;
          await Chunk.updateOne({ _id: c._id }, { $set: { text, "metadata.needsCaption": false, "metadata.captioned": Boolean(caption) } });
        }
        return { captioned: pending.length };
      });
    }

    // 4. Embed in small batches, one step each (each fits easily inside a function time limit).
    for (let batch = 0; ; batch++) {
      const { remaining } = await step.run(`embed-batch-${batch}`, async () => {
        await connectDb();
        const next = await Chunk.find({ documentId, embedding: { $exists: false } })
          .sort({ index: 1 })
          .limit(TEXT_BATCH);
        const segments = next.some((c) => c.modality === "audio" || c.modality === "video");
        const limit = segments ? SEGMENT_EMBED_BATCH : next.some((c) => c.modality !== "text") ? MEDIA_BATCH : TEXT_BATCH;
        const items = next.slice(0, limit);
        const inputs: EmbedInput[] = await Promise.all(
          items.map(async (c): Promise<EmbedInput> =>
            c.modality === "pdf_page" && c.mediaUrl
              ? { data: await readBlob(c.mediaUrl), mimeType: "application/pdf" }
              : c.modality === "image" && c.imageUrl
                ? { data: await readBlob(c.imageUrl), mimeType: "image/jpeg" }
                : (c.modality === "audio" || c.modality === "video") && c.mediaUrl
                  ? { data: await readBlob(c.mediaUrl), mimeType: CLIP_TYPE[c.modality] }
                  : { text: c.text },
          ),
        );
        // gemini-embedding-2 takes one audio or video clip per request.
        const vectors = segments ? (await Promise.all(inputs.map((i) => embedMany([i])))).map((v) => v[0]!) : await embedMany(inputs);
        await Chunk.bulkWrite(
          items.map((c, i) => ({ updateOne: { filter: { _id: c._id }, update: { $set: { embedding: vectors[i] } } } })),
        );
        const left = await Chunk.countDocuments({ documentId, embedding: { $exists: false } });
        await setProgress(documentId, "embedding", total - left, total);
        return { remaining: left };
      });
      if (remaining === 0) break;
    }

    // 5. Done.
    await step.run("finalize", async () => {
      await connectDb();
      const chunkCount = await Chunk.countDocuments({ documentId });
      await DocumentModel.updateOne(
        { _id: documentId, status: { $ne: "deleting" } },
        { $set: { status: "ready", chunkCount, progress: { stage: "done", done: chunkCount, total: chunkCount } } },
      );
      return { chunkCount };
    });
    return { documentId, chunks: total };
  },
);
