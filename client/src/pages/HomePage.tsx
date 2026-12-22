import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { APP_NAME, Logo, LogoMark } from "../components/brand/Logo";
import { ArrowIcon, CheckIcon, DocumentIcon, ImageIcon, VideoIcon } from "../components/brand/FileIcons";
import { ThemeSwitcher } from "../components/ThemeSwitcher";

const ANSWER =
  "Yes. The total on receipt.jpg matches the offsite line in the Q3 report [1][2]. In the talk, the speaker proposes keeping the same offsite budget next year, starting at 01:00 [3].";

const SAMPLE_SOURCES = [
  { label: "receipt.jpg", kind: "IMG", title: "receipt.jpg", quote: "Photo of the venue invoice, total circled at the bottom." },
  { label: "report.pdf · p. 4", kind: "PDF", title: "report.pdf, page 4", quote: "“Team offsite (venue and travel)” in the Q3 spending table." },
  { label: "talk.mp4 · 01:00–01:22", kind: "MP4", title: "talk.mp4, 01:00–01:22", quote: "“…I’d keep the offsite budget where it is for next year.”" },
];

function prefersReducedMotion() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** The example answer types itself out, then its citation chips appear. */
function useTypewriter(text: string) {
  const [run, setRun] = useState(0);
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? text.length : 0));
  useEffect(() => {
    if (prefersReducedMotion()) return;
    const timer = window.setInterval(() => {
      setShown((n) => {
        if (n + 2 >= text.length) window.clearInterval(timer);
        return Math.min(n + 2, text.length);
      });
    }, 28);
    return () => window.clearInterval(timer);
  }, [text, run]);
  return { typed: text.slice(0, shown), done: shown >= text.length, replay: () => {
      if (prefersReducedMotion()) return;
      setShown(0);
      setRun((r) => r + 1);
    },
  };
}

