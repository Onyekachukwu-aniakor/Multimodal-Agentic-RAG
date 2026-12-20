import { Types } from "mongoose";
import { describe, expect, it } from "vitest";
import { buildVectorSearchPipeline } from "../src/services/retrieval.js";

const userId = new Types.ObjectId().toString();
const queryVector = Array.from({ length: 1536 }, () => 0.01);
const stage = (p: ReturnType<typeof buildVectorSearchPipeline>) =>
  (p[0] as unknown as { $vectorSearch: { filter: Record<string, unknown>; limit: number; index: string } }).$vectorSearch;

describe("buildVectorSearchPipeline", () => {
  it("always filters on the user's id", () => {
    const vs = stage(buildVectorSearchPipeline({ userId, queryVector }));
    expect(vs.index).toBe("chunk_vector");
    expect(String(vs.filter.userId)).toBe(userId);
    expect(vs.filter.userId).toBeInstanceOf(Types.ObjectId);
  });

  it("adds modality and document filters alongside userId", () => {
    const doc = new Types.ObjectId().toString();
    const vs = stage(buildVectorSearchPipeline({ userId, queryVector, modalities: ["pdf_page"], documentIds: [doc] }));
    expect(vs.filter).toMatchObject({ modality: { $in: ["pdf_page"] } });
    expect(String((vs.filter.documentId as { $in: Types.ObjectId[] }).$in[0])).toBe(doc);
    expect(String(vs.filter.userId)).toBe(userId);
  });

  it("refuses to build a query without a valid userId", () => {
    expect(() => buildVectorSearchPipeline({ userId: "", queryVector })).toThrow();
    expect(() => buildVectorSearchPipeline({ userId: "not-an-id", queryVector })).toThrow();
  });

  it("clamps the limit", () => {
    expect(stage(buildVectorSearchPipeline({ userId, queryVector, limit: 1000 })).limit).toBe(50);
  });
});
