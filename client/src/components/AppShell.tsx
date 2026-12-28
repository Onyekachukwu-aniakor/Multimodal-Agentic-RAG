import { useQueryClient } from "@tanstack/react-query";
import { NavLink, Outlet } from "react-router";
import { useAuth } from "../auth/AuthContext";
import { Logo } from "./brand/Logo";
import { ThemeSwitcher } from "./ThemeSwitcher";
import { Button } from "./ui/Button";

const navClass = ({ isActive }: { isActive: boolean }) =>
  `flex-1 rounded-lg px-3 py-2 text-center text-sm font-medium transition sm:flex-none sm:py-1.5 ${isActive ? "bg-brand-50 text-brand-ink-strong" : "text-slate-600 hover:text-slate-900"}`;

/** The signed-in layout: top bar with navigation and the account, then the page. On phones the navigation is a second line, so everything fits. */
export function AppShell() {
  const { user, logout } = useAuth();
  const qc = useQueryClient();

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-slate-200 bg-surface/80 px-3 py-2 backdrop-blur sm:flex-nowrap sm:gap-x-6 sm:px-4">
        <Logo to="/chat" size={30} />
        <nav aria-label="Main" className="order-last flex basis-full gap-1 sm:order-none sm:basis-auto">
          <NavLink to="/chat" className={navClass}>
            Chat
          </NavLink>
          <NavLink to="/library" className={navClass}>
            Library
          </NavLink>
        </nav>
        <div className="ml-auto flex items-center gap-1 text-sm text-slate-600 sm:gap-3">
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
