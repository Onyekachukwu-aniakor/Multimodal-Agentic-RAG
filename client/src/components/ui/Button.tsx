import type { ButtonHTMLAttributes } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "md" | "sm"; loading?: boolean };

const VARIANTS: Record<Variant, string> = {
  primary: "bg-brand-600 text-white hover:bg-brand-700 focus-visible:outline-brand-600",
  secondary: "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 focus-visible:outline-slate-400",
  ghost: "bg-transparent text-slate-700 hover:bg-slate-100 focus-visible:outline-slate-400",
  danger: "bg-red-600 text-white hover:bg-red-700 focus-visible:outline-red-600",
};
const SIZES = { md: "px-4 py-2.5 text-sm", sm: "px-2.5 py-1.5 text-xs" };

export function Button({ variant = "primary", size = "md", loading, disabled, className = "", children, type = "button", ...rest }: Props) {
  const spinner = variant === "primary" || variant === "danger" ? "border-white/40 border-t-white" : "border-slate-300 border-t-slate-600";
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${SIZES[size]} ${VARIANTS[variant]} ${className}`}
    >
      {loading && <span className={`size-4 animate-spin rounded-full border-2 ${spinner}`} aria-hidden />}
      {children}
    </button>
  );
}
