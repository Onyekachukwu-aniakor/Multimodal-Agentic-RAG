import express, { type Express } from "express";
import cookieParser from "cookie-parser";
import { serve } from "inngest/express";
import { inngest, functions } from "./jobs/index.js";
import { v1Router } from "./routes/v1/index.js";
import { errorHandler, notFound } from "./http/errors.js";

/** Adds middleware, routes and error handling to an Express app. */
export function configureApp(app: Express): Express {
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  // Inngest calls this over HTTP; requests are verified with INNGEST_SIGNING_KEY.
  app.use("/api/inngest", express.json({ limit: "10mb" }), serve({ client: inngest, functions }));

  app.use("/api/v1", express.json({ limit: "1mb" }), cookieParser(), v1Router);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export function createApp(): Express {
  return configureApp(express());
}
