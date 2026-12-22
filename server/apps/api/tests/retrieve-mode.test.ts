import { Types } from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentModel } from "@mrag/core";
import { retrieveByVector, retrieveContext } from "../src/services/chatService.js";
import { startTestDb } from "./helpers/db.js";

// Which search runs for each mode; the searches themselves need Atlas, so they are mocked.
const m = vi.hoisted(() => ({ vectorSearch: vi.fn(), hybridSearch: vi.fn() }));
vi.mock("../src/services/retrieval.js", () => ({ vectorSearch: m.vectorSearch, hybridSearch: m.hybridSearch }));
vi.mock("@mrag/core", async (importOriginal) => ({ ...(await importOriginal<object>()), embedText: vi.fn(async () => [0.25]) }));

let stop: () => Promise<void>;
const userId = new Types.ObjectId().toString();
let hit: Record<string, unknown>;

beforeAll(async () => {
  stop = await startTestDb("retrieve-mode-test");
  const doc = await DocumentModel.create({
    userId,
    filename: "handbook.md",
    kind: "text",
    mimeType: "text/markdown",
    sizeBytes: 10,
    blobUrl: "https://example.invalid/handbook.md",
    blobPathname: `users/${userId}/docs/x/handbook.md`,
    status: "ready",
  });
  hit = { _id: new Types.ObjectId(), documentId: doc._id, modality: "text", text: "Office days are Tuesday and Thursday.", score: 0.03 };
}, 120_000);
afterAll(async () => stop?.());
beforeEach(() => {
  m.vectorSearch.mockReset().mockResolvedValue([hit]);
  m.hybridSearch.mockReset().mockResolvedValue([hit]);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("retrieval mode", () => {
  it("hybrid mode sends the words and the vector to hybridSearch", async () => {
    vi.stubEnv("RETRIEVAL_MODE", "hybrid");
    const found = await retrieveContext(userId, "office days", { modalities: ["text"] });
    expect(m.hybridSearch).toHaveBeenCalledWith(expect.objectContaining({ userId, query: "office days", queryVector: [0.25], limit: 8, modalities: ["text"] }));
    expect(m.vectorSearch).not.toHaveBeenCalled();
    expect(found).toMatchObject([{ filename: "handbook.md", text: "Office days are Tuesday and Thursday." }]);
  });

  it("vector mode and RETRIEVAL_TOP_K", async () => {
    vi.stubEnv("RETRIEVAL_MODE", "vector");
    vi.stubEnv("RETRIEVAL_TOP_K", "5");
    await retrieveContext(userId, "office days");
    expect(m.vectorSearch).toHaveBeenCalledWith(expect.objectContaining({ userId, queryVector: [0.25], limit: 5 }));
    expect(m.hybridSearch).not.toHaveBeenCalled();
  });

  it("image searches stay vector-only in hybrid mode", async () => {
    vi.stubEnv("RETRIEVAL_MODE", "hybrid");
    await retrieveByVector(userId, [0.9]);
    expect(m.vectorSearch).toHaveBeenCalledTimes(1);
    expect(m.hybridSearch).not.toHaveBeenCalled();
  });

  it("an empty document scope searches nothing", async () => {
    vi.stubEnv("RETRIEVAL_MODE", "hybrid");
    expect(await retrieveContext(userId, "office days", { documentIds: [] })).toEqual([]);
    expect(m.hybridSearch).not.toHaveBeenCalled();
  });
});
