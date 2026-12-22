import type { Request, RequestHandler } from "express";
import { ipKeyGenerator, rateLimit, type ClientRateLimitInfo, type Options, type Store } from "express-rate-limit";
import { connectDb, RateLimit } from "@mrag/core";
import { rateLimitsEnabled } from "../config.js";
import { AppError } from "./errors.js";

/**
 * express-rate-limit store backed by MongoDB, so every serverless instance shares the counters
 * (an in-memory store would give each instance its own). One fixed window per key; a TTL index
 * removes rows after their window, and an expired row still present just starts a new window.
 */
export class MongoRateLimitStore implements Store {
  windowMs = 60_000;
  localKeys = false;
  constructor(public readonly prefix: string) {}

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  private key(key: string) {
    return `${this.prefix}:${key}`;
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    await connectDb();
    const row = await RateLimit.findById(this.key(key)).lean();
    if (!row || row.resetAt.getTime() <= Date.now()) return undefined;
    return { totalHits: row.hits, resetTime: row.resetAt };
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    await connectDb();
    const now = new Date();
    const live = { $gt: ["$resetAt", now] };
    const update = [
      {
        $set: {
          hits: { $cond: [live, { $add: ["$hits", 1] }, 1] },
          resetAt: { $cond: [live, "$resetAt", new Date(now.getTime() + this.windowMs)] },
        },
      },
    ];
    const run = () =>
      RateLimit.collection.findOneAndUpdate({ _id: this.key(key) } as never, update, { upsert: true, returnDocument: "after" });
    let row;
    try {
      row = await run();
    } catch (err) {
      // Two first hits racing to insert the same key: the loser retries as an update.
      if ((err as { code?: number }).code !== 11000) throw err;
      row = await run();
    }
    return { totalHits: row!.hits as number, resetTime: row!.resetAt as Date };
  }

  async decrement(key: string): Promise<void> {
    await connectDb();
    await RateLimit.updateOne({ _id: this.key(key), hits: { $gt: 0 } }, { $inc: { hits: -1 } });
  }

  async resetKey(key: string): Promise<void> {
    await connectDb();
    await RateLimit.deleteOne({ _id: this.key(key) });
  }
}

/** The client's IP (IPv6 grouped by /56, so one host can't rotate addresses within its block). */
export const ipKey = (req: Request) => ipKeyGenerator(req.ip ?? "unknown");

type LimitOptions = {
  /** Key prefix, unique per limiter. */
  name: string;
  windowMs: number;
  limit: number;
  /** Defaults to the client's IP. */
  key?: (req: Request) => string;
  message: string;
  /** Count only failed requests (status ≥ 400), e.g. login attempts per account. */
  onlyFailures?: boolean;
};

/**
 * A rate limiter that answers 429 with the API's error shape and a Retry-After header. A store error lets the
 * request through (a database hiccup shouldn't lock everyone out; the routes need the database anyway).
 */
export function limiter(opts: LimitOptions): RequestHandler {
  return rateLimit({
    windowMs: opts.windowMs,
    limit: opts.limit,
    store: new MongoRateLimitStore(opts.name),
    keyGenerator: opts.key ?? ipKey,
    skip: () => !rateLimitsEnabled(),
    skipSuccessfulRequests: opts.onlyFailures ?? false,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    passOnStoreError: true,
    identifier: opts.name,
    handler: (req, res, next) => {
      // express-rate-limit sets req.rateLimit (its type augmentation isn't picked up under NodeNext).
      const reset = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
      if (reset) res.setHeader("Retry-After", Math.max(1, Math.ceil((reset.getTime() - Date.now()) / 1000)));
      next(new AppError("RATE_LIMITED", opts.message));
    },
  });
}

const MINUTE = 60_000;
const tryLater = "Too many requests. Please wait a moment and try again.";
const userKey = (req: Request) => req.auth?.userId ?? ipKey(req);
/** Login attempts per account: the email from the body (lowercased), or the IP when there is none. */
const emailKey = (req: Request) => {
  const email: unknown = req.body?.email;
  return typeof email === "string" && email.trim() ? `email:${email.trim().toLowerCase()}` : `ip:${ipKey(req)}`;
};

/**
 * The app's limits. Per IP before sign-in; per user after `requireAuth` (so place those inside the routers).
 * Values are per window and shared by all instances.
 */
export const limits = {
  /** Every /api/v1 request, per IP: a ceiling against floods (pages load many thumbnails). */
  api: limiter({ name: "api", windowMs: MINUTE, limit: 600, message: tryLater }),
  /** Login per IP, and failed logins per account (slows password guessing spread over many IPs). */
  login: limiter({ name: "login", windowMs: 15 * MINUTE, limit: 20, message: "Too many sign-in attempts. Please wait 15 minutes and try again." }),
  loginFailures: limiter({
    name: "login-fail",
    windowMs: 15 * MINUTE,
    limit: 10,
    key: emailKey,
    onlyFailures: true,
    message: "Too many failed sign-in attempts for this account. Please wait 15 minutes and try again.",
  }),
  register: limiter({ name: "register", windowMs: 60 * MINUTE, limit: 5, message: "Too many accounts created from this network. Please try again later." }),
  /** Refresh and logout, per IP (the web app refreshes about every 15 minutes per tab). */
  session: limiter({ name: "session", windowMs: 15 * MINUTE, limit: 60, message: tryLater }),
  /** Chat questions per user (each runs the agent: several Claude calls). */
  chat: limiter({ name: "chat", windowMs: MINUTE, limit: 10, key: userKey, message: "You're sending questions too quickly. Please wait a minute." }),
  /** Upload tokens and registrations per user (two requests per file). */
  upload: limiter({ name: "upload", windowMs: 10 * MINUTE, limit: 100, key: userKey, message: "Too many uploads at once. Please wait a few minutes." }),
};
