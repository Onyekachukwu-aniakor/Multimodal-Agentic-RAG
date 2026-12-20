import { Router } from "express";
import { pingDb } from "@mrag/core";
import type { HealthResponse } from "@mrag/shared";

export const healthRouter = Router();

healthRouter.get("/", async (_req, res) => {
  const up = await pingDb();
  const body: HealthResponse = {
    status: up ? "ok" : "degraded",
    mongo: up ? "up" : "down",
    time: new Date().toISOString(),
  };
  res.status(up ? 200 : 503).json(body);
});
