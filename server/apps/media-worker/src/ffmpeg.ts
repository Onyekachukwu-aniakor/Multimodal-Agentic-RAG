import { spawn } from "node:child_process";
import { createRequire } from "node:module";

/**
 * ffmpeg / ffprobe binaries: FFMPEG_PATH / FFPROBE_PATH, else the ffmpeg-static / ffprobe-static dev
 * packages (local development), else whatever is on PATH (the Docker image installs Debian's ffmpeg).
 */
const require = createRequire(import.meta.url);
function optional(name: string): string | undefined {
  try {
    const mod = require(name) as string | { path?: string } | null;
    return typeof mod === "string" ? mod : (mod?.path ?? undefined);
  } catch {
    return undefined;
  }
}
export const FFMPEG = process.env.FFMPEG_PATH || optional("ffmpeg-static") || "ffmpeg";
export const FFPROBE = process.env.FFPROBE_PATH || optional("ffprobe-static") || "ffprobe";

/** Runs a binary; rejects with the end of stderr on a non-zero exit. */
export function run(bin: string, args: string[], { timeoutMs = 30 * 60_000 } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = "";
    let err = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => {
      err += d.toString();
      if (err.length > 20_000) err = err.slice(-10_000);
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`${bin.split(/[\\/]/).pop()} exited with ${code}: ${err.trim().split("\n").slice(-3).join(" | ")}`));
    });
  });
}

export type Probe = { durationSec: number; hasAudio: boolean; hasVideo: boolean; width?: number; height?: number };

/** Duration and streams of a media file. Throws if ffprobe can't read it. */
export async function probe(file: string): Promise<Probe> {
  const json = await run(FFPROBE, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file], { timeoutMs: 60_000 });
  const data = JSON.parse(json) as {
    format?: { duration?: string };
    streams?: { codec_type?: string; width?: number; height?: number; duration?: string; disposition?: { attached_pic?: number } }[];
  };
  const streams = data.streams ?? [];
  // Cover art in MP3/M4A files shows up as a video stream: ignore it.
  const video = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const durations = [data.format?.duration, ...streams.map((s) => s.duration)].map(Number).filter((n) => Number.isFinite(n) && n > 0);
  return {
    durationSec: durations.length ? Math.max(...durations) : 0,
    hasAudio: streams.some((s) => s.codec_type === "audio"),
    hasVideo: Boolean(video),
    ...(video?.width ? { width: video.width, height: video.height } : {}),
  };
}

const time = (sec: number) => sec.toFixed(3);

/** Audio segment: mono 16 kHz MP3, small enough to send inline to Gemini. */
export function cutAudio(src: string, startSec: number, endSec: number, out: string) {
  return run(FFMPEG, ["-y", "-v", "error", "-ss", time(startSec), "-t", time(endSec - startSec), "-i", src, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "libmp3lame", "-b:a", "48k", out]);
}

/** Video segment: ≤480p H.264 at 15 fps with mono AAC (or no audio), cut at exact times by re-encoding. */
export function cutVideo(src: string, startSec: number, endSec: number, out: string, hasAudio: boolean) {
  return run(FFMPEG, [
    "-y", "-v", "error",
    "-ss", time(startSec), "-t", time(endSec - startSec), "-i", src,
    "-map", "0:v:0", ...(hasAudio ? ["-map", "0:a:0", "-c:a", "aac", "-b:a", "64k", "-ac", "1"] : ["-an"]),
    "-vf", "scale=-2:'min(480,ih)':flags=bicubic,fps=15",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart", out,
  ]);
}

/** One frame as a JPEG, at most 640 px wide. */
export function grabFrame(src: string, atSec: number, out: string) {
  return run(FFMPEG, ["-y", "-v", "error", "-ss", time(atSec), "-i", src, "-frames:v", "1", "-vf", "scale='min(640,iw)':-2", "-q:v", "3", out]);
}

/** Browser-friendly copy for the players: H.264/AAC MP4 (≤720p) or AAC M4A, with the index at the front. */
export function transcodePlayback(src: string, kind: "audio" | "video", out: string, hasAudio: boolean) {
  if (kind === "audio") {
    return run(FFMPEG, ["-y", "-v", "error", "-i", src, "-vn", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", out]);
  }
  return run(FFMPEG, [
    "-y", "-v", "error", "-i", src,
    "-map", "0:v:0", ...(hasAudio ? ["-map", "0:a:0", "-c:a", "aac", "-b:a", "128k"] : ["-an"]),
    "-vf", "scale=-2:'min(720,ih)'", "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart", out,
  ]);
}
