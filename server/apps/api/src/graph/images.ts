import type { BetaContentBlockParam, BetaImageBlockParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { readBlob } from "../services/blobStore.js";
import type { AgentMessage } from "./llm.js";

/**
 * Images in the agent's history are stored as references, not bytes: the checkpoint stays small
 * (MongoDB's 16 MB document limit) and the bytes are loaded right before each Claude call.
 * A reference is an image block whose base64 `data` is `blob:<pathname>`. The blobs it points at
 * live under the thread's own prefix and never change, so every call sends identical bytes
 * (the history stays append-only for thinking blocks and the prompt cache).
 */
const REF = "blob:";

export function imageRef(pathname: string): BetaImageBlockParam {
  return { type: "image", source: { type: "base64", media_type: "image/jpeg", data: `${REF}${pathname}` } };
}

const isRef = (b: { type: string; source?: unknown }): b is BetaImageBlockParam & { source: { type: "base64"; data: string } } =>
  b.type === "image" &&
  typeof b.source === "object" &&
  b.source !== null &&
  (b.source as { type?: string }).type === "base64" &&
  String((b.source as { data?: unknown }).data).startsWith(REF);

/** Image references in a list of blocks, including inside tool results. */
function refsIn(blocks: unknown): string[] {
  if (!Array.isArray(blocks)) return [];
  return (blocks as Array<{ type: string; source?: unknown; content?: unknown }>).flatMap((b) => {
    if (isRef(b)) return [b.source.data.slice(REF.length)];
    if (b.type === "tool_result") return refsIn(b.content);
    return [];
  });
}

/** How many images the history holds (attachments and result images). */
export function countImages(messages: AgentMessage[], extra: unknown[] = []): number {
  return messages.reduce((n, m) => n + refsIn(m.content).length, 0) + refsIn(extra).length;
}

// Small per-instance cache: a run calls Claude several times with the same history.
const CACHE_LIMIT = 64;
const cache = new Map<string, string>();

async function load(pathname: string): Promise<string> {
  const hit = cache.get(pathname);
  if (hit) {
    cache.delete(pathname);
    cache.set(pathname, hit); // most recently used last
    return hit;
  }
  const data = (await readBlob(pathname)).toString("base64");
  cache.set(pathname, data);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return data;
}

/** A copy of the history with every image reference replaced by its bytes. The stored history is unchanged. */
export async function hydrateImages(messages: AgentMessage[]): Promise<AgentMessage[]> {
  const pathnames = [...new Set(messages.flatMap((m) => refsIn(m.content)))];
  if (!pathnames.length) return messages;
  const loaded = new Map(await Promise.all(pathnames.map(async (p) => [p, await load(p)] as const)));

  const fill = <T extends { type: string }>(blocks: T[]): T[] =>
    blocks.map((b) => {
      if (isRef(b)) return { ...b, source: { ...b.source, data: loaded.get(b.source.data.slice(REF.length))! } };
      const content = (b as { content?: unknown }).content;
      if (b.type === "tool_result" && Array.isArray(content)) return { ...b, content: fill(content as { type: string }[]) };
      return b;
    });

  // Images only ever sit in user turns (attachments and tool results).
  return messages.map((m) => (m.role === "user" && Array.isArray(m.content) ? { ...m, content: fill(m.content as BetaContentBlockParam[]) } : m));
}
