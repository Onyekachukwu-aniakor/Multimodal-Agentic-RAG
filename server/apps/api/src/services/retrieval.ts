import { Types, type PipelineStage } from "mongoose";
import type { ChunkModality } from "@mrag/shared";
import { Chunk } from "@mrag/core";

export const VECTOR_INDEX = "chunk_vector";
export const TEXT_INDEX = "chunk_text";

export type VectorSearchParams = {
  /** Required: results are always limited to this user's chunks. */
  userId: string;
  queryVector: number[];
  limit?: number;
  modalities?: ChunkModality[];
  documentIds?: string[];
  /** Chunks to leave out (e.g. the image a search_by_image call started from). */
  excludeChunkIds?: string[];
};

export type ScoredChunk = {
  _id: Types.ObjectId;
  documentId: Types.ObjectId;
  modality: ChunkModality;
  text: string;
  page?: number;
  startSec?: number;
  endSec?: number;
  mediaUrl?: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  score: number;
};

/**
 * Builds the $vectorSearch pipeline. The userId filter is always included
 * (tenant isolation); userId is a filter field in the vector index.
 */
export function buildVectorSearchPipeline(p: VectorSearchParams): PipelineStage[] {
  if (!Types.ObjectId.isValid(p.userId)) throw new Error("vectorSearch needs a valid userId");
  const limit = Math.min(Math.max(p.limit ?? 8, 1), 50);
  const filter: Record<string, unknown> = { userId: new Types.ObjectId(p.userId) };
  if (p.modalities?.length) filter.modality = { $in: p.modalities };
  if (p.documentIds?.length) filter.documentId = { $in: p.documentIds.map((id) => new Types.ObjectId(id)) };
  if (p.excludeChunkIds?.length) filter._id = { $nin: p.excludeChunkIds.map((id) => new Types.ObjectId(id)) };

  return [
    {
      $vectorSearch: {
        index: VECTOR_INDEX,
        path: "embedding",
        queryVector: p.queryVector,
        numCandidates: limit * 20,
        limit,
        filter,
      },
    } as PipelineStage,
    {
      $project: {
        documentId: 1,
        modality: 1,
        text: 1,
        page: 1,
        startSec: 1,
        endSec: 1,
        mediaUrl: 1,
        imageUrl: 1,
        thumbnailUrl: 1,
        score: { $meta: "vectorSearchScore" },
      },
    },
  ];
}

export async function vectorSearch(p: VectorSearchParams): Promise<ScoredChunk[]> {
  return Chunk.aggregate<ScoredChunk>(buildVectorSearchPipeline(p));
}
