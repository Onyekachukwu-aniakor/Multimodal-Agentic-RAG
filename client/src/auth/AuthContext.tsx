import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { LoginRequest, PublicUser, RegisterRequest } from "@mrag/shared";
import * as authApi from "../lib/api/auth";
import { setAuthFailureHandler } from "../lib/http/axios";
import { tokenStore } from "../lib/http/tokenStore";

type AuthStatus = "loading" | "authenticated" | "anonymous";

type AuthContextValue = {
  status: AuthStatus;
  user: PublicUser | null;
  login: (input: LoginRequest) => Promise<void>;
  register: (input: RegisterRequest) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>("loading");

  const signedIn = useCallback((u: PublicUser) => {
    setUser(u);
    setStatus("authenticated");
  }, []);
  const signedOut = useCallback(() => {
    tokenStore.clear();
    setUser(null);
    setStatus("anonymous");
  }, []);

  useEffect(() => {
    // When a refresh fails mid-session, ProtectedRoute sends the user to /login.
    setAuthFailureHandler(signedOut);
    let active = true;
    // Restore the session from the refresh cookie on app load.
    authApi
      .refresh()
      .then((s) => active && signedIn(s.user))
      .catch(() => active && signedOut());
    return () => {
      active = false;
    };
  }, [signedIn, signedOut]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      login: async (input) => signedIn((await authApi.login(input)).user),
      register: async (input) => signedIn((await authApi.register(input)).user),
      logout: async () => {
        try {
          await authApi.logout();
        } finally {
          signedOut();
        }
      },
    }),
    [status, user, signedIn, signedOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
