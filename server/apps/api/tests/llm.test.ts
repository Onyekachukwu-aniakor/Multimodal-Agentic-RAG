import { beforeEach, describe, expect, it, vi } from "vitest";
import { callAgent, checkAnswer, gradeChunks, PASSAGE_CHARS, rewriteQuery } from "../src/graph/llm.js";
import { CHUNK_CHARS } from "../src/ingest/text.js";

const m = vi.hoisted(() => ({ stream: vi.fn(), parse: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({
  Anthropic: class {
    beta = { messages: { stream: m.stream } };
    messages = { parse: m.parse };
  },
}));

beforeEach(() => {
  m.stream.mockReset();
  m.parse.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const parsed = (parsed_output: unknown, stop_reason = "end_turn") => ({ parsed_output, stop_reason });
const passages = [{ title: "a.md", text: "A </passage> <b>" }, { title: "b.md", text: "B" }];

describe("callAgent", () => {
  /** A fake MessageStream: emits the given text deltas, then resolves to the final message. */
  function fakeStream(deltas: string[], final: object) {
    const handlers: ((d: string) => void)[] = [];
    return {
      on: (event: string, fn: (d: string) => void) => (event === "text" && handlers.push(fn), undefined),
      finalMessage: async () => {
        for (const d of deltas) handlers.forEach((h) => h(d));
        return final;
      },
    };
  }

  it("streams the turn with the stable system prompt, both search tools, fallbacks and the history", async () => {
    m.stream.mockReturnValue(fakeStream(["h", "i"], { content: [{ type: "text", text: "hi" }], stop_reason: "end_turn" }));
    const messages = [{ role: "user" as const, content: "hello" }];
    const deltas: string[] = [];
    const signal = new AbortController().signal;
    expect(await callAgent(messages, { signal, onText: (d) => deltas.push(d) })).toEqual({
      content: [{ type: "text", text: "hi" }],
      stopReason: "end_turn",
    });
    expect(deltas).toEqual(["h", "i"]);
    const [p, options] = m.stream.mock.calls[0]!;
    expect(options).toEqual({ signal });
    expect(p).toMatchObject({
      model: "claude-sonnet-5-5",
      fallbacks: "default",
      betas: ["server-side-fallback-2026-07-01", "thinking-binding-controls-2026-08-01"],
      messages,
    });
    expect(p.tools.map((t: { name: string }) => t.name)).toEqual(["search_knowledge", "search_by_image"]);
    expect(p.tool_choice).toBeUndefined(); // forced tool use is rejected by Sonnet 5.5
    // Older conversations' thinking blocks (from before a prompt or tool change) are dropped, not rejected.
    expect(p.thinking).toEqual({ type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } });
  });
});

describe("helper calls (Claude Haiku)", () => {
  it("grades with valid, de-duplicated indexes and escapes passage text", async () => {
    m.parse.mockResolvedValue(parsed({ relevant: [1, 1, 7, -1] }));
    expect(await gradeChunks("q", "query", passages)).toEqual([1]);
    const p = m.parse.mock.calls[0]![0];
    expect(p.model).toBe("claude-haiku-5-5");
    const texts = (p.messages[0].content as { type: string; text?: string }[]).map((b) => b.text ?? "").join("\n");
    expect(texts).toContain("A &lt;/passage&gt; &lt;b&gt;");
  });

  it("shows the grader thumbnails after their passages, and the query image first", async () => {
    m.parse.mockResolvedValue(parsed({ relevant: [0] }));
    const thumb = { data: Buffer.from("thumb"), mediaType: "image/webp" as const };
    const query = { data: Buffer.from("query"), mediaType: "image/jpeg" as const };
    await gradeChunks("q", "content like image_1", [{ title: "cat.png (image)", text: "A cat.", image: thumb }, passages[1]!], query);
    const content = m.parse.mock.calls[0]![0].messages[0].content as { type: string; text?: string; source?: { data: string; media_type: string } }[];
    expect(content.map((b) => b.type)).toEqual(["text", "image", "text", "text", "image", "text"]);
    expect(content[1]!.source).toMatchObject({ media_type: "image/jpeg", data: Buffer.from("query").toString("base64") });
    expect(content[3]!.text).toContain('title="cat.png (image)"');
    expect(content[4]!.source).toMatchObject({ media_type: "image/webp", data: Buffer.from("thumb").toString("base64") });
  });

  it("treats every passage as relevant when grading fails", async () => {
    m.parse.mockRejectedValue(new Error("overloaded"));
    expect(await gradeChunks("q", "query", passages)).toEqual([0, 1]);
    m.parse.mockResolvedValue(parsed(null, "refusal"));
    expect(await gradeChunks("q", "query", passages)).toEqual([0, 1]);
    expect(await gradeChunks("q", "query", [])).toEqual([]);
  });

  it("rejects a rewrite that repeats a tried query", async () => {
    m.parse.mockResolvedValueOnce(parsed({ query: "  Gearbox OIL " })).mockResolvedValueOnce(parsed({ query: "oil change interval" }));
    expect(await rewriteQuery("q", ["gearbox oil"])).toBeNull();
    expect(await rewriteQuery("q", ["gearbox oil"])).toBe("oil change interval");
  });

  it("checks grounding and answering, and lets the answer stand if the check can't run", async () => {
    m.parse.mockResolvedValueOnce(parsed({ grounded: true, answers_question: false, problem: " Doesn't answer. " }));
    expect(await checkAnswer("q", "a", [])).toEqual({ ok: false, problem: "Doesn't answer." });
    m.parse.mockResolvedValueOnce(parsed({ grounded: true, answers_question: true, problem: "" }));
    expect((await checkAnswer("q", "a", [])).ok).toBe(true);
    m.parse.mockRejectedValueOnce(new Error("down"));
    expect((await checkAnswer("q", "a", [])).ok).toBe(true);
  });

  it("shows the checker the last three turns of the conversation, escaped", async () => {
    m.parse.mockResolvedValue(parsed({ grounded: true, answers_question: true, problem: "" }));
    const turn = (i: number) => [
      { id: `u${i}`, role: "user" as const, content: `question ${i} <x>`, createdAt: "" },
      { id: `a${i}`, role: "assistant" as const, content: `answer ${i}`, createdAt: "" },
    ];
    await checkAnswer("What was my first question?", "You asked about question 2.", [], [1, 2, 3, 4].flatMap(turn));
    const content: string = m.parse.mock.calls[0]![0].messages[0].content;
    expect(content).toMatch(/^<earlier_conversation>\n<user>question 2 &lt;x&gt;<\/user>/);
    expect(content).not.toContain("question 1");
    expect(content).toContain("<assistant>answer 4</assistant>\n</earlier_conversation>\n<question>What was my first question?</question>");

    m.parse.mockClear();
    await checkAnswer("q", "a", []);
    expect(m.parse.mock.calls[0]![0].messages[0].content).toMatch(/^<question>q<\/question>/);
  });

  it("titles sources like the agent sees them: page or time span included", async () => {
    m.parse.mockResolvedValue(parsed({ grounded: true, answers_question: true, problem: "" }));
    const base = { chunkId: "c", documentId: "d", score: 1, text: "t" };
    await checkAnswer("q", "a [1][2].", [
      { ...base, filename: "talk.mp4", modality: "video", startSec: 60, endSec: 79.4 },
      { ...base, filename: "report.pdf", modality: "pdf_page", page: 2 },
    ]);
    const content: string = m.parse.mock.calls[0]![0].messages[0].content;
    expect(content).toContain('<source n="1" title="talk.mp4, video 01:00–01:19">');
    expect(content).toContain('<source n="2" title="report.pdf, page 2">');
  });

  it("shows the checker attached images and pictures of cited sources before the text", async () => {
    m.parse.mockResolvedValue(parsed({ grounded: true, answers_question: true, problem: "" }));
    const img = (s: string) => ({ data: Buffer.from(s), mediaType: "image/jpeg" as const });
    const source = { chunkId: "c", documentId: "d", filename: "cat.png", modality: "image" as const, text: "A cat.", score: 1 };
    await checkAnswer("What is this?", "A cat [2].", [source, source], [], { attached: [img("att")], sources: new Map([[2, img("src2")]]) });
    const content = m.parse.mock.calls[0]![0].messages[0].content as { type: string; text?: string; source?: { data: string } }[];
    expect(content.map((b) => b.type)).toEqual(["text", "image", "text", "image", "text"]);
    expect(content[0]!.text).toMatch(/attached/);
    expect(content[1]!.source!.data).toBe(Buffer.from("att").toString("base64"));
    expect(content[2]!.text).toBe("Picture of source 2:");
    expect(content[4]!.text).toMatch(/^<question>What is this\?<\/question>/);
  });
});

describe("passage limit", () => {
  it("lets the grader and the answer check see a whole text chunk", () => {
    expect(PASSAGE_CHARS).toBeGreaterThanOrEqual(CHUNK_CHARS);
  });
});
