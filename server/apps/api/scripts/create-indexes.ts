// Creates every index the app needs (safe to run again):
// - regular MongoDB indexes from the Mongoose schemas
// - Atlas Vector Search index on chunks.embedding (Mongoose doesn't manage these)
// - Atlas Search (full-text) index on chunks.text
import "../src/loadEnv.js";
import { Chunk, connectDb, disconnectDb, DocumentModel, Feedback, RateLimit, RefreshToken, Thread, Usage, User } from "@mrag/core";
import { getCheckpointer } from "../src/graph/checkpointer.js";
import { EMBEDDING_DIMENSIONS } from "@mrag/shared";
import { TEXT_INDEX, VECTOR_INDEX } from "../src/services/retrieval.js";

type SearchIndex = { name: string; type: "vectorSearch" | "search"; definition: Record<string, unknown> };

const SEARCH_INDEXES: SearchIndex[] = [
  {
    name: VECTOR_INDEX,
    type: "vectorSearch",
    definition: {
      fields: [
        { type: "vector", path: "embedding", numDimensions: EMBEDDING_DIMENSIONS, similarity: "cosine" },
        // Every $vectorSearch filters on userId (tenant isolation), so it must be a filter field.
        { type: "filter", path: "userId" },
        { type: "filter", path: "modality" },
        { type: "filter", path: "documentId" },
      ],
    },
  },
  {
    name: TEXT_INDEX,
    type: "search",
    definition: {
      mappings: {
        dynamic: false,
        fields: {
          text: { type: "string" },
          userId: { type: "objectId" },
          documentId: { type: "objectId" },
          modality: { type: "token" },
        },
      },
    },
  },
];

const conn = await connectDb();
for (const model of [User, RefreshToken, DocumentModel, Chunk, Thread, Feedback, RateLimit, Usage]) {
  await model.createCollection().catch(() => undefined); // exists already
  await model.syncIndexes();
  console.log(`✓ regular indexes: ${model.collection.collectionName}`);
}

// LangGraph checkpoint collections (MongoDBSaver.setup creates its lookup indexes).
await (await getCheckpointer()).setup();
console.log("✓ checkpoint indexes: checkpoints, checkpoint_writes");

const chunks = conn.connection.db!.collection(Chunk.collection.collectionName);
const existing = (await chunks.listSearchIndexes().toArray()) as Array<{ name: string; latestDefinition?: unknown }>;
for (const idx of SEARCH_INDEXES) {
  const found = existing.find((e) => e.name === idx.name);
  if (!found) {
    await chunks.createSearchIndex({ name: idx.name, type: idx.type, definition: idx.definition });
    console.log(`+ created ${idx.type} index "${idx.name}"`);
  } else {
    await chunks.updateSearchIndex(idx.name, idx.definition);
    console.log(`~ updated ${idx.type} index "${idx.name}"`);
  }
}

// Atlas builds search indexes in the background; wait until they can be queried.
const deadline = Date.now() + 5 * 60_000;
for (;;) {
  const list = (await chunks.listSearchIndexes().toArray()) as Array<{ name: string; status?: string; queryable?: boolean }>;
  const states = SEARCH_INDEXES.map((i) => list.find((l) => l.name === i.name));
  console.log(`  status: ${states.map((s) => `${s?.name}=${s?.status}${s?.queryable ? " (queryable)" : ""}`).join(", ")}`);
  if (states.every((s) => s?.queryable && s.status === "READY")) break;
  if (Date.now() > deadline) {
    console.log("Still building after 5 minutes; they'll finish in the background.");
    break;
  }
  await new Promise((r) => setTimeout(r, 10_000));
}
await disconnectDb();
