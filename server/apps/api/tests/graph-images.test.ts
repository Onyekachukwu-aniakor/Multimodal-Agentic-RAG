import { Types } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Chunk, DocumentModel } from "@mrag/core";
import { getTranscript, runAgent } from "../src/graph/builder.js";
import { latestCheckpointId } from "../src/graph/checkpointer.js";
import { countImages, hydrateImages, imageRef } from "../src/graph/images.js";
import { parseImageRef, toToolCall } from "../src/graph/nodes.js";
import { MAX_RESULT_IMAGES } from "../src/graph/state.js";
import { startTestDb } from "./helpers/db.js";

// No network: model calls, Gemini, Blob and $vectorSearch are mocked.
const m = vi.hoisted(() => ({
  callAgent: vi.fn(),
  gradeChunks: vi.fn(),
  rewriteQuery: vi.fn(),
  checkAnswer: vi.fn(),
  vectorSearch: vi.fn(),
  readBlob: vi.fn(),
  copyBlob: vi.fn(),
  embedImage: vi.fn(),
}));
vi.mock("../src/graph/llm.js", () => ({
  callAgent: m.callAgent,
  gradeChunks: m.gradeChunks,
  rewriteQuery: m.rewriteQuery,
  checkAnswer: m.checkAnswer,
}));
vi.mock("../src/services/retrieval.js", () => ({ vectorSearch: m.vectorSearch }));
vi.mock("../src/services/blobStore.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readBlob: m.readBlob,
  copyBlob: m.copyBlob,
}));
vi.mock("@mrag/core", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  embedText: vi.fn(async () => [0.1]),
  embedImage: m.embedImage,
}));

let stop: () => Promise<void>;
const userId = new Types.ObjectId().toString();
const tid = () => new Types.ObjectId().toString();
let docId: Types.ObjectId;

beforeAll(async () => {
  stop = await startTestDb("graph-images-test");
}, 120_000);
afterAll(async () => stop?.());
beforeEach(async () => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.gradeChunks.mockImplementation(async (_q: string, _query: string, passages: unknown[]) => passages.map((_, i) => i));
  m.checkAnswer.mockResolvedValue({ ok: true, problem: "" });
  m.vectorSearch.mockResolvedValue([]);
  m.readBlob.mockImplementation(async (p: string) => Buffer.from(`bytes of ${p}`));
  m.copyBlob.mockResolvedValue({});
  m.embedImage.mockResolvedValue([0.7]);
  vi.spyOn(console, "error").mockImplementation(() => {});
  await DocumentModel.deleteMany({});
  await Chunk.deleteMany({});
  docId = (
    await DocumentModel.create({
      userId,
      filename: "cat.png",
      mimeType: "image/png",
      kind: "image",
      blobUrl: "https://blob.test/x",
      blobPathname: `users/${userId}/uploads/${new Types.ObjectId()}/cat.png`,
      sizeBytes: 10,
      status: "ready",
    })
  )._id;
});

const prefix = () => `users/${userId}/docs/${docId}/`;
const imageChunk = (text: string, extra: object = {}) => ({
  _id: new Types.ObjectId(),
  documentId: docId,
  modality: "image",
  text,
  score: 0.8,
  mediaUrl: `${prefix()}image.jpg`,
  imageUrl: `${prefix()}image.jpg`,
  thumbnailUrl: `${prefix()}thumb.webp`,
  ...extra,
});
const tool = (id: string, name: string, input: object) => ({ content: [{ type: "tool_use", id, name, input }], stopReason: "tool_use" });
const answer = (text: string, cite?: number) => ({
  content: [
    {
      type: "text",
      text,
      citations: cite == null ? null : [{ type: "search_result_location", search_result_index: cite }],
    },
  ],
  stopReason: "end_turn",
});
type Block = { type: string; text?: string; title?: string; is_error?: boolean; content?: unknown; source?: { data: string } };
const sentMessages = (call = -1) => m.callAgent.mock.calls.at(call)![0] as { role: string; content: Block[] | string }[];
const attachment = (threadId: string) => {
  const id = crypto.randomUUID();
  return { id, pathname: `users/${userId}/threads/${threadId}/attachments/${id}.jpg` };
};

