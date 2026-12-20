// Named import: Vercel compiles functions with CommonJS type resolution, where the default import breaks.
import { Anthropic } from "@anthropic-ai/sdk";

const HELPER_MODEL = "claude-haiku-5-5";
let client: Anthropic | undefined;

const PROMPT =
  "This is one page of a document. Describe it for a search index in at most 120 words: " +
  "what kind of page it is, any visible text, and what charts, tables, diagrams or images show. " +
  "Reply with the description only.";

/** Text description of a PDF page that has no extractable text (scans, slides, charts). */
export async function captionPdfPage(pdf: Buffer): Promise<string> {
  client ??= new Anthropic();
  const res = await client.messages.create({
    model: HELPER_MODEL,
    max_tokens: 1024,
    output_config: { effort: "low" },
    messages: [
      {
        role: "user",
        content: [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf.toString("base64") } },
          { type: "text", text: PROMPT },
        ],
      },
    ],
  });
  if (res.stop_reason === "refusal") return "";
  return res.content
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join("")
    .trim();
}
