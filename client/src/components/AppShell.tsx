import { useQueryClient } from "@tanstack/react-query";
import { NavLink, Outlet } from "react-router";
import { useAuth } from "../auth/AuthContext";
import { Logo } from "./brand/Logo";
import { ThemeSwitcher } from "./ThemeSwitcher";
import { Button } from "./ui/Button";

const navClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-full px-2 py-2 text-xs font-medium transition min-[380px]:px-2.5 sm:rounded-lg sm:px-3 sm:py-1.5 sm:text-sm ${isActive ? "bg-brand-50 text-brand-ink-strong" : "text-slate-600 hover:text-slate-900"}`;

/** The signed-in layout: top bar with navigation and the account, then the page. On phones everything is smaller and closer together, so it fits on one line from 320px. */
export function AppShell() {
  const { user, logout } = useAuth();
  const qc = useQueryClient();

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex shrink-0 items-center gap-1 border-b border-slate-200 bg-surface/80 px-2 py-2 backdrop-blur sm:gap-6 sm:px-4">
        <Logo to="/chat" size={30} compact />
        <nav aria-label="Main" className="flex sm:gap-1">
          <NavLink to="/chat" className={navClass}>
            Chat
          </NavLink>
          <NavLink to="/library" className={navClass}>
            Library
          </NavLink>
        </nav>
        <div className="ml-auto flex items-center text-sm text-slate-600 sm:gap-3">
          <ThemeSwitcher size="sm" compact />
          <span className="hidden md:inline">{user?.email}</span>
          <Button
            variant="ghost"
            size="sm"
            className="whitespace-nowrap max-sm:px-1.5 max-sm:py-2"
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
