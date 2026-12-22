import { MongoMemoryServer } from "mongodb-memory-server";
import { connectDb, disconnectDb } from "@mrag/core";
import { resetAuthConfig } from "../../src/config.js";

export const TEST_ORIGIN = "http://localhost:5173";

/** Starts an in-memory MongoDB and sets the env the API needs. Returns a stop function. */
export async function startTestDb(name: string): Promise<() => Promise<void>> {
  // Pinned so the cached binary is reused; override with MONGOMS_VERSION.
  const mongod = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION ?? "7.0.24" } });
  process.env.MONGODB_URI = mongod.getUri(name);
  process.env.JWT_ACCESS_SECRET = "test-access-secret-that-is-long-enough-123";
  process.env.JWT_REFRESH_SECRET = "test-refresh-secret-that-is-long-enough-456";
  process.env.MEDIA_URL_SECRET = "test-media-url-secret-that-is-long-enough-789";
  process.env.APP_ORIGINS = TEST_ORIGIN;
  process.env.NODE_ENV = "test";
  resetAuthConfig();
  await connectDb(process.env.MONGODB_URI);
  return async () => {
    await disconnectDb();
    await mongod.stop();
  };
}
