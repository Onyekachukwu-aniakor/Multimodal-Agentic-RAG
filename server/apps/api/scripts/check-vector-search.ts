// Phase 2 check: $vectorSearch with the userId filter never returns another user's chunks.
// Creates two throwaway users with near-identical content, searches as each, then cleans up.
import "../src/loadEnv.js";
import { Types } from "mongoose";
import { Chunk, connectDb, disconnectDb, DocumentModel, embedMany, embedText, User } from "@mrag/core";
import { vectorSearch } from "../src/services/retrieval.js";

await connectDb();
const tag = `vscheck-${Date.now()}`;
const users = await User.create([
  { email: `${tag}-a@example.com`, name: "Check A", passwordHash: "x" },
  { email: `${tag}-b@example.com`, name: "Check B", passwordHash: "x" },
]);
const [a, b] = users as [(typeof users)[number], (typeof users)[number]];

const texts = {
  a: "Alpha Corp's secret launch code is ORANGE-SUNRISE. The rocket launches from pad 39A.",
  b: "Beta Inc's secret launch code is PURPLE-MOON. The rocket launches from pad 40.",
};
const [va, vb] = await embedMany([{ text: texts.a }, { text: texts.b }]);

try {
  for (const [user, text, vec] of [[a, texts.a, va], [b, texts.b, vb]] as const) {
    const doc = await DocumentModel.create({
      userId: user._id, filename: `${tag}.txt`, mimeType: "text/plain", kind: "text",
      blobUrl: "check://none", blobPathname: `check/${user._id}/${tag}.txt`, sizeBytes: text.length, status: "ready",
    });
    await Chunk.create({ userId: user._id, documentId: doc._id, modality: "text", index: 0, text, embedding: vec });
  }

  const query = await embedText("What is the secret rocket launch code?");
  // The vector index updates asynchronously; wait until both new chunks are searchable.
  let resultsA: Awaited<ReturnType<typeof vectorSearch>> = [];
  let resultsB: typeof resultsA = [];
  for (let i = 0; i < 30; i++) {
    [resultsA, resultsB] = await Promise.all([
      vectorSearch({ userId: a._id.toString(), queryVector: query, limit: 5 }),
      vectorSearch({ userId: b._id.toString(), queryVector: query, limit: 5 }),
    ]);
    if (resultsA.length && resultsB.length) break;
    await new Promise((r) => setTimeout(r, 2_000));
  }

  const leak = (rs: typeof resultsA, other: Types.ObjectId) => rs.some((r) => r.text.includes(other.equals(a._id) ? "ORANGE" : "PURPLE"));
  console.log(`User A sees: ${resultsA.map((r) => `"${r.text.slice(0, 40)}…" (${r.score.toFixed(3)})`).join(", ") || "nothing"}`);
  console.log(`User B sees: ${resultsB.map((r) => `"${r.text.slice(0, 40)}…" (${r.score.toFixed(3)})`).join(", ") || "nothing"}`);

  const ok = resultsA.length > 0 && resultsB.length > 0 && !leak(resultsA, b._id) && !leak(resultsB, a._id)
    && resultsA.every((r) => r.text === texts.a) && resultsB.every((r) => r.text === texts.b);
  console.log(ok ? "✓ Tenant isolation holds: each user only gets their own chunks." : "✗ FAILED: results missing or leaked across users.");
  process.exitCode = ok ? 0 : 1;
} finally {
  const ids = [a._id, b._id];
  await Chunk.deleteMany({ userId: { $in: ids } });
  await DocumentModel.deleteMany({ userId: { $in: ids } });
  await User.deleteMany({ _id: { $in: ids } });
  await disconnectDb();
}
