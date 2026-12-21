import { NonRetriableError } from "inngest";
import { Chunk, connectDb, DocumentModel, embedMany, type EmbedInput } from "@mrag/core";
import { prepareImage, renderPdfPages } from "../ingest/image.js";
import { extractPageTexts, splitPdfPages } from "../ingest/pdf.js";
import { extractText, splitText } from "../ingest/text.js";
import { derivedPrefix, readBlob, writeBlob } from "../services/blobStore.js";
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

type NewChunk = {
  modality: "text" | "pdf_page" | "image";
  index: number;
  text: string;
  page?: number;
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
        { $set: { status: "failed", error: error.message.slice(0, 500), "progress.stage": "failed" } },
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
      if (!doc || doc.status === "deleting") return { skip: true, total: 0, captions: 0, pages: 0 };
      await DocumentModel.updateOne({ _id: documentId }, { $set: { status: "processing", progress: { stage: "parsing", done: 0, total: 0 } }, $unset: { error: 1 } });
      await Chunk.deleteMany({ documentId }); // idempotent on retry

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
      };
    });
    if (prepared.skip) return { skipped: true };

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
        const limit = next.some((c) => c.modality !== "text") ? MEDIA_BATCH : TEXT_BATCH;
        const items = next.slice(0, limit);
        const inputs: EmbedInput[] = await Promise.all(
          items.map(async (c): Promise<EmbedInput> =>
            c.modality === "pdf_page" && c.mediaUrl
              ? { data: await readBlob(c.mediaUrl), mimeType: "application/pdf" }
              : c.modality === "image" && c.imageUrl
                ? { data: await readBlob(c.imageUrl), mimeType: "image/jpeg" }
                : { text: c.text },
          ),
        );
        const vectors = await embedMany(inputs);
        await Chunk.bulkWrite(
          items.map((c, i) => ({ updateOne: { filter: { _id: c._id }, update: { $set: { embedding: vectors[i] } } } })),
        );
        const left = await Chunk.countDocuments({ documentId, embedding: { $exists: false } });
        await setProgress(documentId, "embedding", prepared.total - left, prepared.total);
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
    return { documentId, chunks: prepared.total };
  },
);
