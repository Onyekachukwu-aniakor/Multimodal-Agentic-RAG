import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { segmentBounds } from "@mrag/shared";

const uploads = new Map<string, { size: number; contentType: string; body?: Buffer }>();
vi.mock("../src/blob.js", async (orig) => {
  const { readFile } = await import("node:fs/promises");
  const actual = await orig<typeof import("../src/blob.js")>();
  return {
    ...actual,
    uploadFile: vi.fn(async (local: string, pathname: string, contentType: string) => {
      const body = await readFile(local);
      uploads.set(pathname, { size: body.length, contentType, body });
      return pathname;
    }),
    uploadBuffer: vi.fn(async (body: Buffer, pathname: string, contentType: string) => {
      uploads.set(pathname, { size: body.length, contentType, body });
      return pathname;
    }),
  };
});

const { FFMPEG, probe, run } = await import("../src/ffmpeg.js");
const { keyframeStrip, processPlayback, processSegment } = await import("../src/process.js");

let dir: string;
let video: string;
let audio: string;
const userId = "a".repeat(24);
const documentId = "b".repeat(24);

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "mrag-worker-test-"));
  process.env.MEDIA_WORK_DIR = path.join(dir, "work");
  video = path.join(dir, "in.mp4");
  audio = path.join(dir, "in.wav");
  // 70 s of test pattern with a tone; 20 s of tone.
  await run(FFMPEG, ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=25:duration=70", "-f", "lavfi", "-i", "sine=frequency=440:duration=70", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-shortest", video]);
  await run(FFMPEG, ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=20", audio]);
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("segmentBounds", () => {
  it("cuts 60 s segments and merges a short tail into the last one", () => {
    expect(segmentBounds(130)).toEqual([
      { startSec: 0, endSec: 60 },
      { startSec: 60, endSec: 130 },
    ]);
    expect(segmentBounds(150)).toEqual([
      { startSec: 0, endSec: 60 },
      { startSec: 60, endSec: 120 },
      { startSec: 120, endSec: 150 },
    ]);
    expect(segmentBounds(8)).toEqual([{ startSec: 0, endSec: 8 }]);
    expect(segmentBounds(0)).toEqual([]);
  });
});

describe("ffmpeg processing", () => {
  it("probes duration and streams", async () => {
    const v = await probe(video);
    expect(v.durationSec).toBeGreaterThan(69);
    expect(v).toMatchObject({ hasAudio: true, hasVideo: true, width: 1280, height: 720 });
    const a = await probe(audio);
    expect(a).toMatchObject({ hasAudio: true, hasVideo: false });
    await expect(probe(path.join(dir, "missing.mp4"))).rejects.toThrow();
  });

  it("cuts a video segment with a keyframe strip and a thumbnail", async () => {
    const seg = await processSegment(video, { userId, documentId, kind: "video", hasAudio: true }, { index: 1, startSec: 60, endSec: 70 });
    const prefix = `users/${userId}/docs/${documentId}/media/`;
    expect(seg).toEqual({
      index: 1,
      startSec: 60,
      endSec: 70,
      clipPathname: `${prefix}segments/0002.mp4`,
      keyframesPathname: `${prefix}keyframes/0002.jpg`,
      thumbnailPathname: `${prefix}thumbs/0002.webp`,
    });
    const clipFile = path.join(dir, "clip.mp4");
    await import("node:fs/promises").then((fs) => fs.writeFile(clipFile, uploads.get(seg.clipPathname)!.body!));
    const clip = await probe(clipFile);
    expect(clip.durationSec).toBeGreaterThan(9);
    expect(clip.durationSec).toBeLessThan(11);
    expect(clip.height).toBe(480);

    const strip = await sharp(uploads.get(seg.keyframesPathname!)!.body!).metadata();
    expect([strip.format, strip.height, strip.width]).toEqual(["jpeg", 360, 640 * 3]);
    const thumb = await sharp(uploads.get(seg.thumbnailPathname!)!.body!).metadata();
    expect([thumb.format, thumb.width]).toEqual(["webp", 320]);
  });

  it("cuts an audio segment to a small MP3", async () => {
    const seg = await processSegment(audio, { userId, documentId, kind: "audio", hasAudio: true }, { index: 0, startSec: 0, endSec: 20 });
    expect(seg.clipPathname).toMatch(/segments\/0001\.mp3$/);
    expect(seg.keyframesPathname).toBeUndefined();
    const up = uploads.get(seg.clipPathname)!;
    expect(up.contentType).toBe("audio/mpeg");
    expect(up.size).toBeLessThan(200_000);
  });

  it("makes a playback copy", async () => {
    const out = await processPlayback(audio, { userId, documentId, kind: "audio", hasAudio: true });
    expect(out).toEqual({ pathname: `users/${userId}/docs/${documentId}/media/playback.m4a`, mimeType: "audio/mp4" });
  });

  it("joins frames of different sizes into one strip", async () => {
    const a = await sharp({ create: { width: 800, height: 400, channels: 3, background: "#f00" } }).jpeg().toBuffer();
    const b = await sharp({ create: { width: 400, height: 400, channels: 3, background: "#0f0" } }).jpeg().toBuffer();
    const meta = await sharp(await keyframeStrip([a, b], 200)).metadata();
    expect([meta.width, meta.height]).toEqual([400 + 200, 200]);
  });
});
