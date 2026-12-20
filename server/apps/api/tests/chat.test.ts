import { Types } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentModel } from "@mrag/core";
import { ChatResponseSchema, type DocumentStatus } from "@mrag/shared";
import { signAccessToken } from "../src/auth/tokens.js";
import { createApp } from "../src/createApp.js";
import { assembleAnswer, NO_RESULTS_ANSWER, REFUSAL_ANSWER, splitParagraphs, type ContextChunk } from "../src/services/chatService.js";
import { startTestDb } from "./helpers/db.js";

// No network: Gemini, $vectorSearch (needs Atlas) and Claude are mocked.
const mocks = vi.hoisted(() => ({
  embedText: vi.fn(async () => [0.1, 0.2]),
  vectorSearch: vi.fn(),
  create: vi.fn(),
}));
vi.mock("@mrag/core", async (importOriginal) => ({ ...(await importOriginal<object>()), embedText: mocks.embedText }));
vi.mock("../src/services/retrieval.js", () => ({ vectorSearch: mocks.vectorSearch }));
vi.mock("@anthropic-ai/sdk", () => ({
  Anthropic: class {
    beta = { messages: { create: mocks.create } };
  },
}));

const app = createApp();
let stop: () => Promise<void>;
const alice = new Types.ObjectId().toString();
const auth = async (userId: string) => `Bearer ${await signAccessToken({ sub: userId, role: "user" })}`;

beforeAll(async () => {
  stop = await startTestDb("chat-test");
}, 120_000);
afterAll(async () => stop?.());
beforeEach(async () => {
  await DocumentModel.deleteMany({});
  mocks.vectorSearch.mockReset();
  mocks.create.mockReset();
  mocks.embedText.mockClear();
});

async function makeDoc(userId: string, filename: string, status: DocumentStatus = "ready") {
  return DocumentModel.create({
    userId,
    filename,
    mimeType: "application/pdf",
    kind: "pdf",
    blobUrl: "https://blob.test/x",
    blobPathname: `users/${userId}/uploads/${new Types.ObjectId()}/${filename}`,
    sizeBytes: 10,
    status,
  });
}

const hit = (documentId: Types.ObjectId, text: string, extra: object = {}) => ({
  _id: new Types.ObjectId(),
  documentId,
  modality: "text",
  text,
  score: 0.8,
  ...extra,
});

describe("POST /chat", () => {
  it("requires a signed-in user", async () => {
    expect((await request(app).post("/api/v1/chat").send({ message: "hi" })).status).toBe(401);
  });

  it("validates the message", async () => {
    const res = await request(app).post("/api/v1/chat").set("Authorization", await auth(alice)).send({ message: "   " });
    expect(res.status).toBe(400);
    expect(res.body.error.fieldErrors.message).toBeDefined();
  });

  it("answers without calling Claude when nothing matches", async () => {
    mocks.vectorSearch.mockResolvedValue([]);
    const res = await request(app).post("/api/v1/chat").set("Authorization", await auth(alice)).send({ message: "What is X?", threadId: "t1" });
    expect(res.status).toBe(200);
    expect(ChatResponseSchema.parse(res.body)).toEqual({ answer: NO_RESULTS_ANSWER, sources: [], threadId: "t1" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("searches as the signed-in user and returns cited sources with [n] markers", async () => {
    const report = await makeDoc(alice, "report.pdf");
    const notes = await makeDoc(alice, "notes.md");
    const gone = await makeDoc(alice, "old.pdf", "deleting");
    const h1 = hit(report._id, "Revenue grew 12% in Q3.\n\nCosts were flat.", { modality: "pdf_page", page: 2 });
    const h2 = hit(notes._id, "The team met on Monday.");
    mocks.vectorSearch.mockResolvedValue([h1, hit(gone._id, "stale"), h2, hit(notes._id, "  ")]);
    mocks.create.mockResolvedValue({
      stop_reason: "end_turn",
      content: [
        { type: "thinking", thinking: "" },
        { type: "text", text: "Revenue grew 12% in Q3", citations: [{ type: "search_result_location", search_result_index: 0 }] },
        { type: "text", text: ", and the team met on Monday", citations: [{ type: "search_result_location", search_result_index: 1 }] },
        { type: "text", text: "." },
      ],
    });

    const res = await request(app)
      .post("/api/v1/chat")
      .set("Authorization", await auth(alice))
      .send({ message: "How did revenue do?", documentIds: [report._id.toString(), notes._id.toString()] });
    expect(res.status).toBe(200);
    const body = ChatResponseSchema.parse(res.body);
    expect(body.answer).toBe("Revenue grew 12% in Q3[1], and the team met on Monday[2].");
    expect(body.sources.map((s) => [s.filename, s.page])).toEqual([["report.pdf", 2], ["notes.md", undefined]]);
    expect(body.threadId).toMatch(/^[0-9a-f-]{36}$/);

    // Tenant isolation: the search runs for the caller, with the requested filter.
    expect(mocks.vectorSearch).toHaveBeenCalledWith(
      expect.objectContaining({ userId: alice, documentIds: [report._id.toString(), notes._id.toString()] }),
    );
    // Claude saw only the two usable chunks, as search_result blocks, then the question.
    const params = mocks.create.mock.calls[0]![0];
    expect(params.model).toBe("claude-sonnet-5-5");
    const content = params.messages[0].content;
    expect(content.map((b: { type: string }) => b.type)).toEqual(["search_result", "search_result", "text"]);
    expect(content[0]).toMatchObject({
      title: "report.pdf, page 2",
      citations: { enabled: true },
      content: [{ text: "Revenue grew 12% in Q3." }, { text: "Costs were flat." }],
    });
  });

  it("handles a refusal", async () => {
    const doc = await makeDoc(alice, "a.md");
    mocks.vectorSearch.mockResolvedValue([hit(doc._id, "text")]);
    mocks.create.mockResolvedValue({ stop_reason: "refusal", content: [] });
    const res = await request(app).post("/api/v1/chat").set("Authorization", await auth(alice)).send({ message: "q" });
    expect(res.body).toMatchObject({ answer: REFUSAL_ANSWER, sources: [] });
  });
});

describe("assembleAnswer", () => {
  const ctx = (n: number): ContextChunk[] =>
    Array.from({ length: n }, (_, i) => ({
      chunkId: `c${i}`,
      documentId: "d",
      filename: `f${i}.md`,
      modality: "text" as const,
      text: `t${i}`,
      score: 1,
    }));

  it("numbers sources by first citation and reuses numbers", () => {
    const { answer, sources } = assembleAnswer(
      [
        { type: "text", text: "A. ", citations: [{ type: "search_result_location", search_result_index: 2 }] },
        { type: "text", text: "B.", citations: [
          { type: "search_result_location", search_result_index: 0 },
          { type: "search_result_location", search_result_index: 2 },
        ] },
      ],
      ctx(3),
    );
    expect(answer).toBe("A.[1] B.[1][2]");
    expect(sources.map((s) => s.chunkId)).toEqual(["c2", "c0"]);
  });

  it("ignores citations that point outside the context", () => {
    const { answer, sources } = assembleAnswer(
      [{ type: "text", text: "A.", citations: [{ type: "search_result_location", search_result_index: 9 }] }],
      ctx(1),
    );
    expect(answer).toBe("A.");
    expect(sources).toEqual([]);
  });

  it("splits paragraphs for finer citations", () => {
    expect(splitParagraphs("a\n\n  \nb\n c")).toEqual(["a", "b\n c"]);
    expect(splitParagraphs("  ")).toEqual([""]);
  });
});
