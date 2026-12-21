import { Types } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatResponseSchema } from "@mrag/shared";
import { signAccessToken } from "../src/auth/tokens.js";
import { createApp } from "../src/createApp.js";
import { assembleAnswer, NO_RESULTS_ANSWER, splitParagraphs, type ContextChunk } from "../src/services/chatService.js";
import { startTestDb } from "./helpers/db.js";

// The agent graph is mocked here (tests/graph.test.ts covers it); this file covers the route and answer assembly.
const runAgent = vi.hoisted(() => vi.fn());
vi.mock("../src/graph/builder.js", () => ({ runAgent }));

const app = createApp();
let stop: () => Promise<void>;
const alice = new Types.ObjectId().toString();
const auth = async (userId: string) => `Bearer ${await signAccessToken({ sub: userId, role: "user" })}`;

beforeAll(async () => {
  stop = await startTestDb("chat-test");
}, 120_000);
afterAll(async () => stop?.());
beforeEach(() => runAgent.mockReset());

describe("POST /chat", () => {
  it("requires a signed-in user", async () => {
    expect((await request(app).post("/api/v1/chat").send({ message: "hi" })).status).toBe(401);
  });

  it("validates the message and document ids", async () => {
    const a = await auth(alice);
    const blank = await request(app).post("/api/v1/chat").set("Authorization", a).send({ message: "   " });
    expect(blank.status).toBe(400);
    expect(blank.body.error.fieldErrors.message).toBeDefined();
    const badIds = await request(app).post("/api/v1/chat").set("Authorization", a).send({ message: "q", documentIds: ["nope"] });
    expect(badIds.status).toBe(400);
    expect(runAgent).not.toHaveBeenCalled();
  });

  it("runs the agent as the signed-in user and returns its answer", async () => {
    const source = { chunkId: "c1", documentId: "d1", filename: "report.pdf", modality: "pdf_page", text: "Revenue grew 12%.", page: 2, score: 0.8 };
    runAgent.mockResolvedValue({ answer: "Revenue grew 12%.[1]", sources: [source], steps: ["search", "grade", "answer", "check"] });
    const docId = new Types.ObjectId().toString();

    const res = await request(app)
      .post("/api/v1/chat")
      .set("Authorization", await auth(alice))
      .send({ message: "  How did revenue do?  ", documentIds: [docId], threadId: "t1" });
    expect(res.status).toBe(200);
    expect(ChatResponseSchema.parse(res.body)).toEqual({ answer: "Revenue grew 12%.[1]", sources: [source], threadId: "t1" });
    expect(runAgent).toHaveBeenCalledWith({ userId: alice, question: "How did revenue do?", documentIds: [docId] });
  });

  it("creates a thread id when none is given", async () => {
    runAgent.mockResolvedValue({ answer: NO_RESULTS_ANSWER, sources: [], steps: [] });
    const res = await request(app).post("/api/v1/chat").set("Authorization", await auth(alice)).send({ message: "q" });
    expect(res.body.threadId).toMatch(/^[0-9a-f-]{36}$/);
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
