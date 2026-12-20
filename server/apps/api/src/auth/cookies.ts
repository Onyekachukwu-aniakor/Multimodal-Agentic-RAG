import type { CookieOptions, Response } from "express";
import { authConfig } from "../config.js";

export const REFRESH_COOKIE = "mrag_rt";

function options(): CookieOptions {
  return {
    httpOnly: true,
    secure: authConfig().isProduction,
    sameSite: "strict",
    // Only the auth routes ever receive the refresh token.
    path: "/api/v1/auth",
  };
}

export function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE, token, { ...options(), maxAge: authConfig().refreshTtlMs });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, options());
}
