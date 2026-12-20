/**
 * The access token lives here, in memory only: never localStorage or sessionStorage.
 * A page reload loses it; AuthContext gets a new one from /auth/refresh (httpOnly cookie).
 */
type Listener = (token: string | null) => void;

let accessToken: string | null = null;
const listeners = new Set<Listener>();

export const tokenStore = {
  get(): string | null {
    return accessToken;
  },
  set(token: string): void {
    accessToken = token;
    listeners.forEach((l) => l(accessToken));
  },
  clear(): void {
    if (accessToken === null) return;
    accessToken = null;
    listeners.forEach((l) => l(accessToken));
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
