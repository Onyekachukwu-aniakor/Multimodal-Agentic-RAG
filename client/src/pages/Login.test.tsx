import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { App } from "../App";
import { AuthProvider } from "../auth/AuthContext";
import { server, testUser } from "../test/server";

function renderAt(path: string) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const noSession = http.post("*/api/v1/auth/refresh", () =>
  HttpResponse.json({ error: { code: "UNAUTHORIZED", message: "No active session" } }, { status: 401 }),
);
const meOk = http.get("*/api/v1/auth/me", () => HttpResponse.json({ user: testUser }));
const noDocuments = [
  http.get("*/api/v1/documents", () => HttpResponse.json({ documents: [] })),
  http.get("*/api/v1/threads", () => HttpResponse.json({ threads: [] })),
];

describe("login flow", () => {
  it("shows signed-out visitors the home page", async () => {
    server.use(noSession);
    renderAt("/");
    expect(await screen.findByRole("heading", { level: 1, name: /Ask your files anything/ })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Log in" })[0]).toHaveAttribute("href", "/login");
  });

  it("sends signed-out visitors of the app to the login page", async () => {
    server.use(noSession);
    renderAt("/chat");
    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
  });

  it("shows and hides the password", async () => {
    server.use(noSession);
    renderAt("/login");
    const input = await screen.findByLabelText("Password");
    expect(input).toHaveAttribute("type", "password");
    await userEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(input).toHaveAttribute("type", "text");
    await userEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(input).toHaveAttribute("type", "password");
  });

  it("validates with the shared schema before calling the API", async () => {
    server.use(noSession);
    renderAt("/login");
    await userEvent.click(await screen.findByRole("button", { name: "Log in" }));
    expect(await screen.findByText("Enter a valid email address")).toBeInTheDocument();
    expect(screen.getByText("Enter your password")).toBeInTheDocument();
  });

  it("shows the server's message on wrong credentials", async () => {
    server.use(
      noSession,
      http.post("*/api/v1/auth/login", () =>
        HttpResponse.json({ error: { code: "UNAUTHORIZED", message: "Invalid email or password" } }, { status: 401 }),
      ),
    );
    renderAt("/login");
    await userEvent.type(await screen.findByLabelText("Email"), "alice@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "wrong-password");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password");
  });

  it("logs in and lands on the home page", async () => {
    server.use(
      noSession,
      meOk,
      ...noDocuments,
      http.post("*/api/v1/auth/login", () => HttpResponse.json({ accessToken: "tok", user: testUser })),
    );
    renderAt("/login");
    await userEvent.type(await screen.findByLabelText("Email"), "alice@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "correct horse battery");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByRole("heading", { name: /Hi Alice/ })).toBeInTheDocument();
  });

  it("restores an existing session on load", async () => {
    server.use(meOk, ...noDocuments, http.post("*/api/v1/auth/refresh", () => HttpResponse.json({ accessToken: "tok", user: testUser })));
    renderAt("/");
    expect(await screen.findByRole("heading", { name: /Hi Alice/ })).toBeInTheDocument();
  });
});
