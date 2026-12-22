// Named import: Vercel compiles functions with CommonJS type resolution, where the default import breaks.
import { Anthropic } from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { BetaContentBlock, BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { ContentBlockParam } from "@anthropic-ai/sdk/resources/messages/messages";
import { wrapAnthropic } from "langsmith/wrappers/anthropic";
import { z } from "zod";
import type { Source, TranscriptMessage } from "@mrag/shared";
import { ragSettings } from "../config.js";
import { sourceTitle } from "../services/chatService.js";
import { langsmith } from "../services/tracing.js";
import { recordClaudeUsage } from "../services/usage.js";
import { AGENT_SYSTEM, CHECKER_SYSTEM, GRADER_SYSTEM, IMAGE_SEARCH_TOOL, REWRITER_SYSTEM, SEARCH_TOOL } from "./prompts.js";

export const AGENT_MODEL = "claude-sonnet-5-5";
export const HELPER_MODEL = "claude-haiku-5-5";

let client: Anthropic | undefined;
/** The Anthropic client; wrapped for LangSmith when tracing is on, so each call shows up inside the graph's trace. */
const anthropic = (): Anthropic => {
  if (client) return client;
  const tracer = langsmith();
  client = tracer ? wrapAnthropic(new Anthropic(), { client: tracer }) : new Anthropic();
  return client;
};

export type AgentMessage = BetaMessageParam;
export type AgentTurn = { content: BetaContentBlock[]; stopReason: string | null };

export type AgentCallOptions = { signal?: AbortSignal; onText?: (delta: string) => void };

/** An image shown to a helper model. */
export type PromptImage = { data: Buffer; mediaType: "image/jpeg" | "image/png" | "image/webp" };

const imageBlock = (img: PromptImage): ContentBlockParam => ({
  type: "image",
  source: { type: "base64", media_type: img.mediaType, data: img.data.toString("base64") },
});

/**
 * One agent turn, streamed so text can be forwarded as it's written. The history is append-only
 * (thinking blocks are tied to it), and the system prompt and tools never change, so the prompt
 * cache and preserved thinking stay valid.
 */
export async function callAgent(messages: AgentMessage[], opts: AgentCallOptions = {}): Promise<AgentTurn> {
  const stream = anthropic().beta.messages.stream(
    {
      model: AGENT_MODEL,
      max_tokens: 8000,
      // On a policy decline, the API re-runs the request on the model's default fallback.
      // Thinking blocks are bound to the conversation that produced them. The history is append-only, but
      // conversations started before a change to the system prompt or tools (e.g. Phase 7's search_by_image)
      // would fail that check: drop_block drops just those outdated blocks instead of failing the request.
      betas: ["server-side-fallback-2026-07-01", "thinking-binding-controls-2026-08-01"],
      fallbacks: "default",
      thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
      output_config: { effort: ragSettings().agentEffort },
      cache_control: { type: "ephemeral" },
      system: AGENT_SYSTEM,
      tools: [SEARCH_TOOL, IMAGE_SEARCH_TOOL],
      messages,
    },
    { signal: opts.signal },
  );
  if (opts.onText) stream.on("text", opts.onText);
  const res = await stream.finalMessage();
  recordClaudeUsage(res.usage);
  return { content: res.content, stopReason: res.stop_reason };
}

/** Escapes text placed inside the XML-like tags of helper prompts. */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/**
 * How much of each passage the grader and the answer check see. It must cover a whole text chunk
 * (CHUNK_CHARS, 3,600): with 2,500 the end of a chunk was invisible, so a fact there was graded irrelevant
 * (found by the Phase 9 evals). Long PDF page texts beyond this are also stored as text chunks.
 */
export const PASSAGE_CHARS = 6000;

async function helper<T extends z.ZodType>(system: string, user: string | ContentBlockParam[], schema: T): Promise<z.infer<T> | null> {
  try {
    const res = await anthropic().messages.parse({
      model: HELPER_MODEL,
      max_tokens: 4000,
      output_config: { effort: ragSettings().helperEffort, format: zodOutputFormat(schema) },
      system,
      messages: [{ role: "user", content: user }],
    });
    recordClaudeUsage(res.usage);
    if (res.stop_reason === "refusal") return null;
    return (res.parsed_output as z.infer<T> | null) ?? null;
  } catch (err) {
    console.error("Helper model call failed", err);
    return null;
  }
}

const GradeSchema = z.object({ relevant: z.array(z.number().int()) });

export type GradePassage = { title: string; text: string; image?: PromptImage };

/**
 * Indexes of the passages relevant to the search (Claude Haiku). Image and page passages can bring
 * a thumbnail; an image search brings the query image. If grading fails, every passage counts as
 * relevant: the answer check still guards the final answer.
 */
export async function gradeChunks(question: string, query: string, passages: GradePassage[], queryImage?: PromptImage): Promise<number[]> {
  if (passages.length === 0) return [];
  const content: ContentBlockParam[] = [];
  if (queryImage) content.push({ type: "text", text: "The search started from this image:" }, imageBlock(queryImage));
  content.push({ type: "text", text: `<question>${esc(question)}</question>\n<search_query>${esc(query)}</search_query>` });
  passages.forEach((p, i) => {
    content.push({ type: "text", text: `<passage index="${i}" title="${esc(p.title)}">\n${esc(p.text.slice(0, PASSAGE_CHARS))}\n</passage>` });
    if (p.image) content.push(imageBlock(p.image));
  });
  const out = await helper(GRADER_SYSTEM, content, GradeSchema);
  if (!out) return passages.map((_, i) => i);
  return [...new Set(out.relevant)].filter((i) => i >= 0 && i < passages.length).sort((a, b) => a - b);
}

const RewriteSchema = z.object({ query: z.string() });

/** A new query after a search found nothing relevant, or null when no useful rewrite came back. */
export async function rewriteQuery(question: string, tried: string[]): Promise<string | null> {
  const out = await helper(
    REWRITER_SYSTEM,
    `<question>${esc(question)}</question>\n<tried_queries>\n${tried.map((q) => `- ${esc(q)}`).join("\n")}\n</tried_queries>`,
    RewriteSchema,
  );
  const query = out?.query.trim();
  if (!query || tried.some((q) => q.toLowerCase() === query.toLowerCase())) return null;
  return query.slice(0, 500);
}

const CheckSchema = z.object({ grounded: z.boolean(), answers_question: z.boolean(), problem: z.string() });
export type CheckVerdict = { ok: boolean; problem: string };

/** Earlier turns shown to the checker, so answers about the conversation and follow-up questions can be judged. */
const CHECK_HISTORY_MESSAGES = 6;
const CHECK_HISTORY_CHARS = 1000;

/**
 * Is the answer grounded in its cited sources (or the earlier conversation), and does it answer the question?
 * If the check can't run, the answer stands.
 */
export async function checkAnswer(
  question: string,
  answer: string,
  sources: Source[],
  earlier: TranscriptMessage[] = [],
  images: { attached?: PromptImage[]; sources?: Map<number, PromptImage> } = {},
): Promise<CheckVerdict> {
  const body = sources.length
    ? sources.map((s, i) => `<source n="${i + 1}" title="${esc(sourceTitle(s))}">\n${esc(s.text.slice(0, PASSAGE_CHARS))}\n</source>`).join("\n")
    : "(The answer cites no sources.)";
  const recent = earlier.slice(-CHECK_HISTORY_MESSAGES);
  const conversation = recent.length
    ? `<earlier_conversation>\n${recent
        .map((m) => `<${m.role}>${esc(m.content.slice(0, CHECK_HISTORY_CHARS))}</${m.role}>`)
        .join("\n")}\n</earlier_conversation>\n`
    : "";
  const text = `${conversation}<question>${esc(question)}</question>\n<answer>\n${esc(answer)}\n</answer>\n<sources>\n${body}\n</sources>`;
  const pictures: ContentBlockParam[] = [];
  if (images.attached?.length) {
    pictures.push({ type: "text", text: "Images the user attached to the question:" }, ...images.attached.map(imageBlock));
  }
  for (const [n, img] of [...(images.sources ?? [])].sort(([a], [b]) => a - b)) {
    pictures.push({ type: "text", text: `Picture of source ${n}:` }, imageBlock(img));
  }
  const out = await helper(CHECKER_SYSTEM, pictures.length ? [...pictures, { type: "text", text }] : text, CheckSchema);
  if (!out) return { ok: true, problem: "" };
  return { ok: out.grounded && out.answers_question, problem: out.problem.trim() };
}
