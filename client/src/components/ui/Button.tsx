import type { ButtonHTMLAttributes } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "lg" | "md" | "sm"; loading?: boolean };

const VARIANTS: Record<Variant, string> = {
  primary: "btn-gradient text-white hover:brightness-110 focus-visible:outline-brand-500",
  secondary: "border border-slate-300 bg-surface text-slate-700 hover:bg-slate-100 focus-visible:outline-slate-400",
  ghost: "bg-transparent text-slate-700 hover:bg-slate-100 focus-visible:outline-slate-400",
  danger: "bg-danger text-white hover:bg-danger-hover focus-visible:outline-danger",
};
const SIZES = { lg: "h-[52px] rounded-xl px-5 text-base", md: "rounded-lg px-4 py-2.5 text-sm", sm: "rounded-lg px-2.5 py-1.5 text-xs" };

export function Button({ variant = "primary", size = "md", loading, disabled, className = "", children, type = "button", ...rest }: Props) {
  const spinner = variant === "primary" || variant === "danger" ? "border-white/40 border-t-white" : "border-slate-300 border-t-slate-600";
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${SIZES[size]} ${VARIANTS[variant]} ${className}`}
    >
      {loading && <span className={`size-4 animate-spin rounded-full border-2 ${spinner}`} aria-hidden />}
      {children}
    </button>
  );
}
