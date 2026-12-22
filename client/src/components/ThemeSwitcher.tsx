import { THEMES, useTheme, type Theme } from "../theme/theme";

const LABEL: Record<Theme, string> = { dark: "Dark", sunset: "Sunset", light: "Light" };
const ICON: Record<Theme, string> = {
  dark: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  sunset: "M2 18h20M5 22h14M7 18a5 5 0 0 1 10 0M12 6V3M4.9 10.9 3.5 9.5M19.1 10.9l1.4-1.4",
  light:
    "M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
};

/** Dark / Sunset / Light, as a small segmented control. */
export function ThemeSwitcher({ size = "md" }: { size?: "md" | "sm" }) {
  const [theme, setTheme] = useTheme();
  const button = size === "sm" ? "h-8 w-9" : "h-9 w-10";
  return (
    <div role="group" aria-label="Theme" className="flex gap-0.5 rounded-full border border-slate-200 bg-slate-100 p-0.5">
      {THEMES.map((t) => {
        const on = t === theme;
        return (
          <button
            key={t}
            type="button"
            aria-pressed={on}
            aria-label={`${LABEL[t]} theme`}
            title={LABEL[t]}
            onClick={() => setTheme(t)}
            className={`flex ${button} items-center justify-center rounded-full transition focus-visible:outline-2 focus-visible:outline-brand-500 ${
              on ? "bg-surface text-brand-ink shadow-sm" : "text-slate-500 hover:text-slate-800"
            }`}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden>
              <path d={ICON[t]} />
            </svg>
          </button>
        );
      })}
    </div>
  );
}
