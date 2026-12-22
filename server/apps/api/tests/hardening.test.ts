import express from "express";
import { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RateLimit, RefreshToken, Usage, User } from "@mrag/core";
import { ApiErrorSchema } from "@mrag/shared";
import { signAccessToken } from "../src/auth/tokens.js";
import { createApp } from "../src/createApp.js";
import { AppError, errorHandler } from "../src/http/errors.js";
import { limiter } from "../src/http/rateLimit.js";
import { APP_SUBJECT, meteredChat, recordClaudeUsage, utcDay } from "../src/services/usage.js";
import { startTestDb } from "./helpers/db.js";

vi.mock("@vercel/blob", () => ({
  head: vi.fn(async (pathname: string) => ({ url: `https://blob.test/${pathname}`, pathname, size: 600 * 1024, contentType: "application/pdf" })),
  get: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
  list: vi.fn(async () => ({ blobs: [], hasMore: false })),
}));
vi.mock("@vercel/blob/client", () => ({ generateClientTokenFromReadWriteToken: vi.fn(async () => "client-token") }));
vi.mock("../src/jobs/client.js", async (orig) => {
  const mod = await orig<typeof import("../src/jobs/client.js")>();
  vi.spyOn(mod.inngest, "send").mockResolvedValue({ ids: ["evt"] } as never);
  return mod;
});

const app = createApp();
let stop: () => Promise<void>;
const ENV_KEYS = ["RATE_LIMITS", "DAILY_CHAT_LIMIT", "DAILY_TOKEN_LIMIT", "APP_DAILY_TOKEN_LIMIT", "DAILY_UPLOAD_LIMIT", "DAILY_UPLOAD_MB"];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

