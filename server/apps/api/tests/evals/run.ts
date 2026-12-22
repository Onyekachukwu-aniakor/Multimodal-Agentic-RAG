// Phase 9 evals: retrieval quality (vector vs hybrid) and end-to-end answers for every kind of content.
//
//   pnpm --filter @mrag/api eval [--api local|prod|<url>] [--variants vector,hybrid] [--only id,id]
//                                [--retrieval-only] [--skip-retrieval] [--concurrency 3]
//
// 1. Fixtures: logs in (or registers) the eval user on the API given by --api (default: production, whose
//    ingestion runs with the deployed media worker; `local` needs pnpm dev:api, dev:inngest and dev:worker) and
//    uploads any fixture it doesn't have yet. The user and its documents stay for the next run.
// 2. Retrieval: each answerable question is searched as-is in both modes; recall@1/3/k and MRR of the right source.
// 3. Answers: every case runs through the real agent in this process (runChat: real Claude, Gemini, Atlas), once per
//    variant (env overrides, see VARIANTS). Scored on required facts, citing the right source, and saying
//    "not in your documents" for unanswerable questions. Each case's conversation is deleted afterwards.
// Results: tests/evals/results/<time>.md and .json. With LANGSMITH_TRACING=true, every run is traced, tagged "eval".
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "../../src/loadEnv.js";
import { put } from "@vercel/blob/client";
import { Chunk, connectDb, disconnectDb, Feedback, Thread, User } from "@mrag/core";
import type { ChatStep, Source } from "@mrag/shared";
import { deleteThreadCheckpoints } from "../../src/graph/checkpointer.js";
import { deleteBlobPrefix, threadPrefix } from "../../src/services/blobStore.js";
import { retrieveContext } from "../../src/services/chatService.js";
import { runChat } from "../../src/services/chatRunner.js";
import { flushTraces, tracingEnabled } from "../../src/services/tracing.js";
import { ABSTAIN, CASES, FIXTURES, matchesSource, type Category, type EvalCase } from "./cases.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = path.join(here, "fixtures");
const RESULTS_DIR = path.join(here, "results");

/** Settings compared by the eval (env overrides applied while a variant runs). */
const VARIANTS: Record<string, Record<string, string>> = {
  vector: { RETRIEVAL_MODE: "vector", AGENT_EFFORT: "low", HELPER_EFFORT: "low" },
  hybrid: { RETRIEVAL_MODE: "hybrid", AGENT_EFFORT: "low", HELPER_EFFORT: "low" },
  "hybrid-agent-medium": { RETRIEVAL_MODE: "hybrid", AGENT_EFFORT: "medium", HELPER_EFFORT: "low" },
  "hybrid-helpers-medium": { RETRIEVAL_MODE: "hybrid", AGENT_EFFORT: "low", HELPER_EFFORT: "medium" },
};

// ---------- arguments ----------
const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const API_BASES: Record<string, string> = { local: "http://localhost:3000", prod: "https://multimodal-rag-api.vercel.app" };
const apiBase = (API_BASES[arg("api") ?? "prod"] ?? arg("api")!).replace(/\/$/, "");
const variantNames = (arg("variants") ?? "vector,hybrid").split(",").map((v) => v.trim());
for (const v of variantNames) if (!VARIANTS[v]) throw new Error(`Unknown variant "${v}" (have: ${Object.keys(VARIANTS).join(", ")})`);
const only = arg("only")?.split(",").map((s) => s.trim());
const cases = only ? CASES.filter((c) => only.includes(c.id)) : CASES;
const concurrency = Math.max(1, Number(arg("concurrency") ?? 3));
const retrievalOnly = args.includes("--retrieval-only");
const skipRetrieval = args.includes("--skip-retrieval");

// ---------- the eval user and its fixtures (through the API, so ingestion runs as in production) ----------
const EVAL_EMAIL = "eval-bot@kestrel-labs.example";
/** Derived from a server secret, so it's stable on this machine and never stored. */
const evalPassword = () => createHmac("sha256", process.env.JWT_REFRESH_SECRET ?? "local").update("mrag-eval-user").digest("base64url").slice(0, 32);

