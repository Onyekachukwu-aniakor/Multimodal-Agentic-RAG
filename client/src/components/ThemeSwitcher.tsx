import { THEMES, useTheme, type Theme } from "../theme/theme";

const LABEL: Record<Theme, string> = { dark: "Dark", sunset: "Sunset", light: "Light" };
const ICON: Record<Theme, string> = {
  dark: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  sunset: "M2 18h20M5 22h14M7 18a5 5 0 0 1 10 0M12 6V3M4.9 10.9 3.5 9.5M19.1 10.9l1.4-1.4",
  light:
    "M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
};

function ThemeIcon({ theme }: { theme: Theme }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden>
      <path d={ICON[theme]} />
    </svg>
  );
}

/** Dark / Sunset / Light: a dropdown on phones, where the top bar is narrow, and three buttons from `sm` up. `compact` keeps the dropdown to its icon. */
export function ThemeSwitcher({ size = "md", compact = false }: { size?: "md" | "sm"; compact?: boolean }) {
  const [theme, setTheme] = useTheme();
  const button = size === "sm" ? "h-8 w-9" : "h-9 w-10";
  return (
    <>
      {/* The real select lies invisibly over the pill. Its 16px text stops iPhones zooming in when it opens. */}
      <div className={`relative flex items-center rounded-full border border-slate-200 bg-slate-100 text-xs font-semibold text-slate-700 has-focus-visible:outline-2 has-focus-visible:outline-brand-500 sm:hidden ${compact ? "h-9 gap-0.5 px-1.5" : "h-10 gap-1.5 px-2.5"}`}>
        <ThemeIcon theme={theme} />
        {!compact && (
          <span className="hidden min-[380px]:inline" aria-hidden>
            {LABEL[theme]}
          </span>
        )}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
          <path d="M6 9l6 6 6-6" />
        </svg>
        <select
          aria-label="Theme"
          value={theme}
          onChange={(e) => setTheme(e.target.value as Theme)}
          className="absolute inset-0 w-full cursor-pointer bg-surface text-base text-slate-900 opacity-0"
        >
          {THEMES.map((t) => (
            <option key={t} value={t}>
              {LABEL[t]}
            </option>
          ))}
        </select>
      </div>
      <div role="group" aria-label="Theme" className="hidden gap-0.5 rounded-full border border-slate-200 bg-slate-100 p-0.5 sm:flex">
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
              <ThemeIcon theme={t} />
            </button>
          );
        })}
      </div>
    </>
  );
}
