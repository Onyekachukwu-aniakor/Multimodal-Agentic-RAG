import type { Response } from "express";
import type { ChatStreamEvent } from "@mrag/shared";

const HEARTBEAT_MS = 15_000;

/** Server-Sent Events on an Express response. Headers go out on `open()`, so earlier errors can still be JSON. */
export function sseStream(res: Response) {
  let heartbeat: NodeJS.Timeout | undefined;
  const api = {
    get opened() {
      return res.headersSent;
    },
    open() {
      if (res.headersSent) return;
      res.status(200);
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no"); // no proxy buffering
      res.flushHeaders();
      res.write(": connected\n\n");
      // Comment lines keep idle connections (and proxies) from timing out while the agent works.
      heartbeat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);
    },
    send(event: ChatStreamEvent) {
      if (res.writableEnded) return;
      api.open();
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`);
    },
    close() {
      clearInterval(heartbeat);
      heartbeat = undefined;
      if (!res.writableEnded) res.end();
    },
  };
  return api;
}
