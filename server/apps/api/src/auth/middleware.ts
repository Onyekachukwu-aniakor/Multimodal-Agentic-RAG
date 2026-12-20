import type { RequestHandler } from "express";
import type { UserRole } from "@mrag/shared";
import { authConfig } from "../config.js";
import { AppError } from "../http/errors.js";
import { verifyAccessToken } from "./tokens.js";

export type AuthInfo = { userId: string; role: UserRole };

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthInfo;
    }
  }
}

/** Requires `Authorization: Bearer <access token>` and sets `req.auth`. */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const header = req.get("authorization") ?? "";
  const [scheme, token] = header.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) {
    throw new AppError("UNAUTHORIZED", "Missing access token");
  }
  try {
    const claims = await verifyAccessToken(token);
    req.auth = { userId: claims.sub, role: claims.role };
  } catch {
    throw new AppError("UNAUTHORIZED", "Invalid or expired access token");
  }
  next();
};

/** For cookie-authenticated endpoints (refresh, logout): the request must come from our own web app. */
export const requireTrustedOrigin: RequestHandler = (req, _res, next) => {
  const origin = req.get("origin")?.replace(/\/$/, "");
  if (!origin || !authConfig().appOrigins.includes(origin)) {
    throw new AppError("FORBIDDEN", "Request origin not allowed");
  }
  next();
};
