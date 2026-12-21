import { useAuthedImage } from "../../hooks/useAuthedImage";

/** An <img> for an authenticated API path, with a placeholder while it loads and a note if it can't. */
export function AuthedImage({ path, alt, className = "" }: { path: string; alt: string; className?: string }) {
  const { src, loading, error } = useAuthedImage(path);
  if (src) return <img src={src} alt={alt} className={className} />;
  return (
    <span
      role={error ? "img" : undefined}
      aria-label={error ? `${alt} (couldn't load)` : undefined}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center bg-slate-100 text-[10px] text-slate-400 ${loading ? "animate-pulse" : ""} ${className}`}
    >
      {error ? "No preview" : null}
    </span>
  );
}
