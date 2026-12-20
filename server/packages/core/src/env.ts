import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  MONGODB_URI: z.string().min(1).optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  GOOGLE_API_KEY: z.string().optional(),
  BLOB_READ_WRITE_TOKEN: z.string().optional(),
  INNGEST_EVENT_KEY: z.string().optional(),
  INNGEST_SIGNING_KEY: z.string().optional(),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().default(1536),
  PORT: z.coerce.number().int().default(3000),
});
export type Env = z.infer<typeof EnvSchema>;

/** Reads process.env (empty strings count as unset). Call after any dotenv loading. */
export function getEnv(): Env {
  const raw = Object.fromEntries(
    Object.entries(process.env).filter(([, v]) => v !== undefined && v.trim() !== ""),
  );
  return EnvSchema.parse(raw);
}

/** Returns the variable or throws a clear error naming it. */
export function requireEnv<K extends keyof Env>(key: K): NonNullable<Env[K]> {
  const value = getEnv()[key];
  if (value === undefined || value === null) {
    throw new Error(`Missing environment variable ${String(key)}. Set it in server/.env (see .env.example).`);
  }
  return value as NonNullable<Env[K]>;
}
