import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { mediaPrefix, type MediaSegment } from "@mrag/shared";
import { uploadBuffer, uploadFile, workDir } from "./blob.js";
import { cutAudio, cutVideo, grabFrame, transcodePlayback } from "./ffmpeg.js";

/** Height of each frame in the keyframe strip Claude sees (3 frames side by side). */
export const STRIP_HEIGHT = 360;
export const THUMB_WIDTH = 320;
/** Where in a segment the keyframes are taken, as fractions of its length. */
const KEYFRAME_AT = [0.15, 0.5, 0.85];

const name = (index: number) => String(index + 1).padStart(4, "0");

/** Joins frames left to right at the same height (one JPEG, so a segment is one picture for Claude). */
export async function keyframeStrip(frames: Buffer[], height = STRIP_HEIGHT): Promise<Buffer> {
  const resized = await Promise.all(
    frames.map((f) => sharp(f).resize({ height, withoutEnlargement: false }).jpeg().toBuffer({ resolveWithObject: true })),
  );
  const width = resized.reduce((w, r) => w + r.info.width, 0);
  let left = 0;
  const composite = resized.map((r) => {
    const item = { input: r.data, left, top: 0 };
    left += r.info.width;
    return item;
  });
  return sharp({ create: { width, height, channels: 3, background: "#000000" } })
    .composite(composite)
    .jpeg({ quality: 80 })
    .toBuffer();
}

export type SegmentJob = { userId: string; documentId: string; kind: "audio" | "video"; hasAudio: boolean };

/** Cuts one segment, plus keyframes and a thumbnail for video, and uploads them. */
export async function processSegment(
  src: string,
  job: SegmentJob,
  seg: { index: number; startSec: number; endSec: number },
): Promise<MediaSegment> {
  const dir = path.join(workDir(job.documentId), `seg-${name(seg.index)}`);
  await mkdir(dir, { recursive: true });
  const prefix = mediaPrefix(job.userId, job.documentId);
  try {
    if (job.kind === "audio") {
      const clip = path.join(dir, "clip.mp3");
      await cutAudio(src, seg.startSec, seg.endSec, clip);
      return { ...seg, clipPathname: await uploadFile(clip, `${prefix}segments/${name(seg.index)}.mp3`, "audio/mpeg") };
    }

    const clip = path.join(dir, "clip.mp4");
    await cutVideo(src, seg.startSec, seg.endSec, clip, job.hasAudio);
    const length = seg.endSec - seg.startSec;
    const frames: Buffer[] = [];
    for (const [i, at] of KEYFRAME_AT.entries()) {
      const out = path.join(dir, `frame-${i}.jpg`);
      try {
        await grabFrame(src, seg.startSec + length * at, out);
        frames.push(await readFile(out));
      } catch {
        // A frame past the last decodable one (end of a file): use the ones we have.
      }
    }
    const [clipPathname, keyframesPathname, thumbnailPathname] = await Promise.all([
      uploadFile(clip, `${prefix}segments/${name(seg.index)}.mp4`, "video/mp4"),
      frames.length ? uploadBuffer(await keyframeStrip(frames), `${prefix}keyframes/${name(seg.index)}.jpg`, "image/jpeg") : undefined,
      frames.length
        ? uploadBuffer(
            await sharp(frames[Math.floor(frames.length / 2)]!).resize({ width: THUMB_WIDTH, withoutEnlargement: true }).webp({ quality: 75 }).toBuffer(),
            `${prefix}thumbs/${name(seg.index)}.webp`,
            "image/webp",
          )
        : undefined,
    ]);
    return {
      ...seg,
      clipPathname,
      ...(keyframesPathname ? { keyframesPathname } : {}),
      ...(thumbnailPathname ? { thumbnailPathname } : {}),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Transcodes and uploads the playback copy. */
export async function processPlayback(src: string, job: SegmentJob): Promise<{ pathname: string; mimeType: string }> {
  const ext = job.kind === "audio" ? "m4a" : "mp4";
  const mimeType = job.kind === "audio" ? "audio/mp4" : "video/mp4";
  const out = path.join(workDir(job.documentId), `playback.${ext}`);
  try {
    await transcodePlayback(src, job.kind, out, job.hasAudio);
    return { pathname: await uploadFile(out, `${mediaPrefix(job.userId, job.documentId)}playback.${ext}`, mimeType), mimeType };
  } finally {
    await rm(out, { force: true });
  }
}
