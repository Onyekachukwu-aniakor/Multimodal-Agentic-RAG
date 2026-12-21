import mongoose, { Types } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentModel } from "@mrag/core";
import { getTranscript, runAgent } from "../src/graph/builder.js";
import { pruneCheckpoints } from "../src/graph/checkpointer.js";
import { continueHistory, echoable, effectiveScope } from "../src/graph/nodes.js";
import { GAVE_UP_ANSWER, SEARCH_LIMIT_NOTE, UNRELIABLE_ANSWER } from "../src/graph/prompts.js";
import { MAX_SEARCHES } from "../src/graph/state.js";
import { startTestDb } from "./helpers/db.js";

// No network: the model calls, Gemini and $vectorSearch (needs Atlas) are mocked.
const m = vi.hoisted(() => ({
  callAgent: vi.fn(),
  gradeChunks: vi.fn(),
  rewriteQuery: vi.fn(),
  checkAnswer: vi.fn(),
  vectorSearch: vi.fn(),
}));
vi.mock("../src/graph/llm.js", () => ({
  callAgent: m.callAgent,
  gradeChunks: m.gradeChunks,
  rewriteQuery: m.rewriteQuery,
  checkAnswer: m.checkAnswer,
}));
vi.mock("../src/services/retrieval.js", () => ({ vectorSearch: m.vectorSearch }));
vi.mock("@mrag/core", async (importOriginal) => ({ ...(await importOriginal<object>()), embedText: vi.fn(async () => [0.1]) }));

let stop: () => Promise<void>;
const userId = new Types.ObjectId().toString();
const tid = () => new Types.ObjectId().toString();
let docId: Types.ObjectId;

beforeAll(async () => {
  stop = await startTestDb("graph-test");
}, 120_000);
afterAll(async () => stop?.());
beforeEach(async () => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.gradeChunks.mockImplementation(async (_q: string, _query: string, passages: unknown[]) => passages.map((_, i) => i));
  m.checkAnswer.mockResolvedValue({ ok: true, problem: "" });
  m.vectorSearch.mockResolvedValue([]);
  await DocumentModel.deleteMany({});
  docId = (
    await DocumentModel.create({
      userId,
      filename: "turbine.pdf",
      mimeType: "application/pdf",
      kind: "pdf",
      blobUrl: "https://blob.test/x",
      blobPathname: `users/${userId}/uploads/${new Types.ObjectId()}/turbine.pdf`,
      sizeBytes: 10,
      status: "ready",
    })
  )._id;
});

const chunk = (text: string, page: number) => ({
  _id: new Types.ObjectId(),
  documentId: docId,
  modality: "pdf_page",
  text,
  page,
  score: 0.8,
});
const search = (id: string, input: object) => ({
  content: [{ type: "tool_use", id, name: "search_knowledge", input }],
  stopReason: "tool_use",
});
type Cite = { type: "search_result_location"; search_result_index: number };
const answer = (...parts: [string, number[]?][]) => ({
  content: [
    { type: "thinking", thinking: "" },
    ...parts.map(([text, idx]) => ({
      type: "text",
      text,
      citations: idx?.map((i): Cite => ({ type: "search_result_location", search_result_index: i })) ?? null,
    })),
  ],
  stopReason: "end_turn",
});
const lastMessages = () => m.callAgent.mock.calls.at(-1)![0] as { role: string; content: unknown }[];

