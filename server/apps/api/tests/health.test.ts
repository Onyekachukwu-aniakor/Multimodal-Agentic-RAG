import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { ApiErrorSchema, HealthResponseSchema } from "@mrag/shared";

const pingDb = vi.fn<() => Promise<boolean>>();
vi.mock("@mrag/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mrag/core")>()),
  pingDb: () => pingDb(),
}));

const { createApp } = await import("../src/createApp.js");
const app = createApp();

describe("GET /api/v1/health", () => {
  it("returns ok when MongoDB answers", async () => {
    pingDb.mockResolvedValueOnce(true);
    const res = await request(app).get("/api/v1/health");
    expect(res.status).toBe(200);
    expect(HealthResponseSchema.parse(res.body)).toMatchObject({ status: "ok", mongo: "up" });
  });

  it("returns 503 when MongoDB is down", async () => {
    pingDb.mockResolvedValueOnce(false);
    const res = await request(app).get("/api/v1/health");
    expect(res.status).toBe(503);
    expect(HealthResponseSchema.parse(res.body).mongo).toBe("down");
  });
});

describe("unknown routes", () => {
  it("use the shared error shape", async () => {
    const res = await request(app).get("/api/v1/nope");
    expect(res.status).toBe(404);
    expect(ApiErrorSchema.parse(res.body).error.code).toBe("NOT_FOUND");
  });
});
