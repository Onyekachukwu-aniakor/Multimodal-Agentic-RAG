import { awaitAllCallbacks } from "@langchain/core/callbacks/promises";
import { LangChainTracer } from "@langchain/core/tracers/tracer_langchain";
import { Client } from "langsmith";
import { traceable } from "langsmith/traceable";

/**
 * LangSmith tracing (optional). On when LANGSMITH_TRACING=true and LANGSMITH_API_KEY is set; traces go to
 * LANGSMITH_PROJECT (default "default"). One client is shared by the LangGraph tracer, the wrapped Anthropic
 * client and the traced helpers, so `flushTraces()` can wait for everything before a serverless function ends.
 * Traces hold questions, document text and pictures: turn tracing on only where that's acceptable.
 */
export function tracingEnabled(): boolean {
  const flag = process.env.LANGSMITH_TRACING ?? process.env.LANGCHAIN_TRACING_V2 ?? "";
  return /^true$/i.test(flag.trim()) && Boolean(process.env.LANGSMITH_API_KEY?.trim());
}

let client: Client | undefined;

/** The shared LangSmith client, or null when tracing is off. */
export function langsmith(): Client | null {
  if (!tracingEnabled()) return null;
  return (client ??= new Client());
}

/** LangChain callbacks for a graph run: the LangSmith tracer on the shared client, or none. */
export function traceCallbacks(): LangChainTracer[] {
  const c = langsmith();
  return c ? [new LangChainTracer({ client: c })] : [];
}

/**
 * Wraps an async function in a LangSmith span when tracing is on (nested under the current graph node);
 * a plain call otherwise. The span is set up per call, so turning tracing on needs no restart in tests.
 */
export function traced<A extends unknown[], R>(
  name: string,
  runType: "retriever" | "embedding" | "tool" | "chain",
  fn: (...args: A) => Promise<R>,
  processOutputs?: (out: R) => Record<string, unknown>,
): (...args: A) => Promise<R> {
  return (...args: A) => {
    const c = langsmith();
    if (!c) return fn(...args);
    const span = traceable(fn, {
      name,
      run_type: runType,
      client: c,
      // Non-object results reach processOutputs wrapped as { outputs }.
      ...(processOutputs ? { processOutputs: (o: Readonly<Record<string, unknown>>) => processOutputs(o.outputs as R) } : {}),
    }) as unknown as (...a: A) => Promise<R>;
    return span(...args);
  };
}

/** Waits until every pending trace has been sent (call before a serverless response ends, via waitUntil). */
export async function flushTraces(): Promise<void> {
  if (!client) return;
  try {
    await awaitAllCallbacks();
    await client.awaitPendingTraceBatches();
  } catch (err) {
    console.error("Sending traces to LangSmith failed", err);
  }
}
