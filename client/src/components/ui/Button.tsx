import type { ButtonHTMLAttributes } from "react";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost"; loading?: boolean };

export function Button({ variant = "primary", loading, disabled, className = "", children, ...rest }: Props) {
  const styles =
    variant === "primary"
      ? "bg-brand-600 text-white hover:bg-brand-700 focus-visible:outline-brand-600"
      : "bg-transparent text-slate-700 hover:bg-slate-100 focus-visible:outline-slate-400";
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${styles} ${className}`}
    >
      {loading && <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden />}
      {children}
    </button>
  );
}
