import axios, { type AxiosError, type InternalAxiosRequestConfig } from "axios";
import { AuthResponseSchema, type AuthResponse } from "@mrag/shared";
import { tokenStore } from "./tokenStore";

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "/api/v1";
const TIMEOUT_MS = 30_000;

export const api = axios.create({ baseURL: API_BASE_URL, withCredentials: true, timeout: TIMEOUT_MS });

/** Endpoints whose 401 means "bad credentials / no session", not "access token expired". */
const NO_REFRESH = ["/auth/login", "/auth/register", "/auth/refresh", "/auth/logout"];

type RetriableConfig = InternalAxiosRequestConfig & { _retried?: boolean };

let refreshInFlight: Promise<AuthResponse> | null = null;
let onAuthFailure: () => void = () => {};

/** AuthContext registers what to do when the session can't be renewed (sign the user out). */
export function setAuthFailureHandler(handler: () => void): void {
  onAuthFailure = handler;
}

/** The session can't be renewed: forget the token and sign the user out. Also used by stream.ts. */
export function endSession(): void {
  tokenStore.clear();
  onAuthFailure();
}

/** The Web Locks lock that makes tabs of the app refresh one after another. */
export const REFRESH_LOCK = "mrag-auth-refresh";

/**
 * Runs `fn` holding a lock shared by every tab of the app (Web Locks), so only one tab refreshes at a time.
 * Without it, two tabs loading together send the same refresh cookie at once: the server takes that as token
 * reuse and ends the session in both (seen on production, 2026-12-22). The next tab waits, then sends the cookie
 * the first refresh just set. Browsers without Web Locks run `fn` directly.
 */
function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  return locks ? locks.request(REFRESH_LOCK, fn) : fn();
}

/**
 * Exchanges the refresh cookie for a new access token.
 * Only ONE request runs at a time: every caller in this tab that arrives while it's in flight gets the
 * same promise, and other tabs wait for the lock. Parallel refreshes would trip the server's reuse
 * detection and log the user out.
 */
export function refreshSession(): Promise<AuthResponse> {
  refreshInFlight ??= withRefreshLock(() =>
    axios.post(`${API_BASE_URL}/auth/refresh`, null, { withCredentials: true, timeout: TIMEOUT_MS }),
  )
    .then((res) => {
      const session = AuthResponseSchema.parse(res.data);
      tokenStore.set(session.accessToken);
      return session;
    })
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

api.interceptors.request.use((config) => {
  const token = tokenStore.get();
  if (token && !config.headers.has("Authorization")) {
    config.headers.set("Authorization", `Bearer ${token}`);
  }
  return config;
});

api.interceptors.response.use(undefined, async (error: AxiosError) => {
  const config = error.config as RetriableConfig | undefined;
  const path = config?.url ?? "";
  if (error.response?.status !== 401 || !config || config._retried || NO_REFRESH.some((p) => path.startsWith(p))) {
    throw error;
  }
  config._retried = true;

  const sent = String(config.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const current = tokenStore.get();
  let token: string;
  try {
    // Another request already refreshed while this one was in flight: reuse its token.
    token = current && current !== sent ? current : (await refreshSession()).accessToken;
  } catch {
    // The refresh failed: the session is over.
    endSession();
    throw error;
  }
  config.headers.set("Authorization", `Bearer ${token}`);
  return api(config); // retried once; a second 401 is passed to the caller
});