describe("agent graph", () => {
  it("searches, grades, answers with citations and passes the check", async () => {
    const power = chunk("The Zephyr-9 produces 4.2 MW.", 1);
    m.vectorSearch.mockResolvedValueOnce([power, chunk("Unrelated page.", 3)]);
    m.gradeChunks.mockResolvedValueOnce([0]);
    m.callAgent.mockResolvedValueOnce(search("t1", { query: "Zephyr-9 power" })).mockResolvedValueOnce(answer(["It produces 4.2 MW.", [0]]));

    const out = await runAgent({ threadId: tid(), userId, question: "How much power?" });
    expect(out.answer).toBe("It produces 4.2 MW.[1]");
    expect(out.sources.map((s) => [s.filename, s.page])).toEqual([["turbine.pdf", 1]]);
    expect(out.steps).toEqual(["search", "grade", "answer", "check"]);

    // The search is the user's; only the graded-relevant chunk went back as a citable result.
    expect(m.vectorSearch).toHaveBeenCalledWith(expect.objectContaining({ userId, limit: 8 }));
    const msgs = lastMessages();
    expect(msgs.map((x) => x.role)).toEqual(["user", "assistant", "user"]);
    const [result] = msgs[2]!.content as { type: string; tool_use_id: string; content: { type: string; title: string }[] }[];
    expect(result).toMatchObject({ type: "tool_result", tool_use_id: "t1" });
    expect(result!.content.map((b) => [b.type, b.title])).toEqual([["search_result", "turbine.pdf, page 1"]]);
    expect(m.checkAnswer).toHaveBeenCalledWith("How much power?", "It produces 4.2 MW.[1]", out.sources, [], {
      attached: [],
      sources: new Map(),
    });
  });

  it("rewrites the query when nothing relevant is found, and drops the modality filter", async () => {
    m.vectorSearch.mockResolvedValueOnce([chunk("Noise.", 1)]).mockResolvedValueOnce([chunk("Gearbox oil: every 18 months.", 2)]);
    m.gradeChunks.mockResolvedValueOnce([]).mockResolvedValueOnce([0]);
    m.rewriteQuery.mockResolvedValueOnce("gearbox oil change interval");
    m.callAgent
      .mockResolvedValueOnce(search("t1", { query: "oil", modalities: ["pdf_page"] }))
      .mockResolvedValueOnce(answer(["Every 18 months.", [0]]));

    const out = await runAgent({ threadId: tid(), userId, question: "How often is the oil changed?" });
    expect(out.answer).toBe("Every 18 months.[1]");
    expect(out.steps).toEqual(["search", "grade", "rewrite", "search", "grade", "answer", "check"]);
    expect(m.rewriteQuery).toHaveBeenCalledWith("How often is the oil changed?", ["oil"]);
    expect(m.vectorSearch.mock.calls[0]![0].modalities).toEqual(["pdf_page"]);
    expect(m.vectorSearch.mock.calls[1]![0]).toMatchObject({ modalities: undefined });
  });

  it("stops rewriting after the limit and tells the agent nothing was found", async () => {
    m.rewriteQuery.mockResolvedValueOnce("q2").mockResolvedValueOnce("q3");
    m.callAgent.mockResolvedValueOnce(search("t1", { query: "q1" })).mockResolvedValueOnce(answer(["I couldn't find that in your documents."]));

    const out = await runAgent({ threadId: tid(), userId, question: "Who won the 1998 World Cup?" });
    expect(out).toMatchObject({ answer: "I couldn't find that in your documents.", sources: [] });
    expect(m.vectorSearch).toHaveBeenCalledTimes(3);
    const [result] = lastMessages()[2]!.content as { content: string }[];
    expect(result!.content).toContain('"q1", "q2", "q3"');
  });

  it("regenerates once after a failed check, then gives up with a safe answer", async () => {
    m.vectorSearch.mockResolvedValueOnce([chunk("4.2 MW.", 1)]);
    m.checkAnswer.mockResolvedValue({ ok: false, problem: "Claims 9 MW, sources say 4.2 MW." });
    m.callAgent
      .mockResolvedValueOnce(search("t1", { query: "power" }))
      .mockResolvedValueOnce(answer(["It makes 9 MW.", [0]]))
      .mockResolvedValueOnce(answer(["Still 9 MW.", [0]]));

    const out = await runAgent({ threadId: tid(), userId, question: "Power?" });
    expect(out).toMatchObject({ answer: UNRELIABLE_ANSWER, sources: [] });
    expect(out.steps).toEqual(["search", "grade", "answer", "check", "retry", "answer", "check"]);
    // The retry drops the failed answer and appends feedback as a system message after the tool results.
    const msgs = lastMessages();
    expect(msgs.map((x) => x.role)).toEqual(["user", "assistant", "user", "system"]);
    expect(msgs[3]!.content).toContain("Claims 9 MW");
  });

  it("keeps the retried answer when it passes", async () => {
    m.checkAnswer.mockResolvedValueOnce({ ok: false, problem: "Off topic." });
    m.callAgent.mockResolvedValueOnce(answer(["The sky is blue."])).mockResolvedValueOnce(answer(["Hi! Ask me about your documents."]));
    const out = await runAgent({ threadId: tid(), userId, question: "hello" });
    expect(out.answer).toBe("Hi! Ask me about your documents.");
    expect(m.vectorSearch).not.toHaveBeenCalled();
  });

  it("numbers citations across searches and doesn't resend chunks the agent already has", async () => {
    const a = chunk("Fact A.", 1);
    const b = chunk("Fact B.", 2);
    m.vectorSearch.mockResolvedValueOnce([a]).mockResolvedValueOnce([a, b]);
    m.callAgent
      .mockResolvedValueOnce(search("t1", { query: "a" }))
      .mockResolvedValueOnce(search("t2", { query: "b" }))
      .mockResolvedValueOnce(answer(["B", [1]], [" and A.", [0]]));

    const out = await runAgent({ threadId: tid(), userId, question: "A and B?" });
    expect(out.answer).toBe("B[1] and A.[2]");
    expect(out.sources.map((s) => s.text)).toEqual(["Fact B.", "Fact A."]);
    const second = (lastMessages()[4]!.content as { content: { type: string }[] }[])[0]!.content;
    expect(second).toHaveLength(1); // only Fact B; Fact A was already sent
  });

  it("enforces the search limit and the agent turn limit", async () => {
    m.vectorSearch.mockResolvedValue([]);
    m.rewriteQuery.mockResolvedValue(null);
    m.callAgent.mockImplementation(async (msgs: unknown[]) => search(`t${msgs.length}`, { query: `q${msgs.length}` }));

    const out = await runAgent({ threadId: tid(), userId, question: "loop" });
    expect(out.answer).toBe(GAVE_UP_ANSWER);
    expect(m.vectorSearch).toHaveBeenCalledTimes(MAX_SEARCHES);
    const [result] = lastMessages().at(-1)!.content as { content: string }[];
    expect(result!.content).toBe(SEARCH_LIMIT_NOTE);
  });

  it("answers bad tool input with an error result instead of failing", async () => {
    m.callAgent.mockResolvedValueOnce(search("t1", { query: "  " })).mockResolvedValueOnce(answer(["Sorry."]));
    await runAgent({ threadId: tid(), userId, question: "?" });
    const [result] = lastMessages()[2]!.content as { is_error: boolean }[];
    expect(result!.is_error).toBe(true);
    expect(m.vectorSearch).not.toHaveBeenCalled();
  });

  it("never searches outside the request's documents", async () => {
    const inScope = new Types.ObjectId().toString();
    const other = new Types.ObjectId().toString();
    m.callAgent.mockResolvedValueOnce(search("t1", { query: "x", documentIds: [other] })).mockResolvedValueOnce(answer(["Not found."]));
    m.rewriteQuery.mockResolvedValue(null);
    await runAgent({ threadId: tid(), userId, question: "x", documentIds: [inScope] });
    expect(m.vectorSearch).not.toHaveBeenCalled(); // empty intersection: nothing to search

    expect(effectiveScope([inScope], undefined)).toEqual([inScope]);
    expect(effectiveScope([inScope, other], [other])).toEqual([other]);
    expect(effectiveScope(null, [other])).toEqual([other]);
    expect(effectiveScope(null, undefined)).toBeUndefined();
  });
});

