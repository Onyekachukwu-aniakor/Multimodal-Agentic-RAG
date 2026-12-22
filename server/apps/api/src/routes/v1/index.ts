import { Router } from "express";
import { authRouter } from "./auth.js";
import { chatRouter } from "./chat.js";
import { documentsRouter } from "./documents.js";
import { feedbackRouter } from "./feedback.js";
import { healthRouter } from "./health.js";
import { mediaRouter } from "./media.js";
import { playRouter } from "./play.js";
import { threadsRouter } from "./threads.js";
import { uploadsRouter } from "./uploads.js";

export const v1Router = Router();
v1Router.use("/health", healthRouter);
v1Router.use("/auth", authRouter);
// Signed-token media for <audio>/<video> (no Authorization header; the token in the path is checked).
v1Router.use("/play", playRouter);
// Everything below requires a signed-in user (requireAuth inside each router).
v1Router.use("/uploads", uploadsRouter);
v1Router.use("/documents", documentsRouter);
v1Router.use("/media", mediaRouter);
v1Router.use("/chat", chatRouter);
v1Router.use("/threads", threadsRouter);
v1Router.use("/feedback", feedbackRouter);
