import { Inngest, NonRetriableError } from "inngest";
import {
  MEDIA_WORKER_APP_ID,
  SEGMENT_MEDIA_FN_ID,
  SegmentMediaRequestSchema,
  segmentBounds,
  type MediaSegment,
  type SegmentMediaResult,
} from "@mrag/shared";
import { cleanWorkDir, downloadSource } from "./blob.js";
import { probe } from "./ffmpeg.js";
import { processPlayback, processSegment } from "./process.js";

// Reads INNGEST_EVENT_KEY / INNGEST_SIGNING_KEY; INNGEST_DEV=1 uses the local Dev Server.
export const inngest = new Inngest({ id: MEDIA_WORKER_APP_ID });

/** Segments per step: each step stays a few minutes at most, and a retry redoes little. */
const SEGMENT_BATCH = 10;

/**
 * Invoked by the API's ingest function (`step.invoke`), never by an event: splits an uploaded audio or
 * video file into segments (clips, keyframes, thumbnails) and makes a playback copy, all in private Blob.
 * Returns the segment list; the API transcribes, embeds and stores them.
 */
export const segmentMedia = inngest.createFunction(
  {
    id: SEGMENT_MEDIA_FN_ID,
    // Invoked only. The trigger event is never sent; it just has to exist.
    triggers: [{ event: "media/segment.requested" }],
    retries: 2,
    concurrency: [{ limit: 2 }], // ffmpeg is CPU-bound: two files at a time per worker
  },
  async ({ event, step }): Promise<SegmentMediaResult> => {
    const parsed = SegmentMediaRequestSchema.safeParse(event.data);
    if (!parsed.success) throw new NonRetriableError("Invalid segment request");
    const req = parsed.data;

    const info = await step.run("probe", async () => {
      const src = await downloadSource(req.sourcePathname, req.documentId);
      try {
        return { ok: true as const, ...(await probe(src)) };
      } catch (err) {
        return { ok: false as const, message: err instanceof Error ? err.message.slice(0, 300) : "unreadable" };
      }
    });
    if (!info.ok) {
      await cleanWorkDir(req.documentId);
      return { status: "unreadable", message: "This file couldn't be read as audio or video" };
    }
    const hasMedia = req.kind === "audio" ? info.hasAudio : info.hasVideo;
    if (!hasMedia || info.durationSec <= 0) {
      await cleanWorkDir(req.documentId);
      return { status: "unreadable", message: req.kind === "audio" ? "This file has no audio" : "This file has no video" };
    }
    if (info.durationSec > req.maxDurationSec) {
      await cleanWorkDir(req.documentId);
      return { status: "too_long", durationSec: info.durationSec };
    }

    const job = { userId: req.userId, documentId: req.documentId, kind: req.kind, hasAudio: info.hasAudio };
    const bounds = segmentBounds(info.durationSec);
    const segments: MediaSegment[] = [];
    for (let first = 0; first < bounds.length; first += SEGMENT_BATCH) {
      const batch = await step.run(`segments-${first + 1}`, async () => {
        const src = await downloadSource(req.sourcePathname, req.documentId);
        const out: MediaSegment[] = [];
        for (const [i, b] of bounds.slice(first, first + SEGMENT_BATCH).entries()) {
          out.push(await processSegment(src, job, { index: first + i, ...b }));
        }
        return out;
      });
      segments.push(...batch);
    }

    // Best effort: without a playback copy the players stream the original.
    const playback = await step.run("playback", async () => {
      try {
        return await processPlayback(await downloadSource(req.sourcePathname, req.documentId), job);
      } catch (err) {
        console.error("Playback transcode failed", err);
        return null;
      }
    });

    await cleanWorkDir(req.documentId);
    return {
      status: "ok",
      durationSec: info.durationSec,
      hasAudio: info.hasAudio,
      ...(playback ? { playbackPathname: playback.pathname, playbackMimeType: playback.mimeType } : {}),
      segments,
    };
  },
);