describe("agent graph budgets", () => {
  it("doesn't rewrite when the search matched chunks the agent already has", async () => {
    const power = chunk("4.2 MW.", 1);
    const oil = chunk("Oil every 18 months.", 2);
    const garden = chunk("Basil next to tomatoes.", 1);
    m.vectorSearch.mockResolvedValueOnce([power, oil]).mockResolvedValueOnce([power, oil, garden]);
    m.gradeChunks.mockResolvedValueOnce([0, 1]).mockResolvedValueOnce([]);
    m.callAgent.mockResolvedValueOnce({
      content: [
        { type: "tool_use", id: "t1", name: "search_knowledge", input: { query: "power" } },
        { type: "tool_use", id: "t2", name: "search_knowledge", input: { query: "oil" } },
      ],
      stopReason: "tool_use",
    }).mockResolvedValueOnce(answer(["4.2 MW", [0]], [", oil every 18 months.", [1]]));

    const out = await runAgent({ threadId: tid(), userId, question: "Power and oil?" });
    expect(out.steps).toEqual(["search", "grade", "search", "grade", "answer", "check"]);
    expect(m.rewriteQuery).not.toHaveBeenCalled();
    const results = lastMessages()[2]!.content as { tool_use_id: string; content: unknown }[];
    expect(results.map((r) => r.tool_use_id)).toEqual(["t1", "t2"]); // one user message answers both calls
    expect(results[1]!.content).toContain("already returned");
  });

  it("spends at most MAX_REWRITES rewrites per question, across searches", async () => {
    m.rewriteQuery.mockResolvedValueOnce("r1").mockResolvedValueOnce("r2").mockResolvedValue("r3");
    m.callAgent
      .mockResolvedValueOnce(search("t1", { query: "a" }))
      .mockResolvedValueOnce(search("t2", { query: "b" }))
      .mockResolvedValueOnce(answer(["Not found."]));
    const out = await runAgent({ threadId: tid(), userId, question: "?" });
    expect(m.rewriteQuery).toHaveBeenCalledTimes(2);
    expect(out.steps.filter((x) => x === "rewrite")).toHaveLength(2);
    expect(m.vectorSearch).toHaveBeenCalledTimes(4); // a, r1, r2, then b with no rewrites left
  });
});

