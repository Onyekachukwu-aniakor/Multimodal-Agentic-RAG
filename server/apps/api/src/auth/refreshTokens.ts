import crypto from "node:crypto";
import type { Types } from "mongoose";
import { RefreshToken } from "@mrag/core";
import { authConfig } from "../config.js";
import { AppError } from "../http/errors.js";
import { generateRefreshToken, hashRefreshToken } from "./tokens.js";

const sessionExpired = () => new AppError("UNAUTHORIZED", "Your session has expired. Please log in again.");

/** Issues a refresh token; pass `family` to continue an existing session. */
export async function issueRefreshToken(userId: Types.ObjectId | string, family: string = crypto.randomUUID()) {
  const token = generateRefreshToken();
  const doc = await RefreshToken.create({
    userId,
    tokenHash: hashRefreshToken(token),
    family,
    expiresAt: new Date(Date.now() + authConfig().refreshTtlMs),
  });
  return { token, id: doc._id, family };
}

async function revokeFamily(family: string) {
  await RefreshToken.updateMany({ family, revokedAt: null }, { $set: { revokedAt: new Date() } });
}

/**
 * Exchanges a refresh token for a new one in the same family.
 * A token that was already used (or is used twice at once) revokes the whole family.
 */
export async function rotateRefreshToken(token: string) {
  const existing = await RefreshToken.findOne({ tokenHash: hashRefreshToken(token) });
  if (!existing) throw sessionExpired();

  if (existing.revokedAt) {
    await revokeFamily(existing.family);
    throw sessionExpired();
  }
  if (existing.expiresAt.getTime() <= Date.now()) throw sessionExpired();

  // Claim the token atomically: if a parallel request got here first, treat it as reuse.
  const claimed = await RefreshToken.findOneAndUpdate(
    { _id: existing._id, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
  if (!claimed) {
    await revokeFamily(existing.family);
    throw sessionExpired();
  }

  const next = await issueRefreshToken(existing.userId, existing.family);
  await RefreshToken.updateOne({ _id: existing._id }, { $set: { replacedBy: next.id } });
  return { userId: existing.userId, token: next.token };
}

/** Logout: revokes the presented token's whole family. Unknown tokens are ignored. */
export async function revokeRefreshToken(token: string): Promise<void> {
  const existing = await RefreshToken.findOne({ tokenHash: hashRefreshToken(token) });
  if (existing) await revokeFamily(existing.family);
}