beforeAll(async () => {
  stop = await startTestDb("hardening-test");
  await Promise.all([User.init(), RefreshToken.init(), RateLimit.init(), Usage.init()]);
}, 120_000);
afterAll(async () => stop?.());
beforeEach(async () => {
  await Promise.all([User.deleteMany({}), RefreshToken.deleteMany({}), RateLimit.deleteMany({}), Usage.deleteMany({})]);
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

const auth = async (userId: string) => `Bearer ${await signAccessToken({ sub: userId, role: "user" })}`;

describe("security headers", () => {
  it("sends helmet's headers with a locked-down CSP and no X-Powered-By", async () => {
    const res = await request(app).get("/api/v1/health");
    expect(res.headers["content-security-policy"]).toBe("default-src 'none';frame-ancestors 'none'");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["strict-transport-security"]).toMatch(/max-age=\d+/);
    expect(res.headers["cross-origin-resource-policy"]).toBe("same-origin");
    expect(res.headers["x-frame-options"]).toBe("SAMEORIGIN");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });
});

describe("error handling", () => {
  it("answers malformed JSON with 400 in the API's error shape", async () => {
    const res = await request(app).post("/api/v1/auth/login").set("Content-Type", "application/json").send('{"email": ');
    expect(res.status).toBe(400);
    expect(ApiErrorSchema.parse(res.body).error.code).toBe("VALIDATION_ERROR");
  });

  it("answers a body over the limit with 413", async () => {
    const res = await request(app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ email: "a@b.co", password: "x".repeat(2 * 1024 * 1024) }));
    expect(res.status).toBe(413);
    expect(ApiErrorSchema.parse(res.body).error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("hides unexpected errors behind a reference that is logged, without signed media tokens", async () => {
    const mini = express();
    mini.get("/api/v1/play/:token", () => {
      throw new Error("database exploded");
    });
    mini.use(errorHandler);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await request(mini).get("/api/v1/play/secret-token").set("x-vercel-id", "fra1::iad1::abc123");
    expect(res.status).toBe(500);
    const body = ApiErrorSchema.parse(res.body);
    expect(body.error).toMatchObject({ code: "INTERNAL_ERROR", requestId: "abc123" });
    expect(body.error.message).toContain("abc123");
    expect(body.error.message).not.toContain("exploded");
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).toContain("[abc123] GET /api/v1/play/…");
    expect(logged).not.toContain("secret-token");
    log.mockRestore();
  });
});

describe("rate limits", () => {
  beforeEach(() => {
    process.env.RATE_LIMITS = "on";
  });

  it("limits failed logins per account, with Retry-After and the error shape; a success doesn't count", async () => {
    await request(app).post("/api/v1/auth/register").send({ email: "carol@example.com", password: "correct horse battery", name: "C" });
    const login = (password: string) => request(app).post("/api/v1/auth/login").send({ email: "Carol@Example.com", password });
    expect((await login("correct horse battery")).status).toBe(200);
    for (let i = 0; i < 10; i++) expect((await login("wrong password!")).status).toBe(401);
    const blocked = await login("correct horse battery");
    expect(blocked.status).toBe(429);
    expect(ApiErrorSchema.parse(blocked.body).error.code).toBe("RATE_LIMITED");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(800);
    expect(blocked.headers["ratelimit-policy"]).toBeDefined();
    // Another account from the same IP is still fine.
    const other = await request(app).post("/api/v1/auth/login").send({ email: "dave@example.com", password: "whatever-pass" });
    expect(other.status).toBe(401);
  });

  it("limits registrations per IP", async () => {
    const reg = (n: number) => request(app).post("/api/v1/auth/register").send({ email: `u${n}@example.com`, password: "correct horse battery", name: "U" });
    for (let i = 0; i < 5; i++) expect((await reg(i)).status).toBe(201);
    expect((await reg(5)).status).toBe(429);
  });

  it("shares counters between app instances (MongoDB store) and starts a new window when one ends", async () => {
    const mini = (n: number) => {
      const a = express();
      a.set("trust proxy", 1);
      a.get("/x", limiter({ name: "shared-test", windowMs: 60_000, limit: 3, message: "slow down" }), (_req, res) => {
        res.json({ n });
      });
      a.use(errorHandler);
      return a;
    };
    const [one, two] = [mini(1), mini(2)];
    expect((await request(one).get("/x")).status).toBe(200);
    expect((await request(two).get("/x")).status).toBe(200);
    expect((await request(one).get("/x")).status).toBe(200);
    const blocked = await request(two).get("/x");
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.message).toBe("slow down");
    // Client IPs come from X-Forwarded-For (one trusted proxy hop): another client has its own counter.
    expect((await request(two).get("/x").set("X-Forwarded-For", "203.0.113.9")).status).toBe(200);

    await RateLimit.updateMany({}, { $set: { resetAt: new Date(Date.now() - 1000) } }); // the window ended
    expect((await request(one).get("/x")).status).toBe(200);
    const row = await RateLimit.findOne({ _id: { $regex: /^shared-test:/ }, hits: 1 }).lean();
    expect(row?.resetAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("limits chat questions per user, not per IP", async () => {
    const alice = await auth(new Types.ObjectId().toString());
    const bob = await auth(new Types.ObjectId().toString());
    // Invalid bodies still pass through the limiter first (400 each), which keeps the test free of the agent.
    const ask = (a: string) => request(app).post("/api/v1/chat").set("Authorization", a).send({});
    for (let i = 0; i < 10; i++) expect((await ask(alice)).status).toBe(400);
    expect((await ask(alice)).status).toBe(429);
    expect((await ask(bob)).status).toBe(400);
  });

  it("is off with RATE_LIMITS=off", async () => {
    process.env.RATE_LIMITS = "off";
    const reg = (n: number) => request(app).post("/api/v1/auth/register").send({ email: `v${n}@example.com`, password: "correct horse battery", name: "V" });
    for (let i = 0; i < 7; i++) expect((await reg(i)).status).toBe(201);
    expect(await RateLimit.countDocuments()).toBe(0);
  });
});

describe("daily cost limits", () => {
  const userId = new Types.ObjectId().toString();
  const usage = (subject: string) => Usage.findOne({ subject, day: utcDay() }).lean();
  /** A pretend agent run that makes one Claude call. */
  const claudeRun = (input: number, output: number) => async () => {
    await new Promise((r) => setTimeout(r, 1)); // across an await, like the real graph
    recordClaudeUsage({ input_tokens: input, output_tokens: output, cache_read_input_tokens: 100, cache_creation_input_tokens: null });
    return "answer";
  };

  it("counts each question and its Claude tokens for the user and the app", async () => {
    expect(await meteredChat(userId, claudeRun(1000, 200))).toBe("answer");
    await meteredChat(userId, claudeRun(500, 50));
    expect(await usage(userId)).toMatchObject({ chats: 2, inputTokens: 1700, outputTokens: 250 });
    expect(await usage(APP_SUBJECT)).toMatchObject({ chats: 2, inputTokens: 1700, outputTokens: 250 });
    // Usage outside a metered chat (e.g. ingestion captions) is not counted anywhere.
    recordClaudeUsage({ input_tokens: 999, output_tokens: 999 });
    expect((await usage(userId))?.inputTokens).toBe(1700);
  });

  it("refuses with 429 once the user's questions or tokens for today are used up", async () => {
    process.env.DAILY_CHAT_LIMIT = "2";
    await meteredChat(userId, claudeRun(10, 10));
    await meteredChat(userId, claudeRun(10, 10));
    await expect(meteredChat(userId, claudeRun(10, 10))).rejects.toMatchObject({ code: "RATE_LIMITED" });

    process.env.DAILY_CHAT_LIMIT = "off";
    process.env.DAILY_TOKEN_LIMIT = "50";
    await expect(meteredChat(userId, claudeRun(10, 10))).rejects.toThrow(/today's limit/);
  });

  it("refuses everyone once the app's token budget for today is used up", async () => {
    process.env.APP_DAILY_TOKEN_LIMIT = "1000";
    await meteredChat(userId, claudeRun(900, 100));
    const someoneElse = new Types.ObjectId().toString();
    const err = await meteredChat(someoneElse, claudeRun(1, 1)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).message).toMatch(/the app has reached/i);
  });

  it("counts a failed run's tokens, but not a request refused before Claude ran", async () => {
    await expect(
      meteredChat(userId, async () => {
        recordClaudeUsage({ input_tokens: 300, output_tokens: 30 });
        throw new Error("agent crashed");
      }),
    ).rejects.toThrow("agent crashed");
    await expect(meteredChat(userId, async () => Promise.reject(new AppError("CONFLICT", "busy")))).rejects.toThrow("busy");
    expect(await usage(userId)).toMatchObject({ chats: 1, inputTokens: 300, outputTokens: 30 });
  });

  it("limits uploads per day at the token and the registration", async () => {
    process.env.DAILY_UPLOAD_LIMIT = "1";
    const a = await auth(userId);
    const token = () =>
      request(app).post("/api/v1/uploads/token").set("Authorization", a).send({ filename: "a.pdf", contentType: "application/pdf", sizeBytes: 1000 });
    const register = () =>
      request(app)
        .post("/api/v1/documents")
        .set("Authorization", a)
        .send({ pathname: `users/${userId}/uploads/${new Types.ObjectId()}/a.pdf`, filename: "a.pdf" });
    expect((await token()).status).toBe(201);
    expect((await register()).status).toBe(201);
    expect(await usage(userId)).toMatchObject({ uploads: 1, uploadBytes: 600 * 1024 });
    const blocked = await token();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.message).toMatch(/today's limit for uploads/);
    expect((await register()).status).toBe(429);

    process.env.DAILY_UPLOAD_LIMIT = "50";
    process.env.DAILY_UPLOAD_MB = "1"; // 600 KB used; another 600 KB file would pass 1 MB
    expect((await register()).status).toBe(429);
  });
});