let token = "";
async function api<T>(method: string, url: string, body?: unknown): Promise<{ status: number; data: T }> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${apiBase}/api/v1${url}`, {
      method,
      headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    // The access token lasts 15 minutes; ingestion can take longer.
    if (res.status === 401 && attempt === 0 && !url.startsWith("/auth")) {
      await signIn();
      continue;
    }
    const text = await res.text();
    return { status: res.status, data: (text ? JSON.parse(text) : {}) as T };
  }
}

async function signIn(): Promise<void> {
  token = "";
  const creds = { email: EVAL_EMAIL, password: evalPassword() };
  let r = await api<{ accessToken?: string }>("POST", "/auth/login", creds);
  if (r.status === 401) r = await api<{ accessToken?: string }>("POST", "/auth/register", { ...creds, name: "Eval bot" });
  if (!r.data.accessToken) throw new Error(`Couldn't sign in the eval user (${r.status} ${JSON.stringify(r.data)})`);
  token = r.data.accessToken;
}

type Doc = { id: string; filename: string; status: string; sizeBytes: number; error?: string | null };

async function ensureFixtures(): Promise<void> {
  await signIn();
  const list = async () => (await api<{ documents: Doc[] }>("GET", "/documents")).data.documents;
  for (const { file, contentType } of FIXTURES) {
    const body = readFileSync(path.join(FIXTURE_DIR, file));
    const have = (await list()).filter((d) => d.filename === file);
    const good = have.find((d) => d.sizeBytes === body.length && d.status !== "failed");
    // Out-of-date or failed copies go; a good one stays.
    for (const d of have) if (d !== good) await api("DELETE", `/documents/${d.id}`);
    if (good) continue;
    const t = await api<{ pathname: string; clientToken: string; contentType: string }>("POST", "/uploads/token", { filename: file, contentType, sizeBytes: body.length });
    if (t.status !== 201) throw new Error(`Upload token for ${file}: ${t.status} ${JSON.stringify(t.data)}`);
    await put(t.data.pathname, body, { access: "private", token: t.data.clientToken, contentType: t.data.contentType });
    const doc = await api<{ document: Doc }>("POST", "/documents", { pathname: t.data.pathname, filename: file });
    if (doc.status !== 201) throw new Error(`Registering ${file}: ${doc.status} ${JSON.stringify(doc.data)}`);
    console.log(`  uploaded ${file}`);
  }
  const deadline = Date.now() + 20 * 60_000;
  for (;;) {
    const docs = (await list()).filter((d) => FIXTURES.some((f) => f.file === d.filename));
    const failed = docs.filter((d) => d.status === "failed");
    if (failed.length) throw new Error(`Ingestion failed: ${failed.map((d) => `${d.filename} (${d.error})`).join(", ")}`);
    const waiting = docs.filter((d) => d.status !== "ready");
    if (!waiting.length && docs.length >= FIXTURES.length) return;
    if (Date.now() > deadline) throw new Error(`Still processing after 20 minutes: ${waiting.map((d) => d.filename).join(", ")}`);
    process.stdout.write(`  waiting for ${waiting.map((d) => `${d.filename} (${d.status})`).join(", ")}\n`);
    await new Promise((r) => setTimeout(r, 5000));
  }
}

// ---------- helpers ----------
function withEnv<T>(overrides: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.keys(overrides).map((k) => [k, process.env[k]]));
  Object.assign(process.env, overrides);
  return fn().finally(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "–");
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

// ---------- retrieval ----------
type RetrievalRow = { id: string; category: Category; mode: string; ranks: (number | null)[] };

async function evalRetrieval(userId: string, mode: "vector" | "hybrid"): Promise<RetrievalRow[]> {
  const scored = cases.filter((c) => c.sources?.length && !c.attach);
  return withEnv({ RETRIEVAL_MODE: mode }, () =>
    pool(scored, concurrency, async (c) => {
      const found = await retrieveContext(userId, c.question);
      const ranks = c.sources!.map((want) => {
        const i = found.findIndex((f) => matchesSource(f, want));
        return i >= 0 ? i + 1 : null;
      });
      return { id: c.id, category: c.category, mode, ranks };
    }),
  );
}

function retrievalSummary(rows: RetrievalRow[]) {
  const ranks = rows.flatMap((r) => r.ranks);
  const at = (k: number) => ranks.filter((r) => r != null && r <= k).length;
  return {
    expected: ranks.length,
    recall1: at(1) / ranks.length,
    recall3: at(3) / ranks.length,
    recallK: at(Number.MAX_SAFE_INTEGER) / ranks.length,
    mrr: mean(ranks.map((r) => (r ? 1 / r : 0))),
  };
}

