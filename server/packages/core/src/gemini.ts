import { GoogleGenAI, type Part } from "@google/genai";
import { EMBEDDING_DIMENSIONS } from "@mrag/shared";
import { requireEnv } from "./env.js";

export const EMBEDDING_MODEL = "gemini-embedding-2";
/** Flash-class model used for transcription. Override with GEMINI_FLASH_MODEL. */
export const FLASH_MODEL = process.env.GEMINI_FLASH_MODEL || "gemini-3.8-flash";
/**
 * Used when FLASH_MODEL stays overloaded (503), times out, or has used up its daily quota. A different tier
 * (Flash-Lite) on purpose: on the free tier, gemini-3.7-flash shared 3.8's quota and capacity (seen 2026-12-22).
 * Override with GEMINI_FLASH_FALLBACK_MODEL; "none" turns it off.
 */
export const FLASH_FALLBACK_MODEL = process.env.GEMINI_FLASH_FALLBACK_MODEL || "gemini-3.1-flash-lite";

let client: GoogleGenAI | undefined;
export function gemini(): GoogleGenAI {
  client ??= new GoogleGenAI({ apiKey: requireEnv("GOOGLE_API_KEY") });
  return client;
}

const messageOf = (err: unknown) => String((err as Error | null)?.message ?? err);

/**
 * A used-up quota that won't come back for hours (e.g. the free tier's requests per day): retrying is pointless,
 * though another model has its own quota.
 */
export function isQuotaExhausted(err: unknown): boolean {
  const msg = messageOf(err);
  return /\b429\b|RESOURCE_EXHAUSTED|quota/i.test(msg) && /per ?day|PerDay|retry in \d+h/i.test(msg);
}

/** Gemini answers 429 / 503 ("high demand") in bursts, and under load can hang (we time out): worth retrying. */
export function isTransientGeminiError(err: unknown): boolean {
  if (isQuotaExhausted(err)) return false;
  const e = err as { status?: number; name?: string } | null;
  if (e?.status === 429 || e?.status === 500 || e?.status === 503) return true;
  if (e?.name === "TimeoutError" || e?.name === "AbortError") return true;
  return /\b(429|503)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|timed out|aborted/i.test(messageOf(err));
}

export type RetryOptions = {
  /** Waits between attempts; its length is the number of retries. */
  delaysMs?: number[];
  /** Each attempt is aborted after this long (a hung request would otherwise hold the step until the platform kills it). */
  timeoutMs?: number;
};

/**
 * Runs a Gemini call with a per-attempt timeout, retrying transient errors with a short backoff (the Inngest
 * step's own retries come after that, minutes apart). `fn` must pass the signal to the SDK (`config.abortSignal`).
 */
export async function withGeminiRetry<T>(fn: (signal: AbortSignal) => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const { delaysMs = [2_000, 6_000], timeoutMs = 90_000 } = opts;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(AbortSignal.timeout(timeoutMs));
    } catch (err) {
      const delay = delaysMs[attempt];
      if (delay === undefined || !isTransientGeminiError(err)) throw err;
      await new Promise((r) => setTimeout(r, delay * (0.75 + Math.random() * 0.5)));
    }
  }
}

/**
 * Time budgets. A step runs in one Vercel function call (300 s by default), so the worst case of every call
 * inside it must fit: embedding 2 × 100 s + 2 s; transcription 2 × 70 s + 3 s on the main model, then 1 × 70 s
 * on the fallback (≈ 215 s).
 */
const EMBED_RETRY: RetryOptions = { delaysMs: [2_000], timeoutMs: 100_000 };
/**
 * A question's embedding: one small request, and the whole answer waits on it. A per-minute 429 under load
 * outlasted a single 2 s retry in the Phase 9 evals, so it gets two retries with shorter timeouts.
 */
const QUERY_EMBED_RETRY: RetryOptions = { delaysMs: [1_500, 5_000], timeoutMs: 30_000 };
const TRANSCRIBE_RETRY: RetryOptions = { delaysMs: [3_000], timeoutMs: 70_000 };
const FALLBACK_RETRY: RetryOptions = { delaysMs: [], timeoutMs: 70_000 };

/** L2-normalise: truncated (Matryoshka) vectors are not unit length. */
export function normalize(v: number[]): number[] {
  const norm = Math.hypot(...v);
  return norm === 0 ? v : v.map((x) => x / norm);
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += (a[i] ?? 0) * (b[i] ?? 0);
  return dot / (Math.hypot(...a) * Math.hypot(...b));
}

