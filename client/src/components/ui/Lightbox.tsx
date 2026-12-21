import { useEffect, useRef, type ReactNode } from "react";

/** A full-screen view of one image. Escape, the close button or a click outside the image closes it. */
export function Lightbox({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/80 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <button
        ref={close}
        type="button"
        onClick={onClose}
        className="absolute right-4 top-4 rounded-lg bg-white/10 px-3 py-1.5 text-sm font-medium text-white hover:bg-white/20"
      >
        Close
      </button>
      <div className="max-h-full max-w-full [&_img]:max-h-[85vh] [&_img]:max-w-full [&_img]:rounded-lg [&_img]:object-contain">{children}</div>
    </div>
  );
}
