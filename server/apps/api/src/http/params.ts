import { isValidObjectId } from "mongoose";
import { AppError } from "./errors.js";

/** A route `:id` that must be a MongoDB ObjectId; anything else is a 404 (never a 500). */
export function objectIdParam(value: unknown, what = "Document"): string {
  if (typeof value !== "string" || !isValidObjectId(value) || value.length !== 24) {
    throw new AppError("NOT_FOUND", `${what} not found`);
  }
  return value;
}
