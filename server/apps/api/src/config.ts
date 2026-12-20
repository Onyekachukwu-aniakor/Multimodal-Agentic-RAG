import { z } from "zod";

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

/** Largest upload accepted, from MAX_UPLOAD_MB (default 50). */
export function maxUploadBytes(): number {
  const mb = Number(process.env.MAX_UPLOAD_MB ?? 50);
  return (Number.isFinite(mb) && mb > 0 ? mb : 50) * 1024 * 1024;
}
