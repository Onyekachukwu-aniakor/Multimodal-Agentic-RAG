import { Types } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { get, head } from "@vercel/blob";
import { Chunk, DocumentModel } from "@mrag/core";
import { formatTimestamp, MediaUrlResponseSchema, mediaPrefix, segmentBounds } from "@mrag/shared";
import { signAccessToken } from "../src/auth/tokens.js";
import { createApp } from "../src/createApp.js";
import { segmentText } from "../src/jobs/ingest.js";
import { inngest } from "../src/jobs/client.js";
import { sourceTitle } from "../src/services/chatService.js";
import { signMediaToken, verifyMediaToken } from "../src/services/mediaTokens.js";
import { startTestDb } from "./helpers/db.js";

vi.mock("@vercel/blob", () => ({ head: vi.fn(), get: vi.fn(), put: vi.fn(), del: vi.fn(), list: vi.fn(async () => ({ blobs: [], hasMore: false })) }));
vi.mock("@vercel/blob/client", () => ({ generateClientTokenFromReadWriteToken: vi.fn(async () => "client-token") }));

const app = createApp();
vi.spyOn(inngest, "send").mockResolvedValue({ ids: ["evt"] } as never);
let stop: () => Promise<void>;

const alice = new Types.ObjectId().toString();
const bob = new Types.ObjectId().toString();
const auth = async (userId: string) => `Bearer ${await signAccessToken({ sub: userId, role: "user" })}`;

beforeAll(async () => {
  stop = await startTestDb("media-test");
  await DocumentModel.init();
}, 120_000);
afterAll(async () => stop?.());
beforeEach(async () => {
  await DocumentModel.deleteMany({});
  await Chunk.deleteMany({});
  vi.mocked(get).mockReset();
});

async function videoDoc(userId: string, extra: Record<string, unknown> = {}) {
  const id = new Types.ObjectId();
  return DocumentModel.create({
    _id: id,
    userId,
    filename: "talk.mov",
    mimeType: "video/quicktime",
    kind: "video",
    blobUrl: "https://blob.test/x",
    blobPathname: `users/${userId}/uploads/${id}/talk.mov`,
    sizeBytes: 5_000_000,
    durationSec: 130,
    status: "ready",
    playbackPathname: `${mediaPrefix(userId, id.toString())}playback.mp4`,
    playbackMimeType: "video/mp4",
    ...extra,
  });
}

/** A Blob response: the part asked for, with the headers Blob storage sends for a range. */
function blobPart(body: string, contentRange?: string) {
  const headers = new Headers({ "content-length": String(body.length), ...(contentRange ? { "content-range": contentRange } : {}) });
  return { statusCode: 200, stream: new Response(body).body, headers, blob: { size: body.length } } as never;
}

describe("uploads of audio and video", () => {
  it("allows larger media files than other files (MAX_MEDIA_UPLOAD_MB)", async () => {
    const a = await auth(alice);
    const size = 150 * 1024 * 1024;
    const video = await request(app).post("/api/v1/uploads/token").set("Authorization", a).send({ filename: "talk.mp4", contentType: "video/mp4", sizeBytes: size });
    expect(video.status).toBe(201);
    expect(video.body.contentType).toBe("video/mp4");
    const pdf = await request(app).post("/api/v1/uploads/token").set("Authorization", a).send({ filename: "big.pdf", contentType: "application/pdf", sizeBytes: size });
    expect(pdf.status).toBe(413);
  });

  it("registers an M4A upload as audio", async () => {
    const pathname = `users/${alice}/uploads/${new Types.ObjectId()}/memo.m4a`;
    vi.mocked(head).mockResolvedValueOnce({ url: `https://blob.test/${pathname}`, pathname, size: 900, contentType: "audio/mp4" } as never);
    const res = await request(app).post("/api/v1/documents").set("Authorization", await auth(alice)).send({ pathname, filename: "memo.m4a" });
    expect(res.status).toBe(201);
    expect(res.body.document).toMatchObject({ kind: "audio", mimeType: "audio/mp4" });
  });
});

describe("player URLs", () => {
  it("gives the owner a short-lived same-origin URL for a document; others get 404", async () => {
    const doc = await videoDoc(alice);
    const res = await request(app).post(`/api/v1/documents/${doc.id}/url`).set("Authorization", await auth(alice));
    expect(res.status).toBe(200);
    const body = MediaUrlResponseSchema.parse(res.body);
    expect(body).toMatchObject({ kind: "video", mimeType: "video/mp4" });
    expect(body.url).toMatch(/^\/api\/v1\/play\/[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(JSON.stringify(res.body)).not.toContain("users/");
    const left = new Date(body.expiresAt).getTime() - Date.now();
    expect(left).toBeGreaterThan(4 * 60_000);
    expect(left).toBeLessThanOrEqual(5 * 60_000);

    expect((await request(app).post(`/api/v1/documents/${doc.id}/url`).set("Authorization", await auth(bob))).status).toBe(404);
    expect((await request(app).post(`/api/v1/documents/${doc.id}/url`)).status).toBe(401);
  });

  it("refuses documents that aren't audio or video", async () => {
    const doc = await videoDoc(alice, { kind: "pdf", mimeType: "application/pdf", filename: "a.pdf" });
    expect((await request(app).post(`/api/v1/documents/${doc.id}/url`).set("Authorization", await auth(alice))).status).toBe(404);
  });

  it("gives a segment's URL with its start and end", async () => {
    const doc = await videoDoc(alice);
    const chunk = await Chunk.create({ userId: alice, documentId: doc._id, modality: "video", index: 1, text: "Speech", startSec: 60, endSec: 130 });
    const res = await request(app).post(`/api/v1/media/${chunk.id}/url`).set("Authorization", await auth(alice));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ startSec: 60, endSec: 130, kind: "video" });
    expect((await request(app).post(`/api/v1/media/${chunk.id}/url`).set("Authorization", await auth(bob))).status).toBe(404);

    const text = await Chunk.create({ userId: alice, documentId: doc._id, modality: "text", index: 2, text: "x" });
    expect((await request(app).post(`/api/v1/media/${text.id}/url`).set("Authorization", await auth(alice))).status).toBe(404);
  });
});