describe("image references in the agent history", () => {
  it("are filled in with the blob's bytes for the call, inside tool results too; the history keeps references", async () => {
    const history = [
      { role: "user" as const, content: [{ type: "text" as const, text: "image_1:" }, imageRef("a/1.jpg")] },
      { role: "assistant" as const, content: [{ type: "text" as const, text: "ok" }] },
      { role: "user" as const, content: [{ type: "tool_result" as const, tool_use_id: "t", content: [imageRef("a/2.jpg")] }] },
    ];
    expect(countImages(history)).toBe(2);
    const sent = await hydrateImages(history);
    const first = (sent[0]!.content as Block[])[1]!;
    expect(first.source!.data).toBe(Buffer.from("bytes of a/1.jpg").toString("base64"));
    const inner = ((sent[2]!.content as Block[])[0]!.content as Block[])[0]!;
    expect(inner.source!.data).toBe(Buffer.from("bytes of a/2.jpg").toString("base64"));
    expect((history[0]!.content[1] as Block).source!.data).toBe("blob:a/1.jpg");
  });

  it("parses image refs: labels and chunk ids, in any of the forms the agent sees", () => {
    const id = new Types.ObjectId().toString();
    expect(parseImageRef("image_02")).toBe("image_2");
    expect(parseImageRef(id)).toBe(id);
    expect(parseImageRef(`chunk:${id}`)).toBe(id);
    expect(parseImageRef(`document:${new Types.ObjectId()}#chunk:${id.toUpperCase()}`)).toBe(id);
    expect(parseImageRef("cat")).toBeNull();
    expect(toToolCall({ id: "t", name: "search_by_image", input: { image: "x" } }).error).toMatch(/label/);
    expect(toToolCall({ id: "t", name: "search_by_image", input: { image: "image_1" } })).toMatchObject({ kind: "image", image: "image_1" });
  });
});

