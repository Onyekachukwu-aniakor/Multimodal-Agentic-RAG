import { Types } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Feedback, Thread } from "@mrag/core";
import { FeedbackResponseSchema, ThreadDetailResponseSchema } from "@mrag/shared";
import { signAccessToken } from "../src/auth/tokens.js";
import { createApp } from "../src/createApp.js";
import { startTestDb } from "./helpers/db.js";

// The graph is mocked: feedback only reads the transcript at the thread's recorded checkpoint.
const g = vi.hoisted(() => ({ runAgent: vi.fn(), getTranscript: vi.fn() }));
vi.mock("../src/graph/builder.js", () => g);

const app = createApp();
let stop: () => Promise<void>;
const alice = new Types.ObjectId().toString();
const bob = new Types.ObjectId().toString();
const auth = async (userId: string) => `Bearer ${await signAccessToken({ sub: userId, role: "user" })}`;
const transcript = [
  { id: "u1", role: "user", content: "How did revenue do?", createdAt: "2026-12-21T10:00:00.000Z" },
  { id: "m1", role: "assistant", content: "Revenue grew 12%.", createdAt: "2026-12-21T10:00:01.000Z" },
  { id: "u2", role: "user", content: "And costs?", createdAt: "2026-12-21T10:01:00.000Z" },
  { id: "m2", role: "assistant", content: "Costs were flat.", createdAt: "2026-12-21T10:01:01.000Z" },
];

beforeAll(async () => {
  stop = await startTestDb("feedback-test");
}, 120_000);
afterAll(async () => stop?.());
beforeEach(async () => {
  g.getTranscript.mockReset().mockResolvedValue(transcript);
  await Promise.all([Thread.deleteMany({}), Feedback.deleteMany({})]);
});

const makeThread = (userId: string) => Thread.create({ userId, title: "Revenue", checkpointId: "cp-1", turnCount: 2 });
const rate = async (userId: string, body: object) => request(app).post("/api/v1/feedback").set("Authorization", await auth(userId)).send(body);

describe("POST /feedback", () => {
  it("requires a signed-in user and a valid body", async () => {
    expect((await request(app).post("/api/v1/feedback").send({})).status).toBe(401);
    const res = await rate(alice, { threadId: "nope", messageId: "", rating: "meh" });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.error.fieldErrors).sort()).toEqual(["messageId", "rating", "threadId"]);
  });

  it("stores one rating per answer, replacing it when the user rates again", async () => {
    const thread = await makeThread(alice);
    const threadId = thread._id.toString();

    const up = await rate(alice, { threadId, messageId: "m1", rating: "up" });
    expect(up.status).toBe(200);
    expect(FeedbackResponseSchema.parse(up.body)).toEqual({ messageId: "m1", feedback: { rating: "up" } });
    expect(g.getTranscript).toHaveBeenCalledWith(threadId, "cp-1");

    const down = await rate(alice, { threadId, messageId: "m1", rating: "down", comment: "  Wrong quarter.  " });
    expect(down.body.feedback).toEqual({ rating: "down", comment: "Wrong quarter." });
    let rows = await Feedback.find({ userId: alice }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ messageId: "m1", rating: "down", comment: "Wrong quarter." });
    expect(rows[0]!.threadId.toString()).toBe(threadId);

    // Rating again without a comment drops the old comment.
    await rate(alice, { threadId, messageId: "m1", rating: "up" });
    rows = await Feedback.find({ userId: alice }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.rating).toBe("up");
    expect(rows[0]!.comment).toBeUndefined();
  });

  it("only rates assistant messages of the user's own threads", async () => {
    const thread = await makeThread(alice);
    const threadId = thread._id.toString();
    expect((await rate(bob, { threadId, messageId: "m1", rating: "up" })).status).toBe(404);
    expect((await rate(alice, { threadId: new Types.ObjectId().toString(), messageId: "m1", rating: "up" })).status).toBe(404);
    const unknown = await rate(alice, { threadId, messageId: "m9", rating: "up" });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.message).toBe("Message not found");
    expect((await rate(alice, { threadId, messageId: "u1", rating: "up" })).status).toBe(404);
    expect(await Feedback.countDocuments()).toBe(0);
  });
});

describe("feedback in threads", () => {
  it("GET /threads/:id shows the user's ratings on their answers", async () => {
    const thread = await makeThread(alice);
    const threadId = thread._id.toString();
    await rate(alice, { threadId, messageId: "m2", rating: "down", comment: "Too vague." });

    const res = await request(app).get(`/api/v1/threads/${threadId}`).set("Authorization", await auth(alice));
    const { messages } = ThreadDetailResponseSchema.parse(res.body);
    expect(messages.map((m) => [m.id, m.feedback ?? null])).toEqual([
      ["u1", null],
      ["m1", null],
      ["u2", null],
      ["m2", { rating: "down", comment: "Too vague." }],
    ]);
  });

  it("deleting a thread deletes its feedback", async () => {
    const thread = await makeThread(alice);
    const other = await makeThread(alice);
    await rate(alice, { threadId: thread._id.toString(), messageId: "m1", rating: "up" });
    await Feedback.create({ userId: alice, threadId: other._id, messageId: "other-m1", rating: "up" });

    const res = await request(app).delete(`/api/v1/threads/${thread._id.toString()}`).set("Authorization", await auth(alice));
    expect(res.status).toBe(204);
    expect((await Feedback.find().lean()).map((f) => f.messageId)).toEqual(["other-m1"]);
  });
});