describe("GET /play/:token", () => {
  it("streams the playback copy, passing a Range through as 206", async () => {
    const doc = await videoDoc(alice);
    const { url } = MediaUrlResponseSchema.parse((await request(app).post(`/api/v1/documents/${doc.id}/url`).set("Authorization", await auth(alice))).body);
    vi.mocked(get).mockResolvedValueOnce(blobPart("abcd", "bytes 0-3/5000000"));

    const res = await request(app).get(url).set("Range", "bytes=0-3");
    expect(res.status).toBe(206);
    expect(res.headers["content-range"]).toBe("bytes 0-3/5000000");
    expect(res.headers["accept-ranges"]).toBe("bytes");
    expect(res.headers["content-type"]).toBe("video/mp4");
    expect(res.headers["cache-control"]).toMatch(/^private/);
    expect(res.body.toString()).toBe("abcd");
    expect(get).toHaveBeenCalledWith(doc.playbackPathname, expect.objectContaining({ access: "private", headers: { range: "bytes=0-3" } }));
  });

  it("sends the whole file without a Range, and the original when there is no playback copy", async () => {
    const doc = await videoDoc(alice, { playbackPathname: undefined, playbackMimeType: undefined });
    const { url } = MediaUrlResponseSchema.parse((await request(app).post(`/api/v1/documents/${doc.id}/url`).set("Authorization", await auth(alice))).body);
    vi.mocked(get).mockResolvedValueOnce(blobPart("whole"));
    const res = await request(app).get(url).buffer(true).parse((r, cb) => {
      let data = "";
      r.on("data", (c: Buffer) => (data += c.toString()));
      r.on("end", () => cb(null, data));
    });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("video/quicktime");
    expect(res.body).toBe("whole");
    expect(get).toHaveBeenCalledWith(doc.blobPathname, { access: "private" });
  });

  it("rejects bad or expired tokens, and documents being deleted", async () => {
    expect((await request(app).get("/api/v1/play/not-a-token")).status).toBe(401);
    // An access token is not a media token.
    expect((await request(app).get(`/api/v1/play/${(await auth(alice)).slice(7)}`)).status).toBe(401);

    const doc = await videoDoc(alice);
    const { token } = await signMediaToken(alice, doc.id);
    await DocumentModel.updateOne({ _id: doc._id }, { $set: { status: "deleting" } });
    expect((await request(app).get(`/api/v1/play/${token}`)).status).toBe(404);

    // A token for someone else's document (as if forged with the right key for the wrong user) finds nothing.
    const bobs = await videoDoc(bob);
    const { token: wrong } = await signMediaToken(alice, bobs.id);
    expect((await request(app).get(`/api/v1/play/${wrong}`)).status).toBe(404);
    expect(get).not.toHaveBeenCalled();
  });

  it("expires after five minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { token } = await signMediaToken(alice, new Types.ObjectId().toString());
      expect(await verifyMediaToken(token)).not.toBeNull();
      vi.setSystemTime(Date.now() + 5 * 60_000 + 1000);
      expect(await verifyMediaToken(token)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("segment helpers", () => {
  it("formats timestamps", () => {
    expect(formatTimestamp(0)).toBe("00:00");
    expect(formatTimestamp(75.9)).toBe("01:15");
    expect(formatTimestamp(3725)).toBe("1:02:05");
  });

  it("titles segments with their time span", () => {
    expect(sourceTitle({ filename: "talk.mp4", modality: "video", startSec: 180, endSec: 240 })).toBe("talk.mp4, video 03:00–04:00");
    expect(sourceTitle({ filename: "memo.m4a", modality: "audio", startSec: 0 })).toBe("memo.m4a, audio 00:00");
  });

  it("builds a segment's text version, never empty", () => {
    expect(segmentText("video", { transcript: "Hello all.", visual: "A speaker at a lectern." }, "x")).toBe(
      "Speech:\nHello all.\n\nOn screen: A speaker at a lectern.",
    );
    expect(segmentText("audio", { transcript: "Hi.", visual: "" }, "x")).toBe("Hi.");
    expect(segmentText("audio", { transcript: "", visual: "" }, "memo.m4a at 01:00")).toBe("No speech in memo.m4a at 01:00.");
  });

  it("covers a recording exactly with its segments", () => {
    const bounds = segmentBounds(3605.5);
    expect(bounds[0]!.startSec).toBe(0);
    expect(bounds.at(-1)!.endSec).toBe(3605.5);
    for (let i = 1; i < bounds.length; i++) expect(bounds[i]!.startSec).toBe(bounds[i - 1]!.endSec);
    expect(Math.max(...bounds.map((b) => b.endSec - b.startSec))).toBeLessThanOrEqual(75);
  });
});
