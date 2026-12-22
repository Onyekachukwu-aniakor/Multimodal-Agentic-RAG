import { z } from "zod";

/**
 * Audio and video are cut into segments of about this length. gemini-embedding-2 takes at most ~80 s of
 * video with audio (and 1 video per request), so segments stay well under that.
 */
export const SEGMENT_SEC = 60;
/** A leftover shorter than this is merged into the previous segment (which then stays ≤ 75 s). */
export const MIN_TAIL_SEC = 15;

/** Media worker app and function ids (the API invokes the function with `step.invoke`). */
export const MEDIA_WORKER_APP_ID = "mrag-media-worker";
export const SEGMENT_MEDIA_FN_ID = "segment-media";

/** Where the worker writes a document's derived media: inside the document's derived prefix, so deleting the document removes it. */
export const mediaPrefix = (userId: string, documentId: string) => `users/${userId}/docs/${documentId}/media/`;

const objectId = z.string().regex(/^[a-f\d]{24}$/i);

/** Input of the media worker's `segment-media` function. */
export const SegmentMediaRequestSchema = z.object({
  documentId: objectId,
  userId: objectId,
  kind: z.enum(["audio", "video"]),
  /** Private Blob pathname of the original upload. */
  sourcePathname: z.string().min(1),
  /** Refuse (without processing) media longer than this. */
  maxDurationSec: z.number().positive(),
});
export type SegmentMediaRequest = z.infer<typeof SegmentMediaRequestSchema>;

/** One time segment, as files under the document's derived prefix. */
export const MediaSegmentSchema = z.object({
  index: z.number().int().nonnegative(),
  startSec: z.number().nonnegative(),
  endSec: z.number().positive(),
  /** Small re-encoded clip (MP3 for audio, low-res MP4 for video): transcribed and embedded. */
  clipPathname: z.string(),
  /** Video: 3 keyframes side by side (JPEG, what Claude sees) and a WebP thumbnail. */
  keyframesPathname: z.string().optional(),
  thumbnailPathname: z.string().optional(),
});
export type MediaSegment = z.infer<typeof MediaSegmentSchema>;

export const SegmentMediaResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ok"),
    durationSec: z.number().positive(),
    hasAudio: z.boolean(),
    /** Browser-friendly copy for the players (MP4 H.264/AAC or M4A AAC); absent if transcoding failed. */
    playbackPathname: z.string().optional(),
    playbackMimeType: z.string().optional(),
    segments: z.array(MediaSegmentSchema).min(1),
  }),
  z.object({ status: z.literal("too_long"), durationSec: z.number().nonnegative() }),
  z.object({ status: z.literal("unreadable"), message: z.string() }),
]);
export type SegmentMediaResult = z.infer<typeof SegmentMediaResultSchema>;

/** Segment boundaries for a duration: SEGMENT_SEC each, with a short tail merged into the last one. */
export function segmentBounds(durationSec: number, segmentSec = SEGMENT_SEC, minTailSec = MIN_TAIL_SEC): { startSec: number; endSec: number }[] {
  if (!(durationSec > 0)) return [];
  const out: { startSec: number; endSec: number }[] = [];
  for (let start = 0; start < durationSec; start += segmentSec) {
    out.push({ startSec: start, endSec: Math.min(start + segmentSec, durationSec) });
  }
  const last = out.at(-1)!;
  if (out.length > 1 && last.endSec - last.startSec < minTailSec) {
    out.pop();
    out.at(-1)!.endSec = durationSec;
  }
  return out.map((s) => ({ startSec: round(s.startSec), endSec: round(s.endSec) }));
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** 75 → "01:15", 3725 → "1:02:05". */
export function formatTimestamp(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

/** Signed URL for an `<audio>`/`<video>` player (POST /media/:chunkId/url, POST /documents/:id/url). */
export const MediaUrlResponseSchema = z.object({
  /** Same-origin path, e.g. /api/v1/play/<token>. Valid until `expiresAt`. */
  url: z.string(),
  expiresAt: z.string(),
  mimeType: z.string(),
  kind: z.enum(["audio", "video"]),
  startSec: z.number().nonnegative().optional(),
  endSec: z.number().nonnegative().optional(),
});
export type MediaUrlResponse = z.infer<typeof MediaUrlResponseSchema>;
