import mongoose from "mongoose";
import { requireEnv } from "./env.js";

/**
 * Vercel runs many short-lived instances, so the connection promise is cached on
 * globalThis and reused across invocations of a warm instance.
 */
type Cache = { conn: typeof mongoose | null; promise: Promise<typeof mongoose> | null };
const g = globalThis as typeof globalThis & { __mrag_mongoose?: Cache };
const cache: Cache = (g.__mrag_mongoose ??= { conn: null, promise: null });

export async function connectDb(uri: string = requireEnv("MONGODB_URI")): Promise<typeof mongoose> {
  if (cache.conn) return cache.conn;
  cache.promise ??= mongoose
    .connect(uri, { bufferCommands: false, serverSelectionTimeoutMS: 10_000, maxPoolSize: 10 })
    .catch((err: unknown) => {
      cache.promise = null; // let the next call retry
      throw err;
    });
  cache.conn = await cache.promise;
  return cache.conn;
}

/** True when the connection answers a ping. Never throws. */
export async function pingDb(): Promise<boolean> {
  try {
    const conn = await connectDb();
    await conn.connection.db?.admin().ping();
    return true;
  } catch {
    return false;
  }
}

export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
  cache.conn = null;
  cache.promise = null;
}
