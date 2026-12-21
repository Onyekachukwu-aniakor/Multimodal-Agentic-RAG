import { Types } from "mongoose";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Thread } from "@mrag/core";
import { ChatResponseSchema, MAX_THREAD_IMAGES, MAX_THREAD_TURNS, ThreadDetailResponseSchema, ThreadListResponseSchema } from "@mrag/shared";
import { signAccessToken } from "../src/auth/tokens.js";
import { createApp } from "../src/createApp.js";
import { assembleAnswer, splitParagraphs, type ContextChunk } from "../src/services/chatService.js";
import { startTestDb } from "./helpers/db.js";

// The agent graph is mocked here (tests/graph.test.ts covers it); this file covers the routes,
// threads (ownership, lock, limits) and SSE framing.
const g = vi.hoisted(() => ({ runAgent: vi.fn(), getTranscript: vi.fn() }));
vi.mock("../src/graph/builder.js", () => g);
// Vercel Blob is mocked: attachments are written and served without network calls.
const blob = vi.hoisted(() => ({
  put: vi.fn(async () => ({})),
  get: vi.fn(),
  del: vi.fn(async () => undefined),
  list: vi.fn(async () => ({ blobs: [] as { url: string }[], hasMore: false })),
  copy: vi.fn(),
}));
vi.mock("@vercel/blob", () => blob);

const app = createApp();
let stop: () => Promise<void>;
const alice = new Types.ObjectId().toString();
const bob = new Types.ObjectId().toString();
const auth = async (userId: string) => `Bearer ${await signAccessToken({ sub: userId, role: "user" })}`;
const source = { chunkId: "c1", documentId: "d1", filename: "report.pdf", modality: "pdf_page" as const, text: "Revenue grew 12%.", page: 2, score: 0.8 };
const agentResult = { answer: "Revenue grew 12%.[1]", sources: [source], messageId: "m-1", steps: ["search", "grade", "answer", "check"], checkpointId: "cp-2" };

beforeAll(async () => {
  stop = await startTestDb("chat-test");
}, 120_000);
afterAll(async () => stop?.());
beforeEach(async () => {
  g.runAgent.mockReset().mockResolvedValue(agentResult);
  g.getTranscript.mockReset().mockResolvedValue([]);
  for (const fn of Object.values(blob)) fn.mockClear();
  await Thread.deleteMany({});
});

