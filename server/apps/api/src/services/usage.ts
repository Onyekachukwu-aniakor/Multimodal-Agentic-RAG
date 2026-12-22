import { AsyncLocalStorage } from "node:async_hooks";
import { Usage } from "@mrag/core";
import { usageLimits } from "../config.js";
import { AppError } from "../http/errors.js";

/** The app-wide total's subject in the Usage collection. */
export const APP_SUBJECT = "_all";
/** Usage rows are kept this long for reference, then MongoDB deletes them. */
const KEEP_DAYS = 35;

/** Today's UTC day, `YYYY-MM-DD`: daily limits reset at 00:00 UTC. */
export const utcDay = (now = new Date()) => now.toISOString().slice(0, 10);

type Counts = { chats?: number; inputTokens?: number; outputTokens?: number; uploads?: number; uploadBytes?: number };

/** Adds to today's row for each subject (created on first use). */
async function add(subjects: string[], counts: Counts): Promise<void> {
  const inc = Object.fromEntries(Object.entries(counts).filter(([, n]) => n));
  if (!Object.keys(inc).length) return;
  const day = utcDay();
  const expiresAt = new Date(Date.parse(`${day}T00:00:00Z`) + KEEP_DAYS * 86_400_000);
  await Usage.bulkWrite(
    subjects.map((subject) => ({
      updateOne: { filter: { subject, day }, update: { $inc: inc, $setOnInsert: { expiresAt } }, upsert: true },
    })),
  );
}

/** Today's rows for the subjects, as a lookup by subject. */
async function today(subjects: string[]) {
  const rows = await Usage.find({ subject: { $in: subjects }, day: utcDay() }).lean();
  return (subject: string) => rows.find((r) => r.subject === subject);
}

const limitReached = (what: string) =>
  new AppError("RATE_LIMITED", `You've reached today's limit for ${what}. It resets at midnight UTC.`);
const appBusy = () =>
  new AppError("RATE_LIMITED", "The app has reached its usage limit for today. Please try again after midnight UTC.");

// ---- Claude token metering ----

type Meter = { inputTokens: number; outputTokens: number };
const meter = new AsyncLocalStorage<Meter>();

type ClaudeUsage = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};

/** Called after each Claude response; counts it toward the current metered chat, if any. */
export function recordClaudeUsage(usage: ClaudeUsage | null | undefined): void {
  const m = meter.getStore();
  if (!m || !usage) return;
  m.inputTokens += (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
  m.outputTokens += usage.output_tokens ?? 0;
}

/**
 * Runs one chat question within the daily limits: refuses (429) when the user or the whole app is over
 * today's questions or Claude tokens. When the run ends (also when it fails) it adds the Claude tokens used and,
 * if Claude was called at all, one question; requests refused before the agent ran (404, 409) don't count.
 * Requests running at the same time can overshoot a limit slightly (the per-minute chat rate limit bounds that).
 * The agent's own limits (searches, turns) bound a single run.
 */
export async function meteredChat<T>(userId: string, run: () => Promise<T>): Promise<T> {
  const limits = usageLimits();
  const of = await today([userId, APP_SUBJECT]);
  const mine = of(userId);
  const app = of(APP_SUBJECT);
  if ((mine?.chats ?? 0) >= limits.chatsPerDay) throw limitReached("questions");
  if ((mine?.inputTokens ?? 0) + (mine?.outputTokens ?? 0) >= limits.tokensPerDay) throw limitReached("questions");
  if ((app?.inputTokens ?? 0) + (app?.outputTokens ?? 0) >= limits.appTokensPerDay) throw appBusy();

  const m: Meter = { inputTokens: 0, outputTokens: 0 };
  try {
    return await meter.run(m, run);
  } finally {
    const chats = m.inputTokens + m.outputTokens > 0 ? 1 : 0;
    await add([userId, APP_SUBJECT], { chats, ...m }).catch((err) => console.error("Failed to record usage", err));
  }
}

/** Before an upload (token or registration): refuses (429) when the user is over today's file count or size. */
export async function assertUploadAllowed(userId: string, sizeBytes: number): Promise<void> {
  const limits = usageLimits();
  const mine = (await today([userId]))(userId);
  if ((mine?.uploads ?? 0) >= limits.uploadsPerDay) throw limitReached("uploads");
  if ((mine?.uploadBytes ?? 0) + sizeBytes > limits.uploadBytesPerDay) throw limitReached("upload size");
}

/** Counts a registered upload toward today's limits. */
export async function recordUpload(userId: string, sizeBytes: number): Promise<void> {
  await add([userId, APP_SUBJECT], { uploads: 1, uploadBytes: sizeBytes });
}
