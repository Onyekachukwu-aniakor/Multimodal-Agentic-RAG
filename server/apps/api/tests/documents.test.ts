import { Types } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentModel } from "@mrag/core";
import { ApiErrorSchema, DocumentListResponseSchema, DocumentResponseSchema, UploadTokenResponseSchema } from "@mrag/shared";
import { signAccessToken } from "../src/auth/tokens.js";
import { createApp } from "../src/createApp.js";
import { inngest } from "../src/jobs/client.js";
import { startTestDb } from "./helpers/db.js";

// Vercel Blob is mocked: no network calls in tests.
vi.mock("@vercel/blob", () => ({
  head: vi.fn(async (pathname: string) => ({
    url: `https://blob.test/${pathname}`,
    pathname,
    size: 1234,
    contentType: "application/pdf",
    downloadUrl: "",
    contentDisposition: "",
    cacheControl: "",
    uploadedAt: new Date(),
    etag: "x",
  })),
  get: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
  list: vi.fn(async () => ({ blobs: [], hasMore: false })),
}));
vi.mock("@vercel/blob/client", () => ({
  generateClientTokenFromReadWriteToken: vi.fn(async () => "client-token"),
}));

const app = createApp();
const send = vi.spyOn(inngest, "send").mockResolvedValue({ ids: ["evt"] } as never);
let stop: () => Promise<void>;

const alice = new Types.ObjectId().toString();
const bob = new Types.ObjectId().toString();
const auth = async (userId: string) => `Bearer ${await signAccessToken({ sub: userId, role: "user" })}`;

beforeAll(async () => {
  stop = await startTestDb("documents-test");
  await DocumentModel.init();
}, 120_000);
afterAll(async () => stop?.());
beforeEach(async () => {
  await DocumentModel.deleteMany({});
  send.mockClear();
});

async function createDoc(userId: string, filename = "report.pdf") {
  const res = await request(app)
    .post("/api/v1/documents")
    .set("Authorization", await auth(userId))
    .send({ pathname: `users/${userId}/uploads/${new Types.ObjectId()}/${filename}`, filename });
  return res;
}

describe("POST /uploads/token", () => {
  it("requires a signed-in user", async () => {
    expect((await request(app).post("/api/v1/uploads/token").send({})).status).toBe(401);
  });

  it("issues a token for a path under the user's own prefix", async () => {
    const res = await request(app)
      .post("/api/v1/uploads/token")
      .set("Authorization", await auth(alice))
      .send({ filename: "../../evil name.pdf", contentType: "application/pdf", sizeBytes: 1000 });
    expect(res.status).toBe(201);
    const body = UploadTokenResponseSchema.parse(res.body);
    expect(body.pathname.startsWith(`users/${alice}/uploads/`)).toBe(true);
    expect(body.pathname).not.toContain("..");
    expect(body.access).toBe("private");
  });

  it("rejects unsupported types and oversized files", async () => {
    const a = await auth(alice);
    const mp3 = await request(app).post("/api/v1/uploads/token").set("Authorization", a).send({ filename: "a.mp3", contentType: "audio/mpeg", sizeBytes: 10 });
    expect(mp3.status).toBe(400);
    const big = await request(app).post("/api/v1/uploads/token").set("Authorization", a).send({ filename: "a.pdf", contentType: "application/pdf", sizeBytes: 10 ** 12 });
    expect(big.status).toBe(413);
  });
});

describe("documents", () => {
  it("registers an upload, hides the blob URL and starts ingestion", async () => {
    const res = await createDoc(alice);
    expect(res.status).toBe(201);
    const { document } = DocumentResponseSchema.parse(res.body);
    expect(document).toMatchObject({ kind: "pdf", status: "uploaded", sizeBytes: 1234 });
    expect(JSON.stringify(res.body)).not.toContain("blob.test");
    expect(send).toHaveBeenCalledWith({ name: "document/ingest.requested", data: { documentId: document.id, userId: alice } });
  });

  it("refuses to register someone else's upload path", async () => {
    const res = await request(app)
      .post("/api/v1/documents")
      .set("Authorization", await auth(alice))
      .send({ pathname: `users/${bob}/uploads/x/report.pdf`, filename: "report.pdf" });
    expect(res.status).toBe(403);
    expect(send).not.toHaveBeenCalled();
  });

  it("refuses to register the same upload twice", async () => {
    const a = await auth(alice);
    const pathname = `users/${alice}/uploads/same/report.pdf`;
    await request(app).post("/api/v1/documents").set("Authorization", a).send({ pathname, filename: "report.pdf" });
    const again = await request(app).post("/api/v1/documents").set("Authorization", a).send({ pathname, filename: "report.pdf" });
    expect(again.status).toBe(409);
  });

  it("lists and returns only the user's own documents", async () => {
    await createDoc(alice, "a.pdf");
    const bobs = DocumentResponseSchema.parse((await createDoc(bob, "b.pdf")).body).document;

    const list = DocumentListResponseSchema.parse((await request(app).get("/api/v1/documents").set("Authorization", await auth(alice))).body);
    expect(list.documents.map((d) => d.filename)).toEqual(["a.pdf"]);

    const peek = await request(app).get(`/api/v1/documents/${bobs.id}`).set("Authorization", await auth(alice));
    expect(peek.status).toBe(404);
    const file = await request(app).get(`/api/v1/documents/${bobs.id}/file`).set("Authorization", await auth(alice));
    expect(file.status).toBe(404);
  });

  it("returns 404 (not 500) for malformed ids", async () => {
    const res = await request(app).get("/api/v1/documents/not-an-id").set("Authorization", await auth(alice));
    expect(res.status).toBe(404);
    expect(ApiErrorSchema.parse(res.body).error.code).toBe("NOT_FOUND");
  });

  it("deletes: hides the document at once and queues cleanup", async () => {
    const { document } = DocumentResponseSchema.parse((await createDoc(alice)).body);
    send.mockClear();
    const a = await auth(alice);
    const del = await request(app).delete(`/api/v1/documents/${document.id}`).set("Authorization", a);
    expect(del.status).toBe(202);
    expect(send).toHaveBeenCalledWith({ name: "document/delete.requested", data: { documentId: document.id, userId: alice } });
    const list = DocumentListResponseSchema.parse((await request(app).get("/api/v1/documents").set("Authorization", a)).body);
    expect(list.documents).toHaveLength(0);
    expect((await request(app).delete(`/api/v1/documents/${document.id}`).set("Authorization", await auth(bob))).status).toBe(404);
  });
});
