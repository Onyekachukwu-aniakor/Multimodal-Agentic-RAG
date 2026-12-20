// Phase 0: text + image embeddings in one 1536-dim space, plus one Flash call.
import "../src/loadEnv.js";
import { EMBEDDING_DIMENSIONS } from "@mrag/shared";
import { cosine, embedImage, embedText, FLASH_MODEL, gemini, requireEnv } from "@mrag/core";
import { makeTestPng } from "./lib/testImage.js";

requireEnv("GOOGLE_API_KEY");
const png = makeTestPng();

const [img, colours, unrelated] = await Promise.all([
  embedImage(png, "image/png"),
  embedText("a picture split into a red half and a blue half"),
  embedText("quarterly tax filing deadlines for small businesses"),
]);
for (const v of [img, colours, unrelated]) {
  if (v.length !== EMBEDDING_DIMENSIONS) throw new Error(`bad dims: ${v.length}`);
}
const near = cosine(img, colours);
const far = cosine(img, unrelated);
console.log(`Embeddings OK: ${EMBEDDING_DIMENSIONS} dims`);
console.log(`  image ↔ "red and blue" text: ${near.toFixed(3)}`);
console.log(`  image ↔ unrelated text:     ${far.toFixed(3)}  ${near > far ? "(as expected)" : "(UNEXPECTED: check the model)"}`);

const res = await gemini().models.generateContent({
  model: FLASH_MODEL,
  contents: [
    {
      role: "user",
      parts: [
        { inlineData: { mimeType: "image/png", data: png.toString("base64") } },
        { text: "Name the two colours in this image, left then right, in one short line." },
      ],
    },
  ],
});
console.log(`[${FLASH_MODEL}] →`, res.text?.trim());
console.log("Gemini OK");
