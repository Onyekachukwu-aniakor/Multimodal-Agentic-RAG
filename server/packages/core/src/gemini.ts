import { GoogleGenAI, type Part } from "@google/genai";
import { EMBEDDING_DIMENSIONS } from "@mrag/shared";
import { requireEnv } from "./env.js";

export const EMBEDDING_MODEL = "gemini-embedding-2";
/** Flash-class model used for transcription. Override with GEMINI_FLASH_MODEL. */
export const FLASH_MODEL = process.env.GEMINI_FLASH_MODEL || "gemini-3.8-flash";

let client: GoogleGenAI | undefined;
export function gemini(): GoogleGenAI {
  client ??= new GoogleGenAI({ apiKey: requireEnv("GOOGLE_API_KEY") });
  return client;
}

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
export async function embedMany(items: EmbedInput[]): Promise<number[][]> {
  if (items.length === 0) return [];
  const res = await gemini().models.embedContent({
    model: EMBEDDING_MODEL,
    contents: items.map((item) => ({ role: "user", parts: [toPart(item)] })),
    config: { outputDimensionality: EMBEDDING_DIMENSIONS },
  });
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
  return (await embedMany([{ text }]))[0]!;
}

export async function embedImage(data: Buffer, mimeType: string): Promise<number[]> {
  return (await embedMany([{ data, mimeType }]))[0]!;
}