describe("threads (checkpointed state)", () => {
  /** Like runChat: each run starts from the thread's recorded checkpoint, and success records the new one. */
  const good = new Map<string, string>();
  async function ask(threadId: string, question: string, extra: Partial<Parameters<typeof runAgent>[0]> = {}) {
    const out = await runAgent({ threadId, fromCheckpointId: good.get(threadId) ?? null, userId, question, ...extra });
    good.set(threadId, out.checkpointId);
    return out;
  }
  const transcriptOf = (threadId: string) => getTranscript(threadId, good.get(threadId));
  const checkpointCount = (threadId: string) => mongoose.connection.db!.collection("checkpoints").countDocuments({ thread_id: threadId });

  it("continues a thread: history, citations and the transcript carry over between questions", async () => {
    const threadId = tid();
    const a = chunk("Fact A.", 1);
    const b = chunk("Fact B.", 2);
    m.vectorSearch.mockResolvedValueOnce([a]).mockResolvedValueOnce([a, b]);
    m.callAgent
      .mockResolvedValueOnce(search("t1", { query: "a" }))
      .mockResolvedValueOnce(answer(["A.", [0]]))
      .mockResolvedValueOnce(search("t2", { query: "b" }))
      .mockResolvedValueOnce(answer(["B", [1]], [" (and A)", [0]]));

    const first = await ask(threadId, "What is A?");
    expect(first.answer).toBe("A.[1]");
    const second = await ask(threadId, "And B?");
    // Citation indexes count every search_result in the thread; chunk A was not sent twice.
    expect(second.answer).toBe("B[1] (and A)[2]");
    expect(second.sources.map((s) => s.text)).toEqual(["Fact B.", "Fact A."]);
    expect(second.steps).toEqual(["search", "grade", "answer", "check"]); // per-run steps reset

    const history = lastMessages();
    expect(history.map((x) => x.role)).toEqual(["user", "assistant", "user", "assistant", "user", "assistant", "user"]);
    expect(history[4]).toEqual({ role: "user", content: "And B?" });

    const transcript = await transcriptOf(threadId);
    expect(transcript.map((t) => [t.role, t.content])).toEqual([
      ["user", "What is A?"],
      ["assistant", "A.[1]"],
      ["user", "And B?"],
      ["assistant", "B[1] (and A)[2]"],
    ]);
    expect(transcript[3]!.id).toBe(second.messageId);
    expect(transcript[3]!.sources).toHaveLength(2);
    expect(await getTranscript(tid(), null)).toEqual([]);
  });

  it("rolls back a failed run: the thread continues from its last good state", async () => {
    const threadId = tid();
    m.callAgent.mockRejectedValueOnce(new Error("API down"));
    await expect(ask(threadId, "lost question")).rejects.toThrow("API down");
    expect(await checkpointCount(threadId)).toBe(0); // a new thread keeps nothing

    m.callAgent.mockResolvedValueOnce(answer(["Hello."]));
    await ask(threadId, "hi");
    m.callAgent.mockRejectedValueOnce(new Error("API down again"));
    await expect(ask(threadId, "lost again")).rejects.toThrow("API down again");

    m.callAgent.mockResolvedValueOnce(answer(["Fine."]));
    await ask(threadId, "how are you?");
    // The failed questions never reached the agent's history or the transcript.
    expect(lastMessages()).toEqual([
      { role: "user", content: "hi" },
      { role: "assistant", content: answer(["Hello."]).content },
      { role: "user", content: "how are you?" },
    ]);
    expect((await transcriptOf(threadId)).map((t) => t.content)).toEqual(["hi", "Hello.", "how are you?", "Fine."]);
  });

  it("ignores a newer checkpoint that was never recorded (e.g. saved late by an aborted run)", async () => {
    const threadId = tid();
    m.callAgent.mockResolvedValueOnce(answer(["One."])).mockResolvedValueOnce(answer(["Stray."])).mockResolvedValueOnce(answer(["Three."]));
    const g1 = (await ask(threadId, "q1")).checkpointId;
    await runAgent({ threadId, fromCheckpointId: g1, userId, question: "stray" }); // saved, but not recorded
    expect(await checkpointCount(threadId)).toBe(2);

    await ask(threadId, "q3"); // starts from g1
    expect(lastMessages().map((x) => x.content)).toEqual(["q1", answer(["One."]).content, "q3"]);
    expect((await transcriptOf(threadId)).map((t) => t.content)).toEqual(["q1", "One.", "q3", "Three."]);

    await pruneCheckpoints(threadId, good.get(threadId)!);
    expect(await checkpointCount(threadId)).toBe(1);
    expect((await transcriptOf(threadId)).map((t) => t.content)).toEqual(["q1", "One.", "q3", "Three."]);
  });

  it("streams step and token events", async () => {
    m.vectorSearch.mockResolvedValueOnce([chunk("4.2 MW.", 1)]);
    m.callAgent
      .mockImplementationOnce(async (_msgs: unknown, opts: { onText?: (t: string) => void }) => {
        opts.onText?.("Let me look.");
        return search("t1", { query: "power" });
      })
      .mockImplementationOnce(async (_msgs: unknown, opts: { onText?: (t: string) => void }) => {
        opts.onText?.("It makes ");
        opts.onText?.("4.2 MW.");
        return answer(["It makes 4.2 MW.", [0]]);
      });
    const events: unknown[] = [];
    await ask(tid(), "Power?", { onEvent: (e) => events.push(e) });
    expect(events).toEqual([
      { type: "token", data: { text: "Let me look." } },
      { type: "step", data: { name: "search" } },
      { type: "step", data: { name: "grade" } },
      { type: "token", data: { text: "It makes " } },
      { type: "token", data: { text: "4.2 MW." } },
      { type: "step", data: { name: "answer" } },
      { type: "step", data: { name: "check" } },
    ]);
  });
});

