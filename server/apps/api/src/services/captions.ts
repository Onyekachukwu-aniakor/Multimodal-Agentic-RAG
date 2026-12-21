// Named import: Vercel compiles functions with CommonJS type resolution, where the default import breaks.
import { Anthropic } from "@anthropic-ai/sdk";
import type { ContentBlockParam } from "@anthropic-ai/sdk/resources/messages/messages";

const HELPER_MODEL = "claude-haiku-5-5";
let client: Anthropic | undefined;

const PAGE_PROMPT =
  "This is one page of a document. Describe it for a search index in at most 120 words: " +
  "what kind of page it is, any visible text, and what charts, tables, diagrams or images show. " +
  "Reply with the description only.";

const IMAGE_PROMPT =
  "Describe this image for a search index in at most 120 words: what it shows (objects, people, setting, " +
  "colours), what kind of image it is (photo, screenshot, chart, diagram, scan...), and any visible text, " +
  "copied exactly. Reply with the description only.";

async function caption(content: ContentBlockParam[]): Promise<string> {
  client ??= new Anthropic();
  const res = await client.messages.create({
    model: HELPER_MODEL,
    max_tokens: 1024,
    output_config: { effort: "low" },
    messages: [{ role: "user", content }],
  });
  if (res.stop_reason === "refusal") return "";
  return res.content
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join("")
    .trim();
}

/** Text description of a PDF page that has no extractable text (scans, slides, charts). */
export async function captionPdfPage(pdf: Buffer): Promise<string> {
  return caption([
    { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf.toString("base64") } },
    { type: "text", text: PAGE_PROMPT },
  ]);
}

/** Text description of an uploaded image (its text version for search, grading and citations). */
export async function captionImage(jpeg: Buffer): Promise<string> {
  return caption([
    { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpeg.toString("base64") } },
    { type: "text", text: IMAGE_PROMPT },
  ]);
}