/** One item to embed: text, or inline bytes (image, PDF page, ...). */
export type EmbedInput = { text: string } | { data: Buffer; mimeType: string };

function toPart(item: EmbedInput): Part {
  return "text" in item ? { text: item.text } : { inlineData: { mimeType: item.mimeType, data: item.data.toString("base64") } };
}

/**
 * Embeds several items in one request, one vector per item.
 * Each item must be its own Content object: an array of plain strings is
 * combined into a single embedding by gemini-embedding-2.
 */
export async function embedMany(items: EmbedInput[], retry: RetryOptions = EMBED_RETRY): Promise<number[][]> {
  if (items.length === 0) return [];
  const res = await withGeminiRetry(
    (abortSignal) =>
      gemini().models.embedContent({
        model: EMBEDDING_MODEL,
        contents: items.map((item) => ({ role: "user", parts: [toPart(item)] })),
        config: { outputDimensionality: EMBEDDING_DIMENSIONS, abortSignal },
      }),
    retry,
  );
  const vectors = res.embeddings?.map((e) => e.values ?? []) ?? [];
  if (vectors.length !== items.length) {
    throw new Error(`Gemini returned ${vectors.length} embeddings for ${items.length} inputs`);
  }
  for (const v of vectors) {
    if (v.length !== EMBEDDING_DIMENSIONS) throw new Error(`Expected ${EMBEDDING_DIMENSIONS} dims, got ${v.length}`);
  }
  return vectors.map(normalize);
}

export async function embedText(text: string): Promise<number[]> {
  return (await embedMany([{ text }], QUERY_EMBED_RETRY))[0]!;
}

export async function embedImage(data: Buffer, mimeType: string): Promise<number[]> {
  return (await embedMany([{ data, mimeType }], QUERY_EMBED_RETRY))[0]!;
}

/** What Gemini hears (and, for video, sees) in one audio or video segment. */
export type SegmentTranscript = { transcript: string; visual: string };

const TRANSCRIBE_AUDIO =
  "Transcribe the speech in this audio clip exactly, in its original language. Mark a change of speaker with a new line " +
  "starting 'Speaker 1:', 'Speaker 2:' and so on, only when there is more than one speaker. If there is no speech, leave " +
  "transcript empty. In visual, write one short sentence describing non-speech sound (music, noise) if there is any, else leave it empty.";
const TRANSCRIBE_VIDEO =
  "Transcribe the speech in this video clip exactly, in its original language. Mark a change of speaker with a new line " +
  "starting 'Speaker 1:', 'Speaker 2:' and so on, only when there is more than one speaker. If there is no speech, leave " +
  "transcript empty. In visual, describe what the clip shows for a search index in at most 80 words: setting, people, " +
  "objects, actions, and any on-screen text copied exactly.";

const TRANSCRIPT_SCHEMA = {
  type: "object",
  properties: { transcript: { type: "string" }, visual: { type: "string" } },
  required: ["transcript", "visual"],
  additionalProperties: false,
};

/** Transcribes one segment clip (MP3 or small MP4, sent inline) with the Flash model. */
export async function transcribeSegment(data: Buffer, mimeType: string, kind: "audio" | "video"): Promise<SegmentTranscript> {
  const call = (model: string) => (abortSignal: AbortSignal) =>
    gemini().models.generateContent({
      model,
      contents: [
        {
          role: "user",
          parts: [{ inlineData: { mimeType, data: data.toString("base64") } }, { text: kind === "audio" ? TRANSCRIBE_AUDIO : TRANSCRIBE_VIDEO }],
        },
      ],
      config: { responseMimeType: "application/json", responseJsonSchema: TRANSCRIPT_SCHEMA, temperature: 0, abortSignal },
    });
  let res;
  try {
    res = await withGeminiRetry(call(FLASH_MODEL), TRANSCRIBE_RETRY);
  } catch (err) {
    const tryFallback = isTransientGeminiError(err) || isQuotaExhausted(err);
    if (!tryFallback || FLASH_FALLBACK_MODEL === "none" || FLASH_FALLBACK_MODEL === FLASH_MODEL) throw err;
    res = await withGeminiRetry(call(FLASH_FALLBACK_MODEL), FALLBACK_RETRY);
  }
  const raw = res.text ?? "";
  try {
    const parsed = JSON.parse(raw) as Partial<SegmentTranscript>;
    return { transcript: String(parsed.transcript ?? "").trim(), visual: String(parsed.visual ?? "").trim() };
  } catch {
    // Not JSON (shouldn't happen with a schema): keep the text as the transcript rather than lose it.
    return { transcript: raw.trim(), visual: "" };
  }
}