describe("history helpers", () => {
  it("repairs a history a crashed run left behind, then adds the question", () => {
    const toolUse = { type: "tool_use" as const, id: "t9", name: "search_knowledge", input: { query: "x" } };
    expect(continueHistory([{ role: "user", content: "q1" }, { role: "assistant", content: [toolUse] }], "q2")).toEqual([
      { role: "user", content: "q1" },
      { role: "assistant", content: [toolUse] },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "t9", is_error: true, content: "Interrupted." },
          { type: "text", text: "q2" },
        ],
      },
    ]);
    // A trailing system note is dropped; consecutive user turns are merged.
    expect(continueHistory([{ role: "user", content: "q1" }, { role: "system", content: "retry" }], "q2")).toEqual([
      { role: "user", content: [{ type: "text", text: "q1" }, { type: "text", text: "q2" }] },
    ]);
    expect(continueHistory([], "q")).toEqual([{ role: "user", content: "q" }]);
  });

  it("drops the declined attempt's thinking and tool calls before a mid-stream fallback", () => {
    const content = [
      { type: "thinking" },
      { type: "text", text: "Partial " },
      { type: "tool_use" },
      { type: "fallback" },
      { type: "thinking" },
      { type: "text", text: "rest" },
    ];
    expect(echoable(content).map((b) => b.type)).toEqual(["text", "fallback", "thinking", "text"]);
    expect(echoable([{ type: "text" }])).toEqual([{ type: "text" }]);
  });
});
