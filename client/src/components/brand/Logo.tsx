import { Link } from "react-router";

export const APP_NAME = "Agentic RAG";

/** Three connected nodes: the agent linking your files. Colours follow the theme. */
export function LogoMark({ size = 36, onPanel = false, className = "" }: { size?: number; onPanel?: boolean; className?: string }) {
  const tile = onPanel ? "rgb(255 255 255 / 0.14)" : "var(--logo-tile)";
  const node = onPanel ? "#ffffff" : "var(--logo-node)";
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden className={`shrink-0 ${className}`}>
      <rect width="36" height="36" rx="10" fill={tile} />
      <path d="M11 24 L18 11 L25 24 M11 24 H25" stroke={onPanel ? "rgb(255 255 255 / 0.6)" : "var(--logo-node)"} strokeOpacity="0.7" strokeWidth="1.6" fill="none" />
      <circle cx="11" cy="24" r="3" fill={node} />
      <circle cx="25" cy="24" r="3" fill={node} />
      <circle cx="18" cy="11" r="3.5" fill="var(--logo-spark)" />
    </svg>
  );
}

/** `compact` makes it smaller on phones, where the top bar has little room. */
export function Logo({ to = "/", onPanel = false, size = 36, compact = false }: { to?: string; onPanel?: boolean; size?: number; compact?: boolean }) {
  return (
    <Link to={to} className={`flex items-center gap-2.5 rounded-lg ${compact ? "shrink-0 max-sm:gap-1" : ""} ${onPanel ? "text-white" : "text-slate-900"}`}>
      <LogoMark size={size} onPanel={onPanel} className={compact ? "max-sm:size-6" : ""} />
      <span className={`font-display text-lg font-extrabold tracking-tight ${compact ? "whitespace-nowrap max-sm:text-xs min-[380px]:max-sm:text-sm" : ""}`}>{APP_NAME}</span>
    </Link>
  );
}
