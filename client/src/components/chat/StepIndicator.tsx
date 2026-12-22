import { Fragment, useState, type ReactNode } from "react";
import type { ChatStep } from "@mrag/shared";
import { CheckIcon, DocumentIcon, ImageIcon, PenIcon, VideoIcon } from "../brand/FileIcons";

const STEP_LABEL: Record<ChatStep, string> = {
  search: "Searching your documents…",
  grade: "Checking what's relevant…",
  rewrite: "Trying other words…",
  answer: "Writing the answer…",
  check: "Checking the answer…",
  retry: "Rewriting the answer…",
};

/** Steps where the agent is still looking through files, as opposed to writing. */
const RETRIEVING: ReadonlySet<ChatStep | null> = new Set([null, "search", "grade", "rewrite"]);

const TILES: { label: string; icon: ReactNode }[] = [
  { label: "Documents", icon: <DocumentIcon size={18} /> },
  { label: "Images", icon: <ImageIcon size={18} /> },
  { label: "Audio and video", icon: <VideoIcon size={18} /> },
];

/** The agent's graph (server/apps/api/src/graph): rewrite is an optional detour, retry goes back to answer. */
const NODES = [
  { id: "search", label: "Search" },
  { id: "grade", label: "Grade" },
  { id: "rewrite", label: "Rewrite", optional: true },
  { id: "answer", label: "Answer" },
  { id: "check", label: "Check" },
] as const;
type NodeId = (typeof NODES)[number]["id"];

const NODE_OF: Record<ChatStep, NodeId> = { search: "search", grade: "grade", rewrite: "rewrite", answer: "answer", check: "check", retry: "answer" };
const ORDER: Record<NodeId, number> = { search: 0, grade: 1, rewrite: 2, answer: 3, check: 4 };

type NodeState = "done" | "active" | "todo" | "skipped";

function nodeState(id: NodeId, active: NodeId | null, seen: ReadonlySet<NodeId>): NodeState {
  if (id === active) return "active";
  const reached = active !== null && ORDER[id] < ORDER[active];
  if (seen.has(id)) return reached || active === null ? "done" : "todo";
  if (id === "rewrite" && reached) return "skipped";
  return reached ? "done" : "todo";
}

const DOT: Record<NodeState, string> = {
  done: "btn-gradient text-white",
  active: "border-2 border-brand-500 bg-brand-50 text-brand-ink ring-4 ring-brand-500/20 animate-pulse",
  todo: "border border-slate-300 bg-surface text-slate-400",
  skipped: "border border-dashed border-slate-300 bg-transparent text-slate-400",
};

/** The agent's steps as a small live graph: finished steps get a tick, the current one glows. */
function AgentGraph({ active, seen }: { active: NodeId | null; seen: ReadonlySet<NodeId> }) {
  return (
    <ol aria-label="Agent steps" className="flex items-start">
      {NODES.map((node, i) => {
        const state = nodeState(node.id, active, seen);
        const lineDone = active !== null && ORDER[node.id] < ORDER[active];
        return (
          <Fragment key={node.id}>
            {i > 0 && (
              <li aria-hidden className="mt-3.5 h-0.5 w-5 shrink-0 overflow-hidden rounded-full bg-slate-200 sm:w-8">
                <span
                  className={`block h-full ${lineDone ? "btn-gradient" : state === "active" ? "animate-shimmer bg-[length:200%_100%]" : ""}`}
                  style={
                    state === "active" && !lineDone
                      ? { backgroundImage: "linear-gradient(90deg, transparent, var(--color-brand-500), transparent)" }
                      : undefined
                  }
                />
              </li>
            )}
            <li className="flex w-12 shrink-0 flex-col items-center gap-1" aria-current={state === "active" ? "step" : undefined}>
              <span className={`flex size-7 items-center justify-center rounded-full text-[11px] font-bold transition ${DOT[state]}`}>
                {state === "done" ? <CheckIcon size={14} /> : i + 1}
              </span>
              <span className={`text-[11px] font-medium ${state === "active" ? "text-brand-ink" : state === "done" ? "text-slate-700" : "text-slate-400"}`}>
                {node.label}
                {state === "skipped" && <span className="sr-only"> (skipped)</span>}
              </span>
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}

/**
 * What the agent is doing while the answer streams: file tiles light up in turn while it retrieves,
 * and the graph of its steps shows where it is.
 */
export function StepIndicator({ step }: { step: ChatStep | null }) {
  const active = step ? NODE_OF[step] : null;
  // Steps seen during this answer (the indicator is mounted once per question).
  const [seen, setSeen] = useState<ReadonlySet<NodeId>>(() => new Set(active ? [active] : []));
  if (active && !seen.has(active)) setSeen(new Set([...seen, active]));

  const retrieving = RETRIEVING.has(step);
  const label = step ? STEP_LABEL[step] : "Thinking…";
  return (
    <div className="inline-flex max-w-full flex-col gap-3.5 rounded-2xl border border-slate-200 bg-surface p-3.5 shadow-sm">
      <div role="status" className="flex items-center gap-3">
        {retrieving ? (
          <span className="flex gap-1.5" aria-hidden>
            {TILES.map((tile, i) => (
              <span
                key={tile.label}
                className="flex size-9 animate-scan items-center justify-center rounded-xl bg-brand-50 text-brand-ink"
                style={{ animationDelay: `${i * 0.3}s` }}
              >
                {tile.icon}
              </span>
            ))}
          </span>
        ) : (
          <span className="btn-gradient flex size-9 items-center justify-center rounded-xl text-white" aria-hidden>
            <PenIcon size={18} />
          </span>
        )}
        <span className="text-[13px] font-medium text-slate-700">{label}</span>
      </div>
      <div className="overflow-x-auto">
        <AgentGraph active={active} seen={seen} />
      </div>
    </div>
  );
}