/** A small real PNG, base64, as the browser would attach it. */
const pngBase64 = async () =>
  (await sharp({ create: { width: 40, height: 30, channels: 4, background: { r: 200, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer()).toString("base64");

const chat = async (userId: string, body: object) => request(app).post("/api/v1/chat").set("Authorization", await auth(userId)).send(body);
const makeThread = (userId: string, extra: object = {}) => Thread.create({ userId, title: "Earlier", ...extra });

/** Reads an SSE response into [{ event, data }]. */
async function chatStream(userId: string, body: object) {
  const res = await request(app)
    .post("/api/v1/chat/stream")
    .set("Authorization", await auth(userId))
    .send(body)
    .buffer(true)
    .parse((r, cb) => {
      let text = "";
      r.on("data", (c: Buffer) => (text += c.toString()));
      r.on("end", () => cb(null, text));
    });
  const events = String(res.body)
    .split("\n\n")
    .filter((frame) => frame.startsWith("event:"))
    .map((frame) => {
      const [ev, data] = frame.split("\n");
      return { event: ev!.slice("event: ".length), data: JSON.parse(data!.slice("data: ".length)) };
    });
  return { res, events };
}

describe("POST /chat", () => {
  it("requires a signed-in user", async () => {
    expect((await request(app).post("/api/v1/chat").send({ message: "hi" })).status).toBe(401);
  });

  it("validates the message, thread id and document ids", async () => {
    for (const body of [{ message: "   " }, { message: "q", documentIds: ["nope"] }, { message: "q", threadId: "not-an-id" }]) {
      expect((await chat(alice, body)).status).toBe(400);
    }
    expect(g.runAgent).not.toHaveBeenCalled();
  });

  it("starts a new thread, titled with the question", async () => {
    const docId = new Types.ObjectId().toString();
    const res = await chat(alice, { message: "  How did revenue do?  ", documentIds: [docId] });
    expect(res.status).toBe(200);
    const body = ChatResponseSchema.parse(res.body);
    expect(body).toMatchObject({ answer: agentResult.answer, sources: [source], messageId: "m-1" });

    const thread = await Thread.findById(body.threadId).lean();
    expect(thread).toMatchObject({ title: "How did revenue do?", turnCount: 1, checkpointId: "cp-2" });
    expect(thread!.userId.toString()).toBe(alice);
    expect(thread!.runningUntil).toBeUndefined(); // lock released
    expect(g.runAgent).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: body.threadId, fromCheckpointId: null, userId: alice, question: "How did revenue do?", documentIds: [docId] }),
    );
  });

  it("continues the user's own thread from its recorded checkpoint", async () => {
    const t = await makeThread(alice, { turnCount: 3, checkpointId: "cp-1" });
    const res = await chat(alice, { message: "And costs?", threadId: t._id.toString() });
    expect(res.body.threadId).toBe(t._id.toString());
    expect(g.runAgent).toHaveBeenCalledWith(expect.objectContaining({ fromCheckpointId: "cp-1" }));
    expect((await Thread.findById(t._id).lean())!).toMatchObject({ turnCount: 4, checkpointId: "cp-2" });
  });

  it("never runs on another user's thread", async () => {
    const t = await makeThread(bob);
    const res = await chat(alice, { message: "q", threadId: t._id.toString() });
    expect(res.status).toBe(404);
    expect(g.runAgent).not.toHaveBeenCalled();
    expect((await chat(alice, { message: "q", threadId: new Types.ObjectId().toString() })).status).toBe(404);
  });

  it("allows one run per thread at a time, and expires stale locks", async () => {
    const busy = await makeThread(alice, { runningUntil: new Date(Date.now() + 60_000) });
    const res = await chat(alice, { message: "q", threadId: busy._id.toString() });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/still being written/);

    const stale = await makeThread(alice, { runningUntil: new Date(Date.now() - 1000) });
    expect((await chat(alice, { message: "q", threadId: stale._id.toString() })).status).toBe(200);
  });

  it("refuses a full thread", async () => {
    const t = await makeThread(alice, { turnCount: MAX_THREAD_TURNS });
    const res = await chat(alice, { message: "q", threadId: t._id.toString() });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Start a new one/);
  });

  it("stores attached images under the thread as JPEGs, passes them to the agent and counts them", async () => {
    const res = await chat(alice, { message: "What is this?", images: [{ mediaType: "image/png", data: await pngBase64() }] });
    expect(res.status).toBe(200);
    const threadId = res.body.threadId as string;
    const [{ images }] = g.runAgent.mock.calls[0]! as [{ images: { id: string; pathname: string }[] }];
    expect(images).toHaveLength(1);
    expect(images[0]!.pathname).toBe(`users/${alice}/threads/${threadId}/attachments/${images[0]!.id}.jpg`);
    const [path, body, opts] = blob.put.mock.calls[0]! as unknown as [string, Buffer, { access: string; contentType: string }];
    expect(path).toBe(images[0]!.pathname);
    expect((await sharp(body).metadata()).format).toBe("jpeg");
    expect(opts).toMatchObject({ access: "private", contentType: "image/jpeg" });
    expect((await Thread.findById(threadId).lean())!.imageCount).toBe(1);
  });

  it("rejects unreadable images and too many images before taking a thread", async () => {
    const bad = await chat(alice, { message: "q", images: [{ mediaType: "image/png", data: "AAAA" }] });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/couldn't be read/);
    const png = await pngBase64();
    const many = await chat(alice, { message: "q", images: Array.from({ length: 4 }, () => ({ mediaType: "image/png", data: png })) });
    expect(many.status).toBe(400);
    expect(await Thread.countDocuments({})).toBe(0);
    expect(g.runAgent).not.toHaveBeenCalled();

    const full = await makeThread(alice, { turnCount: 1, imageCount: MAX_THREAD_IMAGES });
    const res = await chat(alice, { message: "q", threadId: full._id.toString(), images: [{ mediaType: "image/png", data: png }] });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/images/);
    // Without images, the same thread still takes questions.
    expect((await chat(alice, { message: "q", threadId: full._id.toString() })).status).toBe(200);
  });

  it("cleans up after a failed run: a new thread is removed, an existing one unlocked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    g.runAgent.mockRejectedValue(new Error("model down"));
    expect((await chat(alice, { message: "q" })).status).toBe(500);
    expect(await Thread.countDocuments({ userId: alice })).toBe(0);

    const t = await makeThread(alice, { turnCount: 1, checkpointId: "cp-1" });
    expect((await chat(alice, { message: "q", threadId: t._id.toString() })).status).toBe(500);
    const after = (await Thread.findById(t._id).lean())!;
    expect(after).toMatchObject({ turnCount: 1, checkpointId: "cp-1" });
    expect(after.runningUntil).toBeUndefined();
  });
});

