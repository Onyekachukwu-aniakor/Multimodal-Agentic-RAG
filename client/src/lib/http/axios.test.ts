import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { server, testUser } from "../../test/server";
import { api, REFRESH_LOCK, refreshSession, setAuthFailureHandler } from "./axios";
import { tokenStore } from "./tokenStore";

const unauthorized = () => HttpResponse.json({ error: { code: "UNAUTHORIZED", message: "expired" } }, { status: 401 });

/** /items accepts only the "fresh" token; /auth/refresh hands it out and counts calls. */
function setup({ refreshOk = true } = {}) {
  const calls = { refresh: 0, items: 0 };
  server.use(
    http.post("*/api/v1/auth/refresh", async () => {
      calls.refresh++;
      await new Promise((r) => setTimeout(r, 20)); // keep it in flight while others fail
      return refreshOk ? HttpResponse.json({ accessToken: "fresh", user: testUser }) : unauthorized();
    }),
    http.get("*/api/v1/items", ({ request }) => {
      calls.items++;
      return request.headers.get("authorization") === "Bearer fresh" ? HttpResponse.json({ ok: true }) : unauthorized();
    }),
  );
  return calls;
}

describe("axios 401 handling", () => {
  it("runs ONE refresh for ten parallel 401s, then retries them all", async () => {
    const calls = setup();
    tokenStore.set("expired");

    const results = await Promise.all(Array.from({ length: 10 }, () => api.get("/items")));

    expect(results.every((r) => r.data.ok)).toBe(true);
    expect(calls.refresh).toBe(1);
    expect(tokenStore.get()).toBe("fresh");
  });

  it("dedupes direct refreshSession() calls (e.g. StrictMode double effects)", async () => {
    const calls = setup();
    const [a, b] = await Promise.all([refreshSession(), refreshSession()]);
    expect(a.accessToken).toBe("fresh");
    expect(b).toEqual(a);
    expect(calls.refresh).toBe(1);
  });

  it("refreshes inside a lock shared by all tabs, so another tab's refresh finishes first", async () => {
    const calls = setup();
    // A minimal Web Locks: one holder per name, the rest wait in order.
    const queues = new Map<string, Promise<unknown>>();
    const request = vi.fn((name: string, fn: () => Promise<unknown>) => {
      const run = (queues.get(name) ?? Promise.resolve()).then(fn);
      queues.set(name, run.catch(() => undefined));
      return run;
    });
    vi.stubGlobal("navigator", { ...navigator, locks: { request } });
    try {
      // "Another tab" holds the lock until we release it.
      let release!: () => void;
      void navigator.locks.request(REFRESH_LOCK, () => new Promise<void>((r) => (release = r)));
      const refreshed = refreshSession();
      await new Promise((r) => setTimeout(r, 50));
      expect(calls.refresh).toBe(0); // waiting for the other tab
      release();
      expect((await refreshed).accessToken).toBe("fresh");
      expect(calls.refresh).toBe(1);
      expect(request).toHaveBeenCalledWith(REFRESH_LOCK, expect.any(Function));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("when the refresh fails: clears the token, signals logout, and rejects with the original 401", async () => {
    setup({ refreshOk: false });
    const onFailure = vi.fn();
    setAuthFailureHandler(onFailure);
    tokenStore.set("expired");

    await expect(api.get("/items")).rejects.toMatchObject({ response: { status: 401 } });
    expect(tokenStore.get()).toBeNull();
    expect(onFailure).toHaveBeenCalled();
    setAuthFailureHandler(() => {});
  });

  it("does not try to refresh when login itself returns 401", async () => {
    const calls = setup();
    server.use(http.post("*/api/v1/auth/login", unauthorized));
    await expect(api.post("/auth/login", {})).rejects.toMatchObject({ response: { status: 401 } });
    expect(calls.refresh).toBe(0);
  });

  it("attaches the in-memory token as a Bearer header", async () => {
    let seen: string | null = null;
    server.use(
      http.get("*/api/v1/echo", ({ request }) => {
        seen = request.headers.get("authorization");
        return HttpResponse.json({});
      }),
    );
    tokenStore.set("abc");
    await api.get("/echo");
    expect(seen).toBe("Bearer abc");
  });
});
