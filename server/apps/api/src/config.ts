import { z } from "zod";
import { isMediaKind, type DocumentKind } from "@mrag/shared";

const UNITS = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

/** "15m" → 900000. Units: s, m, h, d. */
export function parseDuration(value: string): number {
  const m = /^(\d+)\s*([smhd])$/.exec(value.trim());
  if (!m) throw new Error(`Invalid duration "${value}" (use e.g. 15m, 30d)`);
  return Number(m[1]) * UNITS[m[2] as keyof typeof UNITS];
}

const duration = z.string().refine((v) => {
  try {
    parseDuration(v);
    return true;
  } catch {
    return false;
  }
}, "Invalid duration (use e.g. 15m, 30d)");

const AuthConfigSchema = z.object({
  NODE_ENV: z.string().default("development"),
  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
  JWT_REFRESH_SECRET: z.string().min(32, "JWT_REFRESH_SECRET must be at least 32 characters"),
  ACCESS_TOKEN_TTL: duration.default("15m"),
  REFRESH_TOKEN_TTL: duration.default("30d"),
  /** Comma-separated origins allowed to call /auth/refresh and /auth/logout. */
  APP_ORIGINS: z.string().default("http://localhost:5173"),
});

export type AuthConfig = {
  isProduction: boolean;
  accessSecret: Uint8Array;
  refreshSecret: string;
  accessTtl: string;
  refreshTtlMs: number;
  appOrigins: string[];
};

let cached: AuthConfig | undefined;

/** Parsed on first use, so a missing secret fails the auth routes with a clear message. */
export function authConfig(): AuthConfig {
  if (cached) return cached;
  const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v.trim() !== ""));
  const env = AuthConfigSchema.parse(raw);
  cached = {
    isProduction: env.NODE_ENV === "production",
    accessSecret: new TextEncoder().encode(env.JWT_ACCESS_SECRET),
    refreshSecret: env.JWT_REFRESH_SECRET,
    accessTtl: env.ACCESS_TOKEN_TTL,
    refreshTtlMs: parseDuration(env.REFRESH_TOKEN_TTL),
    appOrigins: env.APP_ORIGINS.split(",").map((o) => o.trim().replace(/\/$/, "")).filter(Boolean),
  };
  return cached;
}

/** Tests only: forget the parsed config so changed env vars are picked up. */
export function resetAuthConfig(): void {
  cached = undefined;
}

function positiveNumber(raw: string | undefined, fallback: number): number {
  const n = Number(raw ?? fallback);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Largest upload accepted: MAX_UPLOAD_MB (default 50), or MAX_MEDIA_UPLOAD_MB (default 200) for audio and video. */
export function maxUploadBytes(kind?: DocumentKind): number {
  const mb = kind && isMediaKind(kind) ? positiveNumber(process.env.MAX_MEDIA_UPLOAD_MB, 200) : positiveNumber(process.env.MAX_UPLOAD_MB, 50);
  return mb * 1024 * 1024;
}

/** Audio and video a user may keep in total, from MAX_MEDIA_MINUTES (default 60). */
export function maxMediaSeconds(): number {
  return positiveNumber(process.env.MAX_MEDIA_MINUTES, 60) * 60;
}

export type Effort = "low" | "medium" | "high";
export type RetrievalMode = "hybrid" | "vector";
const EFFORTS: readonly Effort[] = ["low", "medium", "high"];

function oneOf<T extends string>(raw: string | undefined, allowed: readonly T[], fallback: T): T {
  const v = raw?.trim().toLowerCase();
  return v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

/**
 * Retrieval and model settings, read on every call (cheap) so the eval runner can compare variants in one process.
 * Defaults come from the Phase 9 evals (see PLAN.md §13, Phase 9):
 * - RETRIEVAL_MODE: `hybrid` (vector + Atlas Search full-text, fused by rank) or `vector`.
 * - RETRIEVAL_TOP_K: chunks per search (default 8).
 * - AGENT_EFFORT / HELPER_EFFORT: effort for Sonnet (agent) and Haiku (grading, rewrites, answer check).
 */
export function ragSettings(): { retrievalMode: RetrievalMode; topK: number; agentEffort: Effort; helperEffort: Effort } {
  return {
    retrievalMode: oneOf(process.env.RETRIEVAL_MODE, ["hybrid", "vector"] as const, "hybrid"),
    topK: Math.min(Math.round(positiveNumber(process.env.RETRIEVAL_TOP_K, 8)), 20),
    agentEffort: oneOf(process.env.AGENT_EFFORT, EFFORTS, "low"),
    helperEffort: oneOf(process.env.HELPER_EFFORT, EFFORTS, "low"),
  };
}

/** A daily limit from env: a positive number, or `0`/`off` for no limit. */
function dailyLimit(raw: string | undefined, fallback: number): number {
  const v = raw?.trim().toLowerCase();
  if (v === "0" || v === "off") return Infinity;
  return positiveNumber(v, fallback);
}

/**
 * Daily cost limits (UTC days), read on every call. Defaults fit a small app on paid API keys:
 * - DAILY_CHAT_LIMIT: questions per user (100).
 * - DAILY_TOKEN_LIMIT: Claude tokens per user, input + output (3,000,000; a question uses about 12–20k).
 * - APP_DAILY_TOKEN_LIMIT: Claude tokens for the whole app (30,000,000), a ceiling on the day's bill.
 * - DAILY_UPLOAD_LIMIT / DAILY_UPLOAD_MB: files and megabytes registered per user (50 files, 2,000 MB).
 */
export function usageLimits() {
  return {
    chatsPerDay: dailyLimit(process.env.DAILY_CHAT_LIMIT, 100),
    tokensPerDay: dailyLimit(process.env.DAILY_TOKEN_LIMIT, 3_000_000),
    appTokensPerDay: dailyLimit(process.env.APP_DAILY_TOKEN_LIMIT, 30_000_000),
    uploadsPerDay: dailyLimit(process.env.DAILY_UPLOAD_LIMIT, 50),
    uploadBytesPerDay: dailyLimit(process.env.DAILY_UPLOAD_MB, 2_000) * 1024 * 1024,
  };
}

/** Rate limits are on unless RATE_LIMITS=off (the test suite turns them off, except in their own tests). */
export const rateLimitsEnabled = () => process.env.RATE_LIMITS?.trim().toLowerCase() !== "off";
