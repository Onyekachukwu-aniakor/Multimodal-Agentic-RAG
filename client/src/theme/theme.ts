import { useSyncExternalStore } from "react";

export const THEMES = ["dark", "sunset", "light"] as const;
export type Theme = (typeof THEMES)[number];
export const DEFAULT_THEME: Theme = "dark";
const STORAGE_KEY = "mrag-theme";

const listeners = new Set<() => void>();

function isTheme(value: unknown): value is Theme {
  return typeof value === "string" && (THEMES as readonly string[]).includes(value);
}

function readStored(): Theme {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return isTheme(value) ? value : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

let current: Theme = typeof window === "undefined" ? DEFAULT_THEME : readStored();

/** Puts the theme on <html data-theme>, where index.css swaps the palette. */
function apply(theme: Theme) {
  if (typeof document !== "undefined") document.documentElement.dataset.theme = theme;
}

/** Call once before the first render so the page never flashes the wrong theme. */
export function initTheme() {
  apply(current);
}

export function getTheme(): Theme {
  return current;
}

export function setTheme(theme: Theme) {
  current = theme;
  apply(theme);
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab changed the theme.
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY && isTheme(e.newValue)) {
      current = e.newValue;
      apply(current);
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useTheme(): [Theme, (theme: Theme) => void] {
  const theme = useSyncExternalStore(subscribe, getTheme, () => DEFAULT_THEME);
  return [theme, setTheme];
}