describe("POST /chat/stream", () => {
  it("streams steps and tokens, then sources and done", async () => {
    g.runAgent.mockImplementation(async (input: { onEvent: (e: unknown) => void }) => {
      input.onEvent({ type: "step", data: { name: "search" } });
      input.onEvent({ type: "token", data: { text: "Revenue grew 12%." } });
      return agentResult;
    });
    const { res, events } = await chatStream(alice, { message: "Revenue?" });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/event-stream/);
    expect(res.headers["cache-control"]).toMatch(/no-transform/);
    const threadId = (await Thread.findOne({ userId: alice }).lean())!._id.toString();
    expect(events).toEqual([
      { event: "step", data: { name: "search" } },
      { event: "token", data: { text: "Revenue grew 12%." } },
      { event: "sources", data: { sources: [source] } },
      { event: "done", data: { threadId, messageId: "m-1", answer: agentResult.answer } },
    ]);
  });

  it("returns ownership and lock errors as JSON, before the stream opens", async () => {
    const t = await makeThread(bob);
    const { res, events } = await chatStream(alice, { message: "q", threadId: t._id.toString() });
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toMatch(/json/);
    expect(JSON.parse(String(res.body)).error.code).toBe("NOT_FOUND");
    expect(events).toEqual([]);
  });

  it("sends a failure after the stream opened as an error event", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    g.runAgent.mockRejectedValue(new Error("secret internals"));
    const { res, events } = await chatStream(alice, { message: "q" });
    expect(res.status).toBe(200);
    expect(events).toEqual([{ event: "error", data: { code: "INTERNAL_ERROR", message: "Something went wrong" } }]);
    expect(await Thread.countDocuments({ userId: alice })).toBe(0);
  });
});

describe("threads", () => {
  it("lists only the user's threads, most recent first", async () => {
    await makeThread(alice, { title: "Old", lastMessageAt: new Date("2026-01-01") });
    await makeThread(alice, { title: "New", lastMessageAt: new Date("2026-06-01") });
    await makeThread(bob, { title: "Bob's" });
    const res = await request(app).get("/api/v1/threads").set("Authorization", await auth(alice));
    expect(ThreadListResponseSchema.parse(res.body).threads.map((t) => t.title)).toEqual(["New", "Old"]);
  });

  it("returns a thread's transcript, only to its owner", async () => {
    const t = await makeThread(alice, { turnCount: 1, checkpointId: "cp-1" });
    const transcript = [
      { id: "u1", role: "user", content: "Revenue?", createdAt: "2026-12-21T10:00:00.000Z" },
      { id: "m-1", role: "assistant", content: "Up 12%.[1]", sources: [source], createdAt: "2026-12-21T10:00:05.000Z" },
    ];
    g.getTranscript.mockResolvedValue(transcript);
    const res = await request(app).get(`/api/v1/threads/${t._id}`).set("Authorization", await auth(alice));
    expect(ThreadDetailResponseSchema.parse(res.body)).toMatchObject({ thread: { id: t._id.toString(), turnCount: 1 }, messages: transcript });
    expect(g.getTranscript).toHaveBeenCalledWith(t._id.toString(), "cp-1");
    expect((await request(app).get(`/api/v1/threads/${t._id}`).set("Authorization", await auth(bob))).status).toBe(404);
  });

  it("deletes a thread (not while a reply is being written, never someone else's)", async () => {
    const t = await makeThread(alice);
    expect((await request(app).delete(`/api/v1/threads/${t._id}`).set("Authorization", await auth(bob))).status).toBe(404);
    expect((await request(app).delete(`/api/v1/threads/${t._id}`).set("Authorization", await auth(alice))).status).toBe(204);
    expect(await Thread.exists({ _id: t._id })).toBeNull();

    expect(blob.list).toHaveBeenCalledWith(expect.objectContaining({ prefix: `users/${alice}/threads/${t._id}/` }));

    const busy = await makeThread(alice, { runningUntil: new Date(Date.now() + 60_000) });
    expect((await request(app).delete(`/api/v1/threads/${busy._id}`).set("Authorization", await auth(alice))).status).toBe(409);
  });

  it("serves an attached image only to the thread's owner", async () => {
    const t = await makeThread(alice);
    const imageId = crypto.randomUUID();
    blob.get.mockResolvedValue({ statusCode: 200, stream: new Response("jpeg-bytes").body, blob: { size: 10 } });
    const res = await request(app).get(`/api/v1/threads/${t._id}/images/${imageId}`).set("Authorization", await auth(alice));
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("image/jpeg");
    expect(res.headers["cache-control"]).toMatch(/^private/);
    expect(blob.get).toHaveBeenCalledWith(`users/${alice}/threads/${t._id}/attachments/${imageId}.jpg`, { access: "private" });
    expect((await request(app).get(`/api/v1/threads/${t._id}/images/${imageId}`).set("Authorization", await auth(bob))).status).toBe(404);
    expect((await request(app).get(`/api/v1/threads/${t._id}/images/..%2Fx`).set("Authorization", await auth(alice))).status).toBe(404);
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
