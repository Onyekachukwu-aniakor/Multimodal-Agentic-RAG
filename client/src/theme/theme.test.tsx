import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { ThemeSwitcher } from "../components/ThemeSwitcher";
import { DEFAULT_THEME, initTheme, setTheme } from "./theme";

describe("themes", () => {
  beforeEach(() => {
    localStorage.clear();
    setTheme(DEFAULT_THEME);
  });

  it("defaults to dark", () => {
    expect(DEFAULT_THEME).toBe("dark");
    initTheme();
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("switches the theme and remembers it", async () => {
    render(<ThemeSwitcher />);
    expect(screen.getByRole("button", { name: "Dark theme" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Sunset theme" }));
    expect(document.documentElement.dataset.theme).toBe("sunset");
    expect(localStorage.getItem("mrag-theme")).toBe("sunset");
    expect(screen.getByRole("button", { name: "Sunset theme" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Light theme" }));
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("offers the same themes in a dropdown for phones", async () => {
    render(<ThemeSwitcher />);
    const dropdown = screen.getByRole("combobox", { name: "Theme" });
    expect(dropdown).toHaveValue("dark");
    await userEvent.selectOptions(dropdown, "Sunset");
    expect(document.documentElement.dataset.theme).toBe("sunset");
    expect(localStorage.getItem("mrag-theme")).toBe("sunset");
    expect(screen.getByRole("button", { name: "Sunset theme" })).toHaveAttribute("aria-pressed", "true");
  });
});
