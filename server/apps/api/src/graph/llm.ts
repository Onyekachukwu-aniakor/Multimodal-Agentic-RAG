// Named import: Vercel compiles functions with CommonJS type resolution, where the default import breaks.
import { Anthropic } from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { BetaContentBlock, BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { z } from "zod";
import type { Source, TranscriptMessage } from "@mrag/shared";
import { AGENT_SYSTEM, CHECKER_SYSTEM, GRADER_SYSTEM, REWRITER_SYSTEM, SEARCH_TOOL } from "./prompts.js";

export const AGENT_MODEL = "claude-sonnet-5-5";
export const HELPER_MODEL = "claude-haiku-5-5";

let client: Anthropic | undefined;
const anthropic = () => (client ??= new Anthropic());

export type AgentMessage = BetaMessageParam;
export type AgentTurn = { content: BetaContentBlock[]; stopReason: string | null };

export type AgentCallOptions = { signal?: AbortSignal; onText?: (delta: string) => void };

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
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      cache_control: { type: "ephemeral" },
      system: AGENT_SYSTEM,
      tools: [SEARCH_TOOL],
      messages,
    },
    { signal: opts.signal },
  );
  if (opts.onText) stream.on("text", opts.onText);
  const res = await stream.finalMessage();
  return { content: res.content, stopReason: res.stop_reason };
}

/** Escapes text placed inside the XML-like tags of helper prompts. */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const PASSAGE_CHARS = 2500;

async function helper<T extends z.ZodType>(system: string, user: string, schema: T): Promise<z.infer<T> | null> {
  try {
    const res = await anthropic().messages.parse({
      model: HELPER_MODEL,
      max_tokens: 4000,
      output_config: { effort: "low", format: zodOutputFormat(schema) },
      system,
      messages: [{ role: "user", content: user }],
    });
    if (res.stop_reason === "refusal") return null;
    return (res.parsed_output as z.infer<T> | null) ?? null;
  } catch (err) {
    console.error("Helper model call failed", err);
    return null;
  }
}

const GradeSchema = z.object({ relevant: z.array(z.number().int()) });

/**
 * Indexes of the passages relevant to the search (Claude Haiku). If grading fails, every passage
 * counts as relevant: the answer check still guards the final answer.
 */
export async function gradeChunks(question: string, query: string, passages: { title: string; text: string }[]): Promise<number[]> {
  if (passages.length === 0) return [];
  const body = passages
    .map((p, i) => `<passage index="${i}" title="${esc(p.title)}">\n${esc(p.text.slice(0, PASSAGE_CHARS))}\n</passage>`)
    .join("\n");
  const out = await helper(
    GRADER_SYSTEM,
    `<question>${esc(question)}</question>\n<search_query>${esc(query)}</search_query>\n\n${body}`,
    GradeSchema,
  );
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
): Promise<CheckVerdict> {
  const body = sources.length
    ? sources.map((s, i) => `<source n="${i + 1}" title="${esc(s.filename)}">\n${esc(s.text.slice(0, PASSAGE_CHARS))}\n</source>`).join("\n")
    : "(The answer cites no sources.)";
  const recent = earlier.slice(-CHECK_HISTORY_MESSAGES);
  const conversation = recent.length
    ? `<earlier_conversation>\n${recent
        .map((m) => `<${m.role}>${esc(m.content.slice(0, CHECK_HISTORY_CHARS))}</${m.role}>`)
        .join("\n")}\n</earlier_conversation>\n`
    : "";
  const out = await helper(
    CHECKER_SYSTEM,
    `${conversation}<question>${esc(question)}</question>\n<answer>\n${esc(answer)}\n</answer>\n<sources>\n${body}\n</sources>`,
    CheckSchema,
  );
  if (!out) return { ok: true, problem: "" };
  return { ok: out.grounded && out.answers_question, problem: out.problem.trim() };
}
