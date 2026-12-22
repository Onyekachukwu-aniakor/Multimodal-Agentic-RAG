import { describe, expect, it, vi } from "vitest";
import { isQuotaExhausted, isTransientGeminiError, withGeminiRetry } from "./gemini.js";

describe("withGeminiRetry", () => {
  it("retries transient errors, then succeeds", async () => {
    const fn = vi.fn().mockRejectedValueOnce(Object.assign(new Error("UNAVAILABLE"), { status: 503 })).mockResolvedValueOnce("ok");
    await expect(withGeminiRetry(fn, { delaysMs: [1] })).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("gives up after the last delay, and never retries other errors", async () => {
    const busy = vi.fn().mockRejectedValue(new Error('{"error":{"code":503,"message":"high demand"}}'));
    await expect(withGeminiRetry(busy, { delaysMs: [1, 1] })).rejects.toThrow("high demand");
    expect(busy).toHaveBeenCalledTimes(3);
    const bad = vi.fn().mockRejectedValue(Object.assign(new Error("INVALID_ARGUMENT"), { status: 400 }));
    await expect(withGeminiRetry(bad, { delaysMs: [1] })).rejects.toThrow("INVALID_ARGUMENT");
    expect(bad).toHaveBeenCalledTimes(1);
  });

  it("aborts a hung attempt and retries it", async () => {
    let calls = 0;
    const hangsOnce = (signal: AbortSignal) =>
      ++calls === 1
        ? new Promise<string>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)))
        : Promise.resolve("ok");
    await expect(withGeminiRetry(hangsOnce, { delaysMs: [1], timeoutMs: 20 })).resolves.toBe("ok");
    expect(calls).toBe(2);
  });

  it("recognises rate limits and overload", () => {
    expect(isTransientGeminiError({ status: 429 })).toBe(true);
    expect(isTransientGeminiError(new Error("RESOURCE_EXHAUSTED"))).toBe(true);
    expect(isTransientGeminiError(new Error("Invalid JSON"))).toBe(false);
  });

  it("doesn't retry a daily quota that is used up", async () => {
    const daily = new Error(
      '{"error":{"code":429,"message":"You exceeded your current quota ... limit: 20, model: gemini-3.8-flash, description: Generate content requests per day limit exceeded on Free Tier.\\nPlease retry in 21h17m17s.","status":"RESOURCE_EXHAUSTED"}}',
    );
    expect(isQuotaExhausted(daily)).toBe(true);
    expect(isTransientGeminiError(daily)).toBe(false);
    const fn = vi.fn().mockRejectedValue(daily);
    await expect(withGeminiRetry(fn, { delaysMs: [1] })).rejects.toBe(daily);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(isQuotaExhausted(new Error("429 Too Many Requests"))).toBe(false);
  });
});
