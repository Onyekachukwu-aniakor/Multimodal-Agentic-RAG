// Vercel entry: Vercel detects the default-exported Express app.
import "./loadEnv.js";
import { createApp } from "./createApp.js";

const app = createApp();
export default app;
