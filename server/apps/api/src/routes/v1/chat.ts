import { waitUntil } from "@vercel/functions";
import { Router } from "express";
import { ChatRequestSchema, type ChatResponse } from "@mrag/shared";
import { requireAuth } from "../../auth/middleware.js";
import { AppError } from "../../http/errors.js";
import { sseStream } from "../../http/sse.js";
import { limits } from "../../http/rateLimit.js";
import { withDb } from "../../http/withDb.js";
import { runChat } from "../../services/chatRunner.js";
import { flushTraces } from "../../services/tracing.js";
import { meteredChat } from "../../services/usage.js";

export const chatRouter = Router();
chatRouter.use(requireAuth, withDb, limits.chat);

/** Non-streaming chat (Axios): the agent searches the user's documents and answers with citations. */
chatRouter.post("/", async (req, res) => {
  const input = ChatRequestSchema.parse(req.body);
  // Not cancellable: if the client leaves, the run still finishes and the turn is saved (waitUntil, see below).
  const userId = req.auth!.userId;
  const run = meteredChat(userId, () => runChat(userId, input));
  // The function stays alive until the run is saved and its LangSmith trace is sent.
  waitUntil(run.catch(() => undefined).then(flushTraces));
  const body: ChatResponse = await run;
  res.json(body);
});

/**
 * Streaming chat (fetch + SSE). Validation, ownership and lock errors are normal JSON responses;
 * once the stream is open, a failure is sent as an `error` event. A client disconnect aborts the run.
 */
chatRouter.post("/stream", async (req, res) => {
  const input = ChatRequestSchema.parse(req.body);
  const sse = sseStream(res);
  const abort = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) abort.abort();
  });

  // On Vercel the disconnect was not seen here in testing, even with `supportsCancellation` (vercel.json): the run
  // finishes and is saved. If Vercel does cancel, it may stop the invocation; waitUntil keeps it alive for cleanup.
  const run = streamRun();
  waitUntil(run.catch(() => undefined).then(flushTraces));
  await run;

  async function streamRun() {
    try {
      const userId = req.auth!.userId;
      const result = await meteredChat(userId, () =>
        runChat(userId, input, {
          signal: abort.signal,
          onStart: () => sse.open(),
          onEvent: (event) => sse.send(event),
        }),
      );
      sse.send({ type: "sources", data: { sources: result.sources } });
      sse.send({ type: "done", data: { threadId: result.threadId, messageId: result.messageId, answer: result.answer } });
    } catch (err) {
      if (!sse.opened) throw err; // still a normal JSON error
      if (!abort.signal.aborted) {
        console.error("Chat stream failed", err);
        const known = err instanceof AppError;
        sse.send({
          type: "error",
          data: { code: known ? err.code : "INTERNAL_ERROR", message: known ? err.message : "Something went wrong" },
        });
      }
    } finally {
      if (sse.opened) sse.close(); // otherwise the error handler writes the JSON response
    }
  }
});
