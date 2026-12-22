import { useQueryClient } from "@tanstack/react-query";
import { NavLink, Outlet } from "react-router";
import { useAuth } from "../auth/AuthContext";
import { Logo } from "./brand/Logo";
import { ThemeSwitcher } from "./ThemeSwitcher";
import { Button } from "./ui/Button";

const navClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-lg px-3 py-1.5 text-sm font-medium transition ${isActive ? "bg-brand-50 text-brand-ink-strong" : "text-slate-600 hover:text-slate-900"}`;

/** The signed-in layout: top bar with navigation and the account, then the page. */
export function AppShell() {
  const { user, logout } = useAuth();
  const qc = useQueryClient();

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-surface/80 px-4 py-2 backdrop-blur">
        <div className="flex items-center gap-6">
          <Logo to="/chat" size={30} />
          <nav aria-label="Main" className="flex gap-1">
            <NavLink to="/chat" className={navClass}>
              Chat
            </NavLink>
            <NavLink to="/library" className={navClass}>
              Library
            </NavLink>
          </nav>
        </div>
        <div className="flex items-center gap-3 text-sm text-slate-600">
          <ThemeSwitcher size="sm" />
          <span className="hidden md:inline">{user?.email}</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              // Cached documents and conversations belong to this user: drop them.
              void logout().finally(() => qc.clear())
            }
          >
            Log out
          </Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <Outlet />
      </div>
    </div>
  );
}
