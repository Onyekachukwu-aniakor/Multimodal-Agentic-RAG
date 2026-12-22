import { Types } from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ragSettings } from "../src/config.js";
import { buildTextSearchPipeline, fuseRankings, RRF_K, type ScoredChunk } from "../src/services/retrieval.js";
import { tracingEnabled } from "../src/services/tracing.js";

const userId = new Types.ObjectId().toString();
type SearchStage = { $search: { index: string; compound: { must: unknown[]; filter: Array<Record<string, { path: string; value: unknown }>> } } };

describe("buildTextSearchPipeline", () => {
  const search = (p: ReturnType<typeof buildTextSearchPipeline>) => (p[0] as unknown as SearchStage).$search;

  it("always filters on the user's id, on the full-text index", () => {
    const s = search(buildTextSearchPipeline({ userId, query: "door code 4492" }));
    expect(s.index).toBe("chunk_text");
    expect(s.compound.must).toEqual([{ text: { query: "door code 4492", path: "text" } }]);
    const byUser = s.compound.filter.find((f) => f.equals?.path === "userId");
    expect(byUser?.equals?.value).toBeInstanceOf(Types.ObjectId);
    expect(String(byUser?.equals?.value)).toBe(userId);
  });

  it("adds modality and document filters alongside userId", () => {
    const doc = new Types.ObjectId().toString();
    const s = search(buildTextSearchPipeline({ userId, query: "x", modalities: ["audio", "video"], documentIds: [doc] }));
    expect(s.compound.filter).toHaveLength(3);
    expect(s.compound.filter.find((f) => f.in?.path === "modality")?.in?.value).toEqual(["audio", "video"]);
    const docs = s.compound.filter.find((f) => f.in?.path === "documentId")?.in?.value as Types.ObjectId[];
    expect(String(docs[0])).toBe(doc);
  });

  it("skips chunks that aren't embedded yet, limits, and never returns the embedding", () => {
    const p = buildTextSearchPipeline({ userId, query: "x", limit: 1000 });
    expect(p[1]).toEqual({ $match: { embedding: { $exists: true } } });
    expect(p[2]).toEqual({ $limit: 50 });
    const project = (p[3] as { $project: Record<string, unknown> }).$project;
    expect(project.embedding).toBeUndefined();
    expect(project.score).toEqual({ $meta: "searchScore" });
  });

  it("refuses to build a query without a valid userId", () => {
    expect(() => buildTextSearchPipeline({ userId: "nope", query: "x" })).toThrow();
  });
});

describe("fuseRankings", () => {
  const chunk = (id: string, score = 0.5): ScoredChunk =>
    ({ _id: new Types.ObjectId(id.padStart(24, "0")), documentId: new Types.ObjectId(), modality: "text", text: id, score }) as ScoredChunk;

  it("ranks chunks found by both searches first", () => {
    const fused = fuseRankings([[chunk("a"), chunk("b"), chunk("c")], [chunk("c"), chunk("d")]], 10);
    expect(fused.map((c) => c.text)).toEqual(["c", "a", "b", "d"]);
    expect(fused[0]!.score).toBeCloseTo(1 / (RRF_K + 3) + 1 / (RRF_K + 1));
  });

  it("keeps the first list's order on ties and applies the limit", () => {
    const fused = fuseRankings([[chunk("a")], [chunk("b")]], 1);
    expect(fused.map((c) => c.text)).toEqual(["a"]);
  });

  it("handles empty lists", () => {
    expect(fuseRankings([[], []], 8)).toEqual([]);
    expect(fuseRankings([[chunk("a")], []], 8).map((c) => c.text)).toEqual(["a"]);
  });
});

describe("ragSettings", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("defaults to hybrid search, 8 chunks and low effort", () => {
    vi.stubEnv("RETRIEVAL_MODE", "");
    expect(ragSettings()).toEqual({ retrievalMode: "hybrid", topK: 8, agentEffort: "low", helperEffort: "low" });
  });

  it("reads overrides and ignores invalid values", () => {
    vi.stubEnv("RETRIEVAL_MODE", "Vector");
    vi.stubEnv("RETRIEVAL_TOP_K", "12");
    vi.stubEnv("AGENT_EFFORT", "medium");
    vi.stubEnv("HELPER_EFFORT", "extreme");
    expect(ragSettings()).toEqual({ retrievalMode: "vector", topK: 12, agentEffort: "medium", helperEffort: "low" });
    vi.stubEnv("RETRIEVAL_TOP_K", "500");
    expect(ragSettings().topK).toBe(20);
  });
});

describe("tracingEnabled", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("needs both the flag and an API key", () => {
    vi.stubEnv("LANGSMITH_TRACING", "true");
    vi.stubEnv("LANGSMITH_API_KEY", "");
    expect(tracingEnabled()).toBe(false);
    vi.stubEnv("LANGSMITH_API_KEY", "lsv2_test");
    expect(tracingEnabled()).toBe(true);
    vi.stubEnv("LANGSMITH_TRACING", "false");
    expect(tracingEnabled()).toBe(false);
  });
});
