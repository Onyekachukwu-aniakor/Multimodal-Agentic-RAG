import { Router } from "express";
import { authRouter } from "./auth.js";
import { healthRouter } from "./health.js";

export const v1Router = Router();
v1Router.use("/health", healthRouter);
v1Router.use("/auth", authRouter);
// Routes added from Phase 2 on go below and use requireAuth.
