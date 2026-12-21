import { Types } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentModel } from "@mrag/core";
import { runAgent } from "../src/graph/builder.js";
import { effectiveScope } from "../src/graph/nodes.js";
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

    const out = await runAgent({ userId, question: "How much power?" });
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
    expect(m.checkAnswer).toHaveBeenCalledWith("How much power?", "It produces 4.2 MW.[1]", out.sources);
  });

  it("rewrites the query when nothing relevant is found, and drops the modality filter", async () => {
    m.vectorSearch.mockResolvedValueOnce([chunk("Noise.", 1)]).mockResolvedValueOnce([chunk("Gearbox oil: every 18 months.", 2)]);
    m.gradeChunks.mockResolvedValueOnce([]).mockResolvedValueOnce([0]);
    m.rewriteQuery.mockResolvedValueOnce("gearbox oil change interval");
    m.callAgent
      .mockResolvedValueOnce(search("t1", { query: "oil", modalities: ["pdf_page"] }))
      .mockResolvedValueOnce(answer(["Every 18 months.", [0]]));

    const out = await runAgent({ userId, question: "How often is the oil changed?" });
    expect(out.answer).toBe("Every 18 months.[1]");
    expect(out.steps).toEqual(["search", "grade", "rewrite", "search", "grade", "answer", "check"]);
    expect(m.rewriteQuery).toHaveBeenCalledWith("How often is the oil changed?", ["oil"]);
    expect(m.vectorSearch.mock.calls[0]![0].modalities).toEqual(["pdf_page"]);
    expect(m.vectorSearch.mock.calls[1]![0]).toMatchObject({ modalities: undefined });
  });

  it("stops rewriting after the limit and tells the agent nothing was found", async () => {
    m.rewriteQuery.mockResolvedValueOnce("q2").mockResolvedValueOnce("q3");
    m.callAgent.mockResolvedValueOnce(search("t1", { query: "q1" })).mockResolvedValueOnce(answer(["I couldn't find that in your documents."]));

    const out = await runAgent({ userId, question: "Who won the 1998 World Cup?" });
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

    const out = await runAgent({ userId, question: "Power?" });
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
    const out = await runAgent({ userId, question: "hello" });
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

    const out = await runAgent({ userId, question: "A and B?" });
    expect(out.answer).toBe("B[1] and A.[2]");
    expect(out.sources.map((s) => s.text)).toEqual(["Fact B.", "Fact A."]);
    const second = (lastMessages()[4]!.content as { content: { type: string }[] }[])[0]!.content;
    expect(second).toHaveLength(1); // only Fact B; Fact A was already sent
  });

  it("enforces the search limit and the agent turn limit", async () => {
    m.vectorSearch.mockResolvedValue([]);
    m.rewriteQuery.mockResolvedValue(null);
    m.callAgent.mockImplementation(async (msgs: unknown[]) => search(`t${msgs.length}`, { query: `q${msgs.length}` }));

    const out = await runAgent({ userId, question: "loop" });
    expect(out.answer).toBe(GAVE_UP_ANSWER);
    expect(m.vectorSearch).toHaveBeenCalledTimes(MAX_SEARCHES);
    const [result] = lastMessages().at(-1)!.content as { content: string }[];
    expect(result!.content).toBe(SEARCH_LIMIT_NOTE);
  });

  it("answers bad tool input with an error result instead of failing", async () => {
    m.callAgent.mockResolvedValueOnce(search("t1", { query: "  " })).mockResolvedValueOnce(answer(["Sorry."]));
    await runAgent({ userId, question: "?" });
    const [result] = lastMessages()[2]!.content as { is_error: boolean }[];
    expect(result!.is_error).toBe(true);
    expect(m.vectorSearch).not.toHaveBeenCalled();
  });

  it("never searches outside the request's documents", async () => {
    const inScope = new Types.ObjectId().toString();
    const other = new Types.ObjectId().toString();
    m.callAgent.mockResolvedValueOnce(search("t1", { query: "x", documentIds: [other] })).mockResolvedValueOnce(answer(["Not found."]));
    m.rewriteQuery.mockResolvedValue(null);
    await runAgent({ userId, question: "x", documentIds: [inScope] });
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

    const out = await runAgent({ userId, question: "Power and oil?" });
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
    const out = await runAgent({ userId, question: "?" });
    expect(m.rewriteQuery).toHaveBeenCalledTimes(2);
    expect(out.steps.filter((x) => x === "rewrite")).toHaveLength(2);
    expect(m.vectorSearch).toHaveBeenCalledTimes(4); // a, r1, r2, then b with no rewrites left
  });
});
