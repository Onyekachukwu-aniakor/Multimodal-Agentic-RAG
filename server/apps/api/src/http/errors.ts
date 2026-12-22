import crypto from "node:crypto";
import type { ErrorRequestHandler, Request, RequestHandler } from "express";
import { ZodError } from "zod";
import type { ApiError, ErrorCode } from "@mrag/shared";

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
};

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly fieldErrors?: Record<string, string[]>,
  ) {
    super(message);
  }
}

export const notFound: RequestHandler = (req, _res, next) => {
  next(new AppError("NOT_FOUND", `No route for ${req.method} ${req.path}`));
};

/** Vercel's id for the request (also in its logs), or a fresh one locally. */
const requestId = (req: Request) => req.get("x-vercel-id")?.split("::").pop() || crypto.randomUUID().slice(0, 8);

/** Errors from Express's body parser and similar middleware carry an HTTP status and a type. */
type HttpError = { status?: number; statusCode?: number; type?: string; expose?: boolean };

function fromHttpError(err: HttpError): ApiError | undefined {
  if (err.type === "entity.parse.failed") return { error: { code: "VALIDATION_ERROR", message: "The request body isn't valid JSON" } };
  if (err.type === "entity.too.large") return { error: { code: "PAYLOAD_TOO_LARGE", message: "The request is too large" } };
  const status = err.status ?? err.statusCode;
  if (typeof status === "number" && status >= 400 && status < 500) {
    const code: ErrorCode = status === 413 ? "PAYLOAD_TOO_LARGE" : status === 404 ? "NOT_FOUND" : "VALIDATION_ERROR";
    return { error: { code, message: "The request couldn't be processed" } };
  }
  return undefined;
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let body: ApiError;
  if (err instanceof AppError) {
    body = { error: { code: err.code, message: err.message, fieldErrors: err.fieldErrors } };
  } else if (err instanceof ZodError) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of err.issues) (fieldErrors[issue.path.join(".") || "_"] ??= []).push(issue.message);
    body = { error: { code: "VALIDATION_ERROR", message: "Invalid request", fieldErrors } };
  } else {
    const known = err && typeof err === "object" ? fromHttpError(err as HttpError) : undefined;
    if (known) {
      body = known;
    } else {
      // Unexpected: log it with the request, and give the user a reference instead of details.
      const id = requestId(req);
      const path = req.originalUrl.split("?")[0]!.replace(/\/play\/[^/]+/, "/play/…"); // no signed tokens in logs
      console.error(`[${id}] ${req.method} ${path} failed:`, err);
      body = { error: { code: "INTERNAL_ERROR", message: `Something went wrong. If it keeps happening, mention reference ${id}.`, requestId: id } };
    }
  }
  if (res.headersSent) {
    res.end();
    return;
  }
  res.status(STATUS[body.error.code]).json(body);
};
