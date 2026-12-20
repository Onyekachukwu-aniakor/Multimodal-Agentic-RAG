import type { RequestHandler } from "express";
import { connectDb } from "@mrag/core";

/** Opens (or reuses) the cached MongoDB connection before the route runs. */
export const withDb: RequestHandler = async (_req, _res, next) => {
  await connectDb();
  next();
};