function ProductPreview() {
  const { typed, done, replay } = useTypewriter(ANSWER);
  const [picked, setPicked] = useState(0);
  const source = SAMPLE_SOURCES[picked]!;
  return (
    <div className="shadow-card flex min-w-0 flex-1 basis-[480px] animate-fade-up flex-col gap-4 rounded-[20px] border border-slate-200 bg-surface p-6">
      <div className="flex items-center gap-2 border-b border-slate-200 pb-3" aria-hidden>
        <span className="size-2.5 rounded-full bg-slate-200" />
        <span className="size-2.5 rounded-full bg-slate-200" />
        <span className="size-2.5 rounded-full bg-slate-200" />
        <span className="ml-2 text-xs font-medium text-slate-500">Example chat</span>
      </div>
      <p className="max-w-[80%] self-end rounded-2xl rounded-br-sm bg-brand-600 px-4 py-3 text-[15px] leading-relaxed text-white">
        Does the receipt match the offsite total in the report, and what did the talk say about next year?
      </p>
      <div className="flex items-start gap-3">
        <LogoMark size={32} />
        <div className="flex min-w-0 flex-1 flex-col gap-3.5">
          <p className="min-h-24 text-[15px] leading-relaxed text-slate-900">
            {typed}
            {!done && (
              <span className="animate-pulse text-brand-ink" aria-hidden>
                ▍
              </span>
            )}
          </p>
          {done && (
            <div className="flex animate-fade-up flex-col gap-3">
              <div className="flex flex-wrap gap-2">
                {SAMPLE_SOURCES.map((s, i) => (
                  <button
                    key={s.label}
                    type="button"
                    aria-pressed={i === picked}
                    onClick={() => setPicked(i)}
                    className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] font-medium text-brand-ink-strong transition ${
                      i === picked ? "border-brand-500 bg-brand-50" : "border-slate-200 bg-surface hover:bg-brand-50"
                    }`}
                  >
                    <span className="btn-gradient inline-flex size-[18px] items-center justify-center rounded-[5px] text-[11px] font-bold text-white">{i + 1}</span>
                    {s.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-100 px-3.5 py-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-brand-50 text-[11px] font-bold text-brand-ink-strong">
                  {source.kind}
                </span>
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-slate-900">{source.title}</div>
                  <div className="text-[13px] leading-normal text-slate-500">{source.quote}</div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="mt-1 flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-100 py-2 pl-4 pr-2">
        <span className="flex-1 text-sm text-slate-500">Ask about your files…</span>
        <button
          type="button"
          onClick={replay}
          aria-label="Replay the example answer"
          className="btn-gradient flex size-10 items-center justify-center rounded-[10px] text-white"
        >
          <ArrowIcon size={18} />
        </button>
      </div>
    </div>
  );
}

function Feature({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-[18px] border border-slate-200 bg-surface p-7 transition hover:-translate-y-1 hover:border-brand-500">
      <span className="flex size-12 items-center justify-center rounded-xl bg-brand-50 text-brand-ink">{icon}</span>
      <h3 className="text-xl font-bold">{title}</h3>
      <p className="text-[15px] leading-relaxed text-slate-600">{children}</p>
    </div>
  );
}

function Step({ n, title, first, children }: { n: string; title: string; first?: boolean; children: ReactNode }) {
  return (
    <div className={`flex flex-col gap-2.5 border-t-2 pt-5 ${first ? "border-brand-500" : "border-slate-200"}`}>
      <span className="font-display text-[15px] font-extrabold text-brand-ink">{n}</span>
      <h3 className="font-sans text-xl font-semibold">{title}</h3>
      <p className="text-[15px] leading-relaxed text-slate-600">{children}</p>
    </div>
  );
}

const primaryLink = "btn-gradient rounded-xl px-6 py-3.5 font-semibold text-white transition hover:-translate-y-0.5 hover:brightness-110";

/** The public home page for visitors who aren't signed in. */
export function HomePage() {
  return (
    <div className="page-backdrop min-h-screen">
      <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-5 sm:px-8">
        <Logo />
        <nav aria-label="Main" className="flex flex-wrap items-center gap-1.5">
          <a href="#features" className="hidden px-3.5 py-3 text-[15px] font-medium text-slate-600 hover:text-slate-900 md:block">
            Features
          </a>
          <a href="#how" className="hidden px-3.5 py-3 text-[15px] font-medium text-slate-600 hover:text-slate-900 md:block">
            How it works
          </a>
          <div className="sm:mx-1.5">
            <ThemeSwitcher size="sm" />
          </div>
          <Link to="/login" className="px-3 py-3 text-[15px] font-semibold text-slate-900 sm:px-4">
            Log in
          </Link>
          <Link to="/register" className="btn-gradient hidden rounded-[10px] px-4.5 py-3 text-[15px] font-semibold text-white transition hover:brightness-110 sm:block">
            Get started free
          </Link>
        </nav>
      </header>

      <main>
        <section className="mx-auto flex max-w-6xl flex-wrap items-center gap-14 px-6 pb-24 pt-14 sm:px-8">
          <div className="flex min-w-0 flex-1 basis-[440px] animate-fade-up flex-col gap-6">
            <span className="inline-flex items-center gap-2 self-start rounded-full border border-brand-500/30 bg-brand-50 px-3 py-1.5 text-[13px] font-semibold text-brand-ink-strong">
              <CheckIcon size={14} /> Every answer cites its source
            </span>
            <h1 className="text-5xl font-extrabold leading-[1.04] tracking-[-0.035em] sm:text-[58px]">
              Ask your files anything: <span className="headline-gradient">PDFs, photos, recordings.</span>
            </h1>
            <p className="max-w-[520px] text-lg leading-relaxed text-slate-600 sm:text-[19px]">
              Upload your documents, images, audio and video. Ask a question in plain words and get an answer that points to the exact page, picture
              or moment it came from.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Link to="/register" className={primaryLink}>
                Get started free
              </Link>
              <Link to="/login" className="rounded-xl border border-slate-200 bg-surface px-5.5 py-3.5 font-semibold text-slate-900 transition hover:-translate-y-0.5">
                Log in
              </Link>
            </div>
          </div>
          <ProductPreview />
        </section>

        <section id="features" className="mx-auto flex max-w-6xl flex-col gap-8 px-6 pb-24 pt-6 sm:px-8">
          <div className="flex max-w-2xl flex-col gap-2.5">
            <span className="text-[13px] font-semibold uppercase tracking-[0.08em] text-brand-ink">Features</span>
            <h2 className="text-4xl font-extrabold tracking-tight">One place for every kind of file</h2>
            <p className="text-[17px] leading-relaxed text-slate-600">
              {APP_NAME} reads text, looks at pictures and listens to recordings, then searches all of them together.
            </p>
          </div>
          <div className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(260px,1fr))]">
            <Feature icon={<DocumentIcon />} title="Documents">
              PDFs, Word files and notes. Answers link to the exact page.
            </Feature>
            <Feature icon={<ImageIcon />} title="Images">
              Photos, receipts, screenshots and diagrams, described and searchable.
            </Feature>
            <Feature icon={<VideoIcon />} title="Audio and video">
              Meetings, talks and voice notes. Answers jump to the right moment.
            </Feature>
          </div>
        </section>

        <section id="how" className="border-y border-slate-200 bg-surface">
          <div className="mx-auto flex max-w-6xl flex-col gap-9 px-6 py-20 sm:px-8">
            <div className="flex flex-col gap-2.5">
              <span className="text-[13px] font-semibold uppercase tracking-[0.08em] text-brand-ink">How it works</span>
              <h2 className="text-4xl font-extrabold tracking-tight">Three steps to answer you can check</h2>
            </div>
            <div className="grid gap-7 [grid-template-columns:repeat(auto-fit,minmax(240px,1fr))]">
              <Step n="01" title="Upload" first>
                Drop in files of any kind. They are read, transcribed and indexed for you.
              </Step>
              <Step n="02" title="Ask">
                Type a question the way you would ask a colleague. The agent decides where to look.
              </Step>
              <Step n="03" title="Get answers with sources">
                Each claim carries a citation. Click it to open the page, picture or clip.
              </Step>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-6 py-24 sm:px-8">
          <div className="brand-panel flex flex-wrap items-center justify-between gap-6 rounded-3xl px-8 py-14 sm:px-12">
            <div className="flex max-w-xl flex-col gap-2.5">
              <h2 className="text-4xl font-extrabold tracking-tight text-white">Stop searching. Start asking.</h2>
              <p className="text-[17px] leading-relaxed text-[var(--panel-muted)]">Create an account and upload your first file in under a minute.</p>
            </div>
            <Link to="/register" className="rounded-xl bg-white px-6.5 py-3.5 font-bold text-[var(--panel)] transition hover:-translate-y-0.5">
              Get started free
            </Link>
          </div>
        </section>
      </main>

      <footer className="mx-auto flex max-w-6xl flex-wrap justify-between gap-4 px-6 pb-10 pt-6 text-sm text-slate-500 sm:px-8">
        <span>© 2026 {APP_NAME}</span>
        <span className="flex gap-5">
          <Link to="/login" className="hover:text-slate-800">
            Log in
          </Link>
          <Link to="/register" className="hover:text-slate-800">
            Create account
          </Link>
        </span>
      </footer>
    </div>
  );
}
