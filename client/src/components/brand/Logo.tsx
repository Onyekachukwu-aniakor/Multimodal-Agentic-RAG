import { Link } from "react-router";

export const APP_NAME = "Agentic RAG";

/** Three connected nodes: the agent linking your files. Colours follow the theme. */
export function LogoMark({ size = 36, onPanel = false }: { size?: number; onPanel?: boolean }) {
  const tile = onPanel ? "rgb(255 255 255 / 0.14)" : "var(--logo-tile)";
  const node = onPanel ? "#ffffff" : "var(--logo-node)";
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden className="shrink-0">
      <rect width="36" height="36" rx="10" fill={tile} />
      <path d="M11 24 L18 11 L25 24 M11 24 H25" stroke={onPanel ? "rgb(255 255 255 / 0.6)" : "var(--logo-node)"} strokeOpacity="0.7" strokeWidth="1.6" fill="none" />
      <circle cx="11" cy="24" r="3" fill={node} />
      <circle cx="25" cy="24" r="3" fill={node} />
      <circle cx="18" cy="11" r="3.5" fill="var(--logo-spark)" />
    </svg>
  );
}

export function Logo({ to = "/", onPanel = false, size = 36 }: { to?: string; onPanel?: boolean; size?: number }) {
  return (
    <Link to={to} className={`flex items-center gap-2.5 rounded-lg ${onPanel ? "text-white" : "text-slate-900"}`}>
      <LogoMark size={size} onPanel={onPanel} />
      <span className="font-display text-lg font-extrabold tracking-tight">{APP_NAME}</span>
    </Link>
  );
}
