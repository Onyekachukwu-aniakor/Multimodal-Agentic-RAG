// Local development server (`pnpm dev`). Not used on Vercel.
import "./loadEnv.js";
import { getEnv } from "@mrag/core";
import { createApp } from "./createApp.js";

const { PORT } = getEnv();
createApp().listen(PORT, () => {
  console.log(`API on http://localhost:${PORT}  (health: /api/v1/health, inngest: /api/inngest)`);
});
