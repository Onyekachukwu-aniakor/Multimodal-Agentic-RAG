import { ApiErrorSchema, ChatStreamEventSchema, type ChatRequest, type ChatStreamEvent } from "@mrag/shared";
import { API_BASE_URL, endSession, refreshSession } from "./axios";
import { ApiRequestError } from "./errors";
import { tokenStore } from "./tokenStore";

/**
 * POST /chat/stream with fetch and read its Server-Sent Events.
 * fetch is used only here (Axios can't stream in the browser). Auth behaves like the Axios
 * instance: the in-memory access token, and on a 401 the same single-flight refreshSession(),
 * then one retry. Resolves after `done` or `error`; rejects with ApiRequestError otherwise.
 */
export async function streamChat(
  input: ChatRequest,
  opts: { onEvent: (event: ChatStreamEvent) => void; signal?: AbortSignal },
): Promise<void> {
  const post = (token: string | null) =>
    fetch(`${API_BASE_URL}/chat/stream`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(input),
      signal: opts.signal,
    });

  const sent = tokenStore.get();
  let res = await post(sent).catch(networkError);
  if (res.status === 401) {
    let token: string;
    try {
      // Another request may already have refreshed: reuse its token.
      const current = tokenStore.get();
      token = current && current !== sent ? current : (await refreshSession()).accessToken;
    } catch {
      endSession();
      throw new ApiRequestError("UNAUTHORIZED", "Your session has ended. Please log in again.");
    }
    res = await post(token).catch(networkError);
  }
  if (!res.ok || !res.body) throw await toRequestError(res);

  let finished = false;
  for await (const event of readEvents(res.body)) {
    opts.onEvent(event);
    if (event.type === "done" || event.type === "error") finished = true;
  }
  if (!finished) throw new ApiRequestError("NETWORK_ERROR", "The connection closed before the answer finished. Try again.");
}

function networkError(err: unknown): never {
  if (err instanceof DOMException && err.name === "AbortError") throw err;
  throw new ApiRequestError("NETWORK_ERROR", "Can't reach the server. Check your connection.");
}

async function toRequestError(res: Response): Promise<ApiRequestError> {
  const parsed = ApiErrorSchema.safeParse(await res.json().catch(() => null));
  if (parsed.success) {
    const { code, message, fieldErrors } = parsed.data.error;
    return new ApiRequestError(code, message, fieldErrors);
  }
  return new ApiRequestError("UNKNOWN", `Request failed (${res.status})`);
}

/** Parses an SSE byte stream into typed events. Comments (heartbeats) and unknown events are skipped. */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ChatStreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = done ? "" : frames.pop()!;
    for (const frame of frames) {
      const event = parseFrame(frame);
      if (event) yield event;
    }
    if (done) return;
  }
}

function parseFrame(frame: string): ChatStreamEvent | null {
  let type = "message";
  const data: string[] = [];
  for (const line of frame.split(/\r?\n/)) {
    if (!line || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "event") type = value;
    else if (field === "data") data.push(value);
  }
  if (!data.length) return null;
  try {
    const parsed = ChatStreamEventSchema.safeParse({ type, data: JSON.parse(data.join("\n")) });
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
