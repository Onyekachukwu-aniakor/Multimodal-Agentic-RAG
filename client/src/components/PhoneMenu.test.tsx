import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { renderApp } from "../test/render";
import { server } from "../test/server";

const panel = () => document.getElementById("phone-menu");

describe("the phone menu", () => {
  beforeEach(() => {
    server.use(
      http.get("*/api/v1/threads", () => HttpResponse.json({ threads: [] })),
      http.get("*/api/v1/documents", () => HttpResponse.json({ documents: [] })),
    );
  });

  it("opens the library, and closes after a choice, on Escape and on a tap outside", async () => {
    renderApp("/chat");
    const button = await screen.findByRole("button", { name: "Menu" });
    expect(panel()).toBeNull();
    await userEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{Escape}");
    expect(panel()).toBeNull();
    expect(button).toHaveFocus();
    await userEvent.click(button);
    await userEvent.click(document.body);
    expect(panel()).toBeNull();
    await userEvent.click(button);
    await userEvent.click(within(panel()!).getByRole("link", { name: "Library" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/library");
    expect(panel()).toBeNull();
  });

  it("logs out", async () => {
    let loggedOut = false;
    server.use(
      http.post("*/api/v1/auth/logout", () => {
        loggedOut = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp("/chat");
    await userEvent.click(await screen.findByRole("button", { name: "Menu" }));
    await userEvent.click(within(panel()!).getByRole("button", { name: "Log out" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Menu" })).toBeNull());
    expect(loggedOut).toBe(true);
  });
});
