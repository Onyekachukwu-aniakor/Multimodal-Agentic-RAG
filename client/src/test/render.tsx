import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { MemoryRouter, useLocation } from "react-router";
import { App } from "../App";
import { AuthProvider } from "../auth/AuthContext";
import { server, testUser } from "./server";

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

/** The whole app at `path`, signed in as testUser (the session is restored from the refresh cookie). */
export function renderApp(path: string) {
  server.use(http.post("*/api/v1/auth/refresh", () => HttpResponse.json({ accessToken: "tok", user: testUser })));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <App />
        </AuthProvider>
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

export const ids = {
  thread: "665f1c2e8b3e4a0012345679",
  doc: "665f1c2e8b3e4a001234567a",
  doc2: "665f1c2e8b3e4a001234567b",
};

export function makeDocument(over: Record<string, unknown> = {}) {
  return {
    id: ids.doc,
    filename: "report.pdf",
    mimeType: "application/pdf",
    kind: "pdf",
    sizeBytes: 250_000,
    pageCount: 3,
    status: "ready",
    progress: { stage: "done", done: 5, total: 5 },
    chunkCount: 5,
    createdAt: "2026-12-20T10:00:00.000Z",
    ...over,
  };
}

export function makeThread(over: Record<string, unknown> = {}) {
  return {
    id: ids.thread,
    title: "How did revenue do?",
    turnCount: 1,
    lastMessageAt: "2026-12-21T10:00:00.000Z",
    createdAt: "2026-12-21T10:00:00.000Z",
    ...over,
  };
}

export const pdfSource = {
  chunkId: "c1",
  documentId: ids.doc,
  filename: "report.pdf",
  modality: "pdf_page",
  text: "Revenue grew 12% in Q3.",
  page: 2,
  score: 0.8,
};
