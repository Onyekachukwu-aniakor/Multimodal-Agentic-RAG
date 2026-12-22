import cookieParser from "cookie-parser";
import express, { type Express, type RequestHandler } from "express";
import * as helmetModule from "helmet";
import type { HelmetOptions } from "helmet";
import { serve } from "inngest/express";
import { inngest, functions } from "./jobs/index.js";
import { v1Router } from "./routes/v1/index.js";
import { errorHandler, notFound } from "./http/errors.js";
import { limits } from "./http/rateLimit.js";

// Vercel type-checks functions with CommonJS resolution, where helmet's default import isn't callable
// (TS2349); take the function from the module object, which works under both module systems.
const helmet = ((helmetModule as { default?: unknown }).default ?? helmetModule) as (options?: HelmetOptions) => RequestHandler;

/** Adds middleware, routes and error handling to an Express app. */
export function configureApp(app: Express): Express {
  app.disable("x-powered-by");
  // Vercel's proxy sets X-Forwarded-For; trust that one hop so req.ip is the client's address (rate limits).
  app.set("trust proxy", 1);

  // Security headers. The API only returns JSON and files (fetched by the app, or played by <audio>/<video> on the
  // same origin through the web app's /api rewrite), so nothing may load or frame its responses.
  app.use(
    helmet({
      contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: "same-origin" },
    }),
  );

  // Inngest calls this over HTTP; requests are verified with INNGEST_SIGNING_KEY.
  app.use("/api/inngest", express.json({ limit: "10mb" }), serve({ client: inngest, functions }));

  app.use("/api/v1", limits.api);
  // Chat requests can carry up to 3 attached images (base64); Vercel caps request bodies at 4.5 MB anyway.
  app.use("/api/v1/chat", express.json({ limit: "4500kb" }));
  app.use("/api/v1", express.json({ limit: "1mb" }), cookieParser(), v1Router);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export function createApp(): Express {
  return configureApp(express());
}
