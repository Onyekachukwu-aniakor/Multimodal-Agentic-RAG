import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import mammoth from "mammoth";

/** ~900 tokens per chunk (≈4 characters per token) with ~15% overlap. */
export const CHUNK_CHARS = 3_600;
export const CHUNK_OVERLAP = 540;

const splitter = new RecursiveCharacterTextSplitter({ chunkSize: CHUNK_CHARS, chunkOverlap: CHUNK_OVERLAP });

export function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function splitText(text: string): Promise<string[]> {
  const clean = normalizeText(text);
  if (!clean) return [];
  return (await splitter.splitText(clean)).map((c) => c.trim()).filter(Boolean);
}

/** Plain text, Markdown or DOCX → text. */
export async function extractText(data: Buffer, mimeType: string): Promise<string> {
  if (mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    return (await mammoth.extractRawText({ buffer: data })).value;
  }
  return new TextDecoder("utf-8").decode(data);
}
