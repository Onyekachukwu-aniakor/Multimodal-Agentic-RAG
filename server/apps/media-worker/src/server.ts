import "./loadEnv.js";
import express from "express";
import { serve } from "inngest/express";
import { FFMPEG, FFPROBE, run } from "./ffmpeg.js";
import { inngest, segmentMedia } from "./segment.js";

/**
 * The media worker: an Inngest app serving `segment-media` at /api/inngest (requests are verified with
 * INNGEST_SIGNING_KEY). Runs where ffmpeg is available (the Docker image), not on Vercel.
 */
const app = express();
app.disable("x-powered-by");
app.use("/api/inngest", express.json({ limit: "10mb" }), serve({ client: inngest, functions: [segmentMedia] }));
app.get("/health", async (_req, res) => {
  try {
    await run(FFMPEG, ["-version"], { timeoutMs: 10_000 });
    await run(FFPROBE, ["-version"], { timeoutMs: 10_000 });
    res.json({ status: "ok" });
  } catch {
    res.status(503).json({ status: "ffmpeg unavailable" });
  }
});

const port = Number(process.env.PORT || process.env.MEDIA_WORKER_PORT || 3001);
app.listen(port, () => console.log(`Media worker on http://localhost:${port} (inngest: /api/inngest)`));
