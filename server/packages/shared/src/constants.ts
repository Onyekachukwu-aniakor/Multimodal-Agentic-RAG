/** Fixed for the whole project. Changing it means a new vector index and re-embedding everything. */
export const EMBEDDING_DIMENSIONS = 1536;

export const DOCUMENT_KINDS = ["text", "pdf", "image", "audio", "video"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const CHUNK_MODALITIES = ["text", "image", "pdf_page", "audio", "video"] as const;
export type ChunkModality = (typeof CHUNK_MODALITIES)[number];
