import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import type { ChatStreamEvent } from "@mrag/shared";
import { server, testUser } from "../../test/server";
import { frame, sseResponse } from "../../test/sse";
import { api, setAuthFailureHandler } from "./axios";
import { toClientError } from "./errors";
import { streamChat } from "./stream";
import { tokenStore } from "./tokenStore";

const done = { threadId: "665f1c2e8b3e4a0012345679", messageId: "m1", answer: "Hi[1]" };
const unauthorized = () => HttpResponse.json({ error: { code: "UNAUTHORIZED", message: "expired" } }, { status: 401 });

async function collect(input = { message: "hi" }) {
  const events: ChatStreamEvent[] = [];
  await streamChat(input, { onEvent: (e) => events.push(e) });
  return events;
}

describe("streamChat (fetch + SSE)", () => {
  it("sends the in-memory token and parses events split across chunks, skipping heartbeats", async () => {
    let auth: string | null = null;
    let body: unknown;
    server.use(
      http.post("*/api/v1/chat/stream", async ({ request }) => {
        auth = request.headers.get("authorization");
        body = await request.json();
        const all = ": connected\n\n" + frame("step", { name: "search" }) + ": ping\n\n" + frame("token", { text: "Hi" }) + frame("unknown", { x: 1 }) + frame("done", done);
        return sseResponse([all.slice(0, 10), all.slice(10, 47), all.slice(47, 80), all.slice(80)]);
      }),
    );
    tokenStore.set("tok");
    expect(await collect({ message: "hi" })).toEqual([
      { type: "step", data: { name: "search" } },
      { type: "token", data: { text: "Hi" } },
      { type: "done", data: done },
    ]);
    expect(auth).toBe("Bearer tok");
    expect(body).toEqual({ message: "hi" });
  });

  it("on a 401 shares ONE refresh with Axios, then retries with the new token", async () => {
    const calls = { refresh: 0 };
    server.use(
      http.post("*/api/v1/auth/refresh", async () => {
        calls.refresh++;
        await new Promise((r) => setTimeout(r, 20));
        return HttpResponse.json({ accessToken: "fresh", user: testUser });
      }),
      http.get("*/api/v1/items", ({ request }) => (request.headers.get("authorization") === "Bearer fresh" ? HttpResponse.json({ ok: true }) : unauthorized())),
      http.post("*/api/v1/chat/stream", ({ request }) =>
        request.headers.get("authorization") === "Bearer fresh" ? sseResponse([frame("done", done)]) : unauthorized(),
      ),
    );
    tokenStore.set("expired");
    const [a, b, items] = await Promise.all([collect(), collect(), api.get("/items")]);
    expect(a).toEqual([{ type: "done", data: done }]);
    expect(b).toEqual(a);
    expect(items.data.ok).toBe(true);
    expect(calls.refresh).toBe(1);
  });

  it("ends the session when the refresh fails", async () => {
    server.use(http.post("*/api/v1/auth/refresh", unauthorized), http.post("*/api/v1/chat/stream", unauthorized));
    const onFailure = vi.fn();
    setAuthFailureHandler(onFailure);
    tokenStore.set("expired");
    const err = await collect().catch((e: unknown) => e);
    expect(toClientError(err).code).toBe("UNAUTHORIZED");
    expect(onFailure).toHaveBeenCalledOnce();
    expect(tokenStore.get()).toBeNull();
  });

  it("turns JSON errors (before the stream opens) into client errors", async () => {
    server.use(
      http.post("*/api/v1/chat/stream", () =>
        HttpResponse.json({ error: { code: "CONFLICT", message: "This conversation is full." } }, { status: 409 }),
      ),
    );
    tokenStore.set("tok");
    expect(toClientError(await collect().catch((e: unknown) => e))).toEqual({ code: "CONFLICT", message: "This conversation is full." });
  });

  it("reports a stream that ends without done or error", async () => {
    server.use(http.post("*/api/v1/chat/stream", () => sseResponse([frame("token", { text: "Hal" })])));
    tokenStore.set("tok");
    expect(toClientError(await collect().catch((e: unknown) => e)).code).toBe("NETWORK_ERROR");
  });
});
