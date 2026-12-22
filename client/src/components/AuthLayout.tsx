import type { ReactNode } from "react";
import { Link } from "react-router";
import { Logo } from "./brand/Logo";
import { ThemeSwitcher } from "./ThemeSwitcher";

/** Split screen: the brand panel with a sample cited answer, then the form. On phones the panel is a band on top. */
export function AuthLayout({
  title,
  subtitle,
  tagline,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  tagline: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <aside className="brand-panel flex flex-col justify-between gap-8 px-6 py-6 text-white sm:px-10 lg:w-1/2 lg:gap-10 lg:px-14 lg:py-10">
        <div className="self-start">
          <Logo onPanel />
        </div>
        <div className="hidden max-w-[480px] animate-fade-up flex-col gap-7 lg:flex">
          <p className="font-display text-[40px] font-extrabold leading-[1.1] tracking-[-0.03em]">{tagline}</p>
          <div className="flex flex-col gap-3.5 rounded-2xl border border-white/15 bg-white/[0.08] p-5 backdrop-blur-sm">
            <p className="text-[15px] leading-relaxed">
              The speaker proposes keeping the same offsite budget next year{" "}
              <span className="inline-flex size-[18px] items-center justify-center rounded-[5px] bg-white align-[1px] text-[11px] font-bold text-[var(--panel)]">
                3
              </span>
            </p>
            <div className="flex flex-wrap gap-2 text-[13px] text-[var(--panel-muted)]">
              <span className="rounded-full bg-white/[0.12] px-2.5 py-1.5">report.pdf · p. 4</span>
              <span className="rounded-full bg-white/[0.12] px-2.5 py-1.5">receipt.jpg</span>
              <span className="rounded-full bg-white/[0.12] px-2.5 py-1.5">talk.mp4 · 01:00–01:22</span>
            </div>
          </div>
        </div>
        <p className="hidden text-sm text-[var(--panel-muted)] lg:block">Documents, images, audio and video, all in one search.</p>
      </aside>

      <main className="flex flex-1 flex-col gap-6 bg-slate-50 px-6 pb-12 pt-6 sm:px-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link to="/" className="inline-flex items-center gap-1.5 px-1 py-2.5 text-sm font-medium text-slate-600 hover:text-slate-900">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <path d="M19 12H5M11 6l-6 6 6 6" />
            </svg>
            Back to home
          </Link>
          <ThemeSwitcher />
        </div>
        <div className="flex flex-1 items-center justify-center">
          <div className="flex w-full max-w-[420px] animate-fade-up flex-col gap-7">
            <div className="flex flex-col gap-2">
              <h1 className="text-[34px] font-extrabold tracking-[-0.03em]">{title}</h1>
              <p className="text-base text-slate-600">{subtitle}</p>
            </div>
            {children}
            <p className="text-center text-[15px] text-slate-600">{footer}</p>
          </div>
        </div>
      </main>
    </div>
  );
}

export function FormError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">
      {message}
    </div>
  );
}
