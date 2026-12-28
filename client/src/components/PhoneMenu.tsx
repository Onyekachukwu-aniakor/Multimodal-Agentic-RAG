import { useEffect, useRef, useState } from "react";
import { NavLink } from "react-router";

const item = "block w-full rounded-lg px-3 py-3 text-left text-sm font-medium transition";

/** The menu icon in the top bar on phones, holding what doesn't fit beside it. Escape, a tap outside or a choice closes it. */
export function PhoneMenu({ onLogout }: { onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative sm:hidden">
      <button
        ref={button}
        type="button"
        aria-label="Menu"
        aria-expanded={open}
        aria-controls="phone-menu"
        onClick={() => setOpen(!open)}
        className="flex size-10 items-center justify-center rounded-full border border-slate-200 bg-slate-100 text-slate-700 focus-visible:outline-2 focus-visible:outline-brand-500"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <path d={open ? "M6 6l12 12M18 6L6 18" : "M4 7h16M4 12h16M4 17h16"} />
        </svg>
      </button>
      {open && (
        <div id="phone-menu" className="absolute right-0 top-full mt-2 w-44 rounded-xl border border-slate-200 bg-surface p-1.5 shadow-xl">
          <NavLink
            to="/library"
            onClick={() => setOpen(false)}
            className={({ isActive }) => `${item} ${isActive ? "bg-brand-50 text-brand-ink-strong" : "text-slate-700 hover:bg-slate-100"}`}
          >
            Library
          </NavLink>
          <button type="button" onClick={onLogout} className={`${item} cursor-pointer text-slate-700 hover:bg-slate-100`}>
            Log out
          </button>
        </div>
      )}
    </div>
  );
}