// ---------- answers ----------
type AnswerRow = {
  id: string;
  category: Category;
  variant: string;
  pass: boolean;
  factsOk: boolean;
  citedOk: boolean;
  abstainOk: boolean | null;
  missingFacts: string[];
  answer: string;
  sources: string[];
  steps: ChatStep[];
  ms: number;
  error?: string;
};

const sourceLabel = (s: Source) =>
  `${s.filename}${s.page != null ? ` p${s.page}` : ""}${s.startSec != null ? ` ${Math.round(s.startSec)}-${Math.round(s.endSec ?? s.startSec)}s` : ""}`;

async function deleteThread(userId: string, threadId: string) {
  await deleteThreadCheckpoints(threadId);
  await Feedback.deleteMany({ threadId });
  await Thread.deleteOne({ _id: threadId, userId });
  await deleteBlobPrefix(threadPrefix(userId, threadId)).catch(() => undefined);
}

async function runCase(userId: string, variant: string, c: EvalCase, runLabel: string): Promise<AnswerRow> {
  const steps: ChatStep[] = [];
  const started = Date.now();
  const base = { id: c.id, category: c.category, variant };
  try {
    const images = c.attach ? [{ mediaType: "image/jpeg" as const, data: readFileSync(path.join(FIXTURE_DIR, c.attach)).toString("base64") }] : undefined;
    const res = await runChat(
      userId,
      { message: c.question, ...(images ? { images } : {}) },
      {
        onEvent: (e) => {
          if (e.type === "step") steps.push(e.data.name);
        },
        trace: { tags: ["eval", `variant:${variant}`], metadata: { eval_run: runLabel, eval_case: c.id, eval_variant: variant } },
      },
    );
    const ms = Date.now() - started;
    await deleteThread(userId, res.threadId);
    const missingFacts = (c.expect ?? []).filter((re) => !re.test(res.answer)).map(String);
    const factsOk = missingFacts.length === 0;
    const citedOk = (c.sources ?? []).every((want) => res.sources.some((s) => matchesSource(s, want)));
    const abstainOk = c.unanswerable ? ABSTAIN.test(res.answer) : null;
    const pass = c.unanswerable ? abstainOk === true : factsOk && citedOk;
    return { ...base, pass, factsOk, citedOk, abstainOk, missingFacts, answer: res.answer, sources: res.sources.map(sourceLabel), steps, ms };
  } catch (err) {
    return {
      ...base,
      pass: false,
      factsOk: false,
      citedOk: false,
      abstainOk: null,
      missingFacts: [],
      answer: "",
      sources: [],
      steps,
      ms: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function answerSummary(rows: AnswerRow[]) {
  const answerable = rows.filter((r) => r.abstainOk === null);
  const count = (s: ChatStep) => mean(rows.map((r) => r.steps.filter((x) => x === s).length));
  return {
    pass: rows.filter((r) => r.pass).length,
    total: rows.length,
    facts: answerable.filter((r) => r.factsOk).length,
    cited: answerable.filter((r) => r.citedOk).length,
    answerable: answerable.length,
    abstained: rows.filter((r) => r.abstainOk === true).length,
    unanswerable: rows.length - answerable.length,
    medianMs: median(rows.map((r) => r.ms)),
    meanMs: mean(rows.map((r) => r.ms)),
    searches: count("search"),
    rewrites: count("rewrite"),
    retries: count("retry"),
    errors: rows.filter((r) => r.error).length,
  };
}

// ---------- main ----------
const runLabel = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
console.log(`Eval ${runLabel}: ${cases.length} cases, variants ${variantNames.join(", ")}, API ${apiBase}${tracingEnabled() ? ", LangSmith tracing on" : ""}`);

console.log("Fixtures:");
await ensureFixtures();
await connectDb();
const user = await User.findOne({ email: EVAL_EMAIL }, { _id: 1 }).lean();
if (!user) throw new Error("The eval user isn't in this database: --api must point at an API that uses the same MONGODB_URI");
const userId = user._id.toString();
const chunkCount = await Chunk.countDocuments({ userId, embedding: { $exists: true } });
console.log(`  ${FIXTURES.length} documents ready, ${chunkCount} embedded chunks`);

const retrieval: RetrievalRow[] = [];
if (!skipRetrieval) {
  for (const mode of ["vector", "hybrid"] as const) retrieval.push(...(await evalRetrieval(userId, mode)));
}
const answers: AnswerRow[] = [];
if (!retrievalOnly) {
  for (const v of variantNames) {
    console.log(`Answers, variant ${v}:`);
    const rows = await withEnv(VARIANTS[v]!, () =>
      pool(cases, concurrency, async (c) => {
        const row = await runCase(userId, v, c, runLabel);
        console.log(`  ${row.pass ? "PASS" : "FAIL"}  ${c.id}  (${(row.ms / 1000).toFixed(1)}s${row.error ? `, ${row.error}` : ""})`);
        return row;
      }),
    );
    answers.push(...rows);
  }
}
await flushTraces();
await disconnectDb();

// ---------- report ----------
const lines: string[] = [`# Eval ${runLabel}`, "", `${cases.length} cases. API (fixtures): ${apiBase}. Embedded chunks: ${chunkCount}.`, ""];
if (retrieval.length) {
  const k = Number(process.env.RETRIEVAL_TOP_K ?? 8);
  lines.push("## Retrieval (the question searched as-is)", "", `| Mode | Recall@1 | Recall@3 | Recall@${k} | MRR |`, "|---|---|---|---|---|");
  for (const mode of ["vector", "hybrid"]) {
    const s = retrievalSummary(retrieval.filter((r) => r.mode === mode));
    lines.push(`| ${mode} | ${pct(s.recall1 * s.expected, s.expected)} | ${pct(s.recall3 * s.expected, s.expected)} | ${pct(s.recallK * s.expected, s.expected)} | ${s.mrr.toFixed(2)} |`);
  }
  lines.push("", "| Case | Vector rank | Hybrid rank |", "|---|---|---|");
  const ids = [...new Set(retrieval.map((r) => r.id))];
  for (const id of ids) {
    const fmt = (mode: string) => retrieval.find((r) => r.id === id && r.mode === mode)!.ranks.map((r) => r ?? "miss").join(", ");
    lines.push(`| ${id} | ${fmt("vector")} | ${fmt("hybrid")} |`);
  }
  lines.push("");
}
if (answers.length) {
  lines.push(
    "## Answers",
    "",
    "| Variant | Pass | Facts | Cited | Abstained | Median s | Mean s | Searches | Rewrites | Retries | Errors |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
  );
  for (const v of variantNames) {
    const s = answerSummary(answers.filter((r) => r.variant === v));
    lines.push(
      `| ${v} | ${s.pass}/${s.total} | ${s.facts}/${s.answerable} | ${s.cited}/${s.answerable} | ${s.abstained}/${s.unanswerable} | ${(s.medianMs / 1000).toFixed(1)} | ${(s.meanMs / 1000).toFixed(1)} | ${s.searches.toFixed(1)} | ${s.rewrites.toFixed(1)} | ${s.retries.toFixed(2)} | ${s.errors} |`,
    );
  }
  const categories = [...new Set(cases.map((c) => c.category))];
  lines.push("", `| Category | ${variantNames.join(" | ")} |`, `|---|${variantNames.map(() => "---").join("|")}|`);
  for (const cat of categories) {
    const cells = variantNames.map((v) => {
      const rows = answers.filter((r) => r.variant === v && r.category === cat);
      return `${rows.filter((r) => r.pass).length}/${rows.length}`;
    });
    lines.push(`| ${cat} | ${cells.join(" | ")} |`);
  }
  const failures = answers.filter((r) => !r.pass);
  if (failures.length) {
    lines.push("", "### Failures", "");
    for (const f of failures) {
      const why = f.error
        ? `error: ${f.error}`
        : f.abstainOk === false
          ? "didn't say it couldn't find it"
          : [f.missingFacts.length ? `missing ${f.missingFacts.join(", ")}` : "", f.citedOk ? "" : "right source not cited"].filter(Boolean).join("; ");
      lines.push(`- **${f.variant} / ${f.id}**: ${why}. Sources: ${f.sources.join("; ") || "none"}. Steps: ${f.steps.join(" → ")}.`);
      lines.push(`  > ${f.answer.replace(/\s+/g, " ").slice(0, 400)}`);
    }
  }
}
const report = lines.join("\n") + "\n";
mkdirSync(RESULTS_DIR, { recursive: true });
writeFileSync(path.join(RESULTS_DIR, `${runLabel}.md`), report);
writeFileSync(path.join(RESULTS_DIR, `${runLabel}.json`), JSON.stringify({ runLabel, apiBase, variants: variantNames, retrieval, answers }, null, 2));
console.log(`\n${report}`);
console.log(`Saved tests/evals/results/${runLabel}.md`);
