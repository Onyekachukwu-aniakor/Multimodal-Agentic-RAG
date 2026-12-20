// Vercel entry: Vercel detects the default-exported Express app.
import "./loadEnv.js";
import { createApp } from "./app.js";

const app = createApp();
export default app;
