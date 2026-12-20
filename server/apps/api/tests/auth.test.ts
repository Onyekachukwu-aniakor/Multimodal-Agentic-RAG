import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectDb, disconnectDb, RefreshToken, User } from "@mrag/core";
import { ApiErrorSchema, AuthResponseSchema, MeResponseSchema } from "@mrag/shared";
import { resetAuthConfig } from "../src/config.js";
import { createApp } from "../src/createApp.js";

const ORIGIN = "http://localhost:5173";
const app = createApp();
let mongod: MongoMemoryServer;

beforeAll(async () => {
  // Pinned so the cached binary is reused; override with MONGOMS_VERSION.
  mongod = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION ?? "7.0.24" } });
  process.env.MONGODB_URI = mongod.getUri("auth-test");
  process.env.JWT_ACCESS_SECRET = "test-access-secret-that-is-long-enough-123";
  process.env.JWT_REFRESH_SECRET = "test-refresh-secret-that-is-long-enough-456";
  process.env.APP_ORIGINS = ORIGIN;
  process.env.NODE_ENV = "test";
  resetAuthConfig();
  await connectDb(process.env.MONGODB_URI);
  await Promise.all([User.init(), RefreshToken.init()]); // build unique indexes
}, 120_000);

afterAll(async () => {
  await disconnectDb();
  await mongod?.stop();
});

beforeEach(async () => {
  await Promise.all([User.deleteMany({}), RefreshToken.deleteMany({})]);
});

const alice = { email: "Alice@Example.com", password: "correct horse battery", name: "Alice" };

function setCookies(res: request.Response): string[] {
  return ([] as string[]).concat(res.headers["set-cookie"] ?? []);
}

/** Value of the mrag_rt cookie from a response, or undefined. */
function refreshCookie(res: request.Response): string | undefined {
  const raw = setCookies(res);
  const line = raw.find((c) => c.startsWith("mrag_rt="));
  const value = line?.split(";")[0]?.slice("mrag_rt=".length);
  return value || undefined;
}

const register = () => request(app).post("/api/v1/auth/register").send(alice);
const refresh = (cookie: string | undefined) => {
  const req = request(app).post("/api/v1/auth/refresh").set("Origin", ORIGIN);
  return cookie ? req.set("Cookie", `mrag_rt=${cookie}`) : req;
};

describe("register", () => {
  it("creates the user, returns an access token and sets a strict httpOnly refresh cookie", async () => {
    const res = await register();
    expect(res.status).toBe(201);
    const body = AuthResponseSchema.parse(res.body);
    expect(body.user).toMatchObject({ email: "alice@example.com", name: "Alice", role: "user" });
    expect(JSON.stringify(res.body)).not.toContain("passwordHash");

    const cookie = setCookies(res).find((c) => c.startsWith("mrag_rt="))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);

    // Only a hash is stored.
    const stored = await RefreshToken.findOne();
    expect(stored?.tokenHash).not.toBe(refreshCookie(res));
  });

  it("rejects a duplicate email with 409", async () => {
    await register();
    const res = await register();
    expect(res.status).toBe(409);
    expect(ApiErrorSchema.parse(res.body).error.code).toBe("CONFLICT");
  });

  it("returns field errors for invalid input", async () => {
    const res = await request(app).post("/api/v1/auth/register").send({ email: "nope", password: "short", name: "" });
    expect(res.status).toBe(400);
    const { error } = ApiErrorSchema.parse(res.body);
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(Object.keys(error.fieldErrors ?? {})).toEqual(expect.arrayContaining(["email", "password", "name"]));
  });
});

describe("login and /me", () => {
  it("logs in with the right password and rejects the wrong one with the same message", async () => {
    await register();
    const wrong = await request(app).post("/api/v1/auth/login").send({ email: alice.email, password: "wrong password" });
    const unknown = await request(app).post("/api/v1/auth/login").send({ email: "bob@example.com", password: "whatever1" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);

    const ok = await request(app).post("/api/v1/auth/login").send({ email: alice.email, password: alice.password });
    expect(ok.status).toBe(200);
    const { accessToken } = AuthResponseSchema.parse(ok.body);

    const me = await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${accessToken}`);
    expect(me.status).toBe(200);
    expect(MeResponseSchema.parse(me.body).user.email).toBe("alice@example.com");
  });

  it("rejects /me without a valid token", async () => {
    expect((await request(app).get("/api/v1/auth/me")).status).toBe(401);
    const bad = await request(app).get("/api/v1/auth/me").set("Authorization", "Bearer not.a.jwt");
    expect(bad.status).toBe(401);
    expect(ApiErrorSchema.parse(bad.body).error.code).toBe("UNAUTHORIZED");
  });
});

describe("refresh", () => {
  it("requires a trusted Origin", async () => {
    const cookie = refreshCookie(await register());
    const res = await request(app).post("/api/v1/auth/refresh").set("Cookie", `mrag_rt=${cookie}`);
    expect(res.status).toBe(403);
    const evil = await request(app).post("/api/v1/auth/refresh").set("Origin", "https://evil.example").set("Cookie", `mrag_rt=${cookie}`);
    expect(evil.status).toBe(403);
  });

  it("rotates the refresh token on every use", async () => {
    const first = refreshCookie(await register());
    const res = await refresh(first);
    expect(res.status).toBe(200);
    AuthResponseSchema.parse(res.body);
    const second = refreshCookie(res);
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
    expect((await refresh(second)).status).toBe(200);
  });

  it("revokes the whole family when an old token is reused", async () => {
    const first = refreshCookie(await register());
    const second = refreshCookie(await refresh(first));

    const reuse = await refresh(first);
    expect(reuse.status).toBe(401);

    // The legitimate newer token is now dead too.
    expect((await refresh(second)).status).toBe(401);
    expect(await RefreshToken.countDocuments({ revokedAt: null })).toBe(0);
  });

  it("treats two parallel refreshes with the same token as reuse (why the client must refresh once)", async () => {
    const first = refreshCookie(await register());
    const results = await Promise.all([refresh(first), refresh(first)]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toContain(401);
  });

  it("returns 401 without a cookie", async () => {
    expect((await refresh(undefined)).status).toBe(401);
  });
});

describe("logout", () => {
  it("revokes the session and clears the cookie", async () => {
    const cookie = refreshCookie(await register());
    const res = await request(app).post("/api/v1/auth/logout").set("Origin", ORIGIN).set("Cookie", `mrag_rt=${cookie}`);
    expect(res.status).toBe(204);
    expect(setCookies(res).join()).toMatch(/mrag_rt=;/);
    expect((await refresh(cookie)).status).toBe(401);
  });
});
