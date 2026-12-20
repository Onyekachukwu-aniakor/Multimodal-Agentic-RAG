import { GoogleGenAI, type Part } from "@google/genai";
import { EMBEDDING_DIMENSIONS } from "@mrag/shared";
import { requireEnv } from "./env.js";

export const EMBEDDING_MODEL = "gemini-embedding-2";
/** Flash-class model used for transcription. Override with GEMINI_FLASH_MODEL. */
export const FLASH_MODEL = process.env.GEMINI_FLASH_MODEL || "gemini-flash-latest";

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

async function embedParts(parts: Part[]): Promise<number[]> {
  const res = await gemini().models.embedContent({
    model: EMBEDDING_MODEL,
    contents: [{ role: "user", parts }],
    config: { outputDimensionality: EMBEDDING_DIMENSIONS },
  });
  const values = res.embeddings?.[0]?.values;
  if (!values) throw new Error("Gemini returned no embedding");
  if (values.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(`Expected ${EMBEDDING_DIMENSIONS} dims, got ${values.length}`);
  }
  return normalize(values);
}

export function embedText(text: string): Promise<number[]> {
  return embedParts([{ text }]);
}

export function embedImage(data: Buffer, mimeType: string): Promise<number[]> {
  return embedParts([{ inlineData: { mimeType, data: data.toString("base64") } }]);
}