describe("agent graph with images", () => {
  it("puts attached images in the user turn as labelled references, numbered across the thread", async () => {
    const threadId = tid();
    const first = attachment(threadId);
    m.callAgent.mockResolvedValueOnce(answer("A cat on a sofa."));
    await runAgent({ threadId, userId, question: "What is this?", images: [first] });

    const sent = sentMessages()[0]!.content as Block[];
    expect(sent.map((b) => b.type)).toEqual(["text", "image", "text"]);
    expect(sent[0]!.text).toBe("image_1:");
    expect(sent[1]!.source!.data).toBe(Buffer.from(`bytes of ${first.pathname}`).toString("base64")); // hydrated for the call
    expect(m.checkAnswer.mock.calls[0]![4].attached).toHaveLength(1); // the checker sees the attachment

    const second = attachment(threadId);
    m.callAgent.mockResolvedValueOnce(answer("Also a cat."));
    const cp = await latestCheckpointId(threadId);
    await runAgent({ threadId, fromCheckpointId: cp, userId, question: "And this one?", images: [second] });
    const turn = sentMessages().at(-1)!.content as Block[];
    expect(turn[0]!.text).toBe("image_2:");

    // A later question without images adds none (run inputs don't carry over).
    m.callAgent.mockResolvedValueOnce(answer("Yes."));
    const out = await runAgent({ threadId, fromCheckpointId: await latestCheckpointId(threadId), userId, question: "Thanks" });
    expect(sentMessages().at(-1)!.content).toBe("Thanks");

    const transcript = await getTranscript(threadId, await latestCheckpointId(threadId));
    expect(transcript.filter((t) => t.role === "user").map((t) => t.images)).toEqual([[{ id: first.id }], [{ id: second.id }], undefined]);
    expect(out.answer).toBe("Yes.");
  });

  it("sends an image result's picture after the tool results, labelled and copied under the thread; grades with its thumbnail", async () => {
    const threadId = tid();
    const cat = imageChunk("A tabby cat asleep on a red sofa.");
    m.vectorSearch.mockResolvedValueOnce([cat]);
    m.callAgent.mockResolvedValueOnce(tool("t1", "search_knowledge", { query: "cat" })).mockResolvedValueOnce(answer("A tabby cat.", 0));

    const out = await runAgent({ threadId, userId, question: "Do I have a cat photo?" });
    const copy = `users/${userId}/threads/${threadId}/context/${cat._id}.jpg`;
    expect(m.copyBlob).toHaveBeenCalledWith(`${prefix()}image.jpg`, copy, "image/jpeg");

    // A tool result with search_result blocks may hold nothing else: the picture follows it in the same turn.
    const turn = sentMessages()[2]!.content as Block[];
    expect(turn.map((b) => b.type)).toEqual(["tool_result", "text", "image"]);
    const blocks = turn[0]!.content as Block[];
    expect(blocks.map((b) => [b.type, b.title])).toEqual([["search_result", "cat.png (image)"]]);
    expect(turn[1]!.text).toBe(`Picture of the search result "cat.png (image)" (document:${docId}#chunk:${cat._id}):`);
    expect(turn[2]!.source!.data).toBe(Buffer.from(`bytes of ${copy}`).toString("base64"));

    const graded = m.gradeChunks.mock.calls[0]![2] as { image?: { mediaType: string } }[];
    expect(graded[0]!.image?.mediaType).toBe("image/webp");
    // Sources expose API paths only, never blob pathnames.
    expect(out.sources[0]).toMatchObject({ thumbnailUrl: `/media/${cat._id}/thumbnail`, mediaUrl: `/media/${cat._id}` });
    expect(JSON.stringify(out.sources)).not.toContain("users/");
    // The checker sees the cited source's picture.
    expect([...m.checkAnswer.mock.calls[0]![4].sources.keys()]).toEqual([1]);
  });

  it(`sends at most ${MAX_RESULT_IMAGES} pictures per search; the rest go as text`, async () => {
    m.vectorSearch.mockResolvedValueOnce([1, 2, 3, 4].map((i) => imageChunk(`Picture ${i}.`)));
    m.callAgent.mockResolvedValueOnce(tool("t1", "search_knowledge", { query: "pictures" })).mockResolvedValueOnce(answer("Four."));
    await runAgent({ threadId: tid(), userId, question: "Pictures?" });
    const turn = sentMessages()[2]!.content as Block[];
    expect((turn[0]!.content as Block[]).filter((b) => b.type === "search_result")).toHaveLength(4);
    expect(turn.filter((b) => b.type === "image")).toHaveLength(MAX_RESULT_IMAGES);
  });

  it("search_by_image with an attachment embeds that image; an unknown label is an error for the agent", async () => {
    const threadId = tid();
    const att = attachment(threadId);
    m.vectorSearch.mockResolvedValueOnce([imageChunk("A similar cat.")]);
    m.callAgent
      .mockResolvedValueOnce({
        content: [
          { type: "tool_use", id: "t1", name: "search_by_image", input: { image: "image_1" } },
          { type: "tool_use", id: "t2", name: "search_by_image", input: { image: "image_9" } },
        ],
        stopReason: "tool_use",
      })
      .mockResolvedValueOnce(answer("Found one.", 0));
    await runAgent({ threadId, userId, question: "Find photos like this", images: [att] });

    expect(m.embedImage).toHaveBeenCalledWith(Buffer.from(`bytes of ${att.pathname}`), "image/jpeg");
    expect(m.vectorSearch).toHaveBeenCalledTimes(1);
    expect(m.vectorSearch).toHaveBeenCalledWith(expect.objectContaining({ userId, queryVector: [0.7] }));
    // The grader is shown the query image.
    expect(m.gradeChunks.mock.calls[0]![3]).toMatchObject({ mediaType: "image/jpeg" });
    const [ok, bad] = sentMessages()[2]!.content as Block[];
    expect((ok!.content as Block[])[0]!.type).toBe("search_result");
    expect(bad).toMatchObject({ is_error: true, content: "There is no image_9 in this conversation." });
  });

  it("search_by_image with a chunk id reuses its stored embedding, leaves it out, and doesn't rewrite", async () => {
    const source = await Chunk.create({
      userId,
      documentId: docId,
      modality: "image",
      index: 0,
      text: "A cat.",
      embedding: [0.3, 0.4],
      thumbnailUrl: `${prefix()}thumb.webp`,
    });
    m.callAgent
      .mockResolvedValueOnce(tool("t1", "search_by_image", { image: `chunk:${source._id}` }))
      .mockResolvedValueOnce(answer("Nothing else like it."));
    await runAgent({ threadId: tid(), userId, question: "Any more like that one?" });

    expect(m.embedImage).not.toHaveBeenCalled();
    expect(m.vectorSearch).toHaveBeenCalledWith(
      expect.objectContaining({ queryVector: [0.3, 0.4], excludeChunkIds: [source._id.toString()] }),
    );
    expect(m.rewriteQuery).not.toHaveBeenCalled();
    const [result] = sentMessages()[2]!.content as Block[];
    expect(result!.content).toMatch(/^No relevant passages found/);

    // Another user's chunk id is not found.
    m.callAgent
      .mockResolvedValueOnce(tool("t1", "search_by_image", { image: source._id.toString() }))
      .mockResolvedValueOnce(answer("Can't."));
    await runAgent({ threadId: tid(), userId: new Types.ObjectId().toString(), question: "Like that?" });
    expect((sentMessages()[2]!.content as Block[])[0]).toMatchObject({ is_error: true });
  });
});
