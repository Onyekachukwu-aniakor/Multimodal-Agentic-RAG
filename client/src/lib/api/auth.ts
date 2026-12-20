import {
  AuthResponseSchema,
  MeResponseSchema,
  type AuthResponse,
  type LoginRequest,
  type PublicUser,
  type RegisterRequest,
} from "@mrag/shared";
import { api, refreshSession } from "../http/axios";
import { tokenStore } from "../http/tokenStore";

export async function register(input: RegisterRequest): Promise<AuthResponse> {
  const session = AuthResponseSchema.parse((await api.post("/auth/register", input)).data);
  tokenStore.set(session.accessToken);
  return session;
}

export async function login(input: LoginRequest): Promise<AuthResponse> {
  const session = AuthResponseSchema.parse((await api.post("/auth/login", input)).data);
  tokenStore.set(session.accessToken);
  return session;
}

/** Restores a session from the refresh cookie (shared single-flight refresh). */
export const refresh = refreshSession;

export async function logout(): Promise<void> {
  try {
    await api.post("/auth/logout");
  } finally {
    tokenStore.clear();
  }
}

export async function me(signal?: AbortSignal): Promise<PublicUser> {
  return MeResponseSchema.parse((await api.get("/auth/me", { signal })).data).user;
}
