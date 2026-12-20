// Phase 0: one text call and one image call to each app model.
import "../src/loadEnv.js";
import Anthropic from "@anthropic-ai/sdk";
import { makeTestPng } from "./lib/testImage.js";

if (!process.env.ANTHROPIC_API_KEY?.trim()) {
  console.error("ANTHROPIC_API_KEY is empty in server/.env");
  process.exit(1);
}
const client = new Anthropic();
const image = makeTestPng().toString("base64");

async function ask(model: string, content: Anthropic.Beta.BetaContentBlockParam[] | string) {
  const res = await client.beta.messages.create({
    model,
    max_tokens: 1024,
    output_config: { effort: "low" },
    // Sonnet 5.5 may decline on safety classifiers; "default" lets the API pick a fallback model.
    ...(model.startsWith("claude-sonnet")
      ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
      : {}),
    messages: [{ role: "user", content }],
  });
  if (res.stop_reason === "refusal") throw new Error(`${model} refused: ${res.stop_details?.category}`);
  return res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
}

for (const model of ["claude-sonnet-5-5", "claude-haiku-5-5"]) {
  console.log(`[${model}] text  →`, await ask(model, "Reply with exactly: pong"));
  console.log(
    `[${model}] image →`,
    await ask(model, [
      { type: "image", source: { type: "base64", media_type: "image/png", data: image } },
      { type: "text", text: "Name the two colours in this image, left then right, in one short line." },
    ]),
  );
}
console.log("Claude OK");
