import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { server } from "../test/server";
import { frame, sseResponse } from "../test/sse";
import { ids, makeDocument, makeThread, pdfSource, renderApp } from "../test/render";

const transcript = [
  { id: "u1", role: "user", content: "How did revenue do?", createdAt: "2026-12-21T10:00:00.000Z" },
  { id: "m1", role: "assistant", content: "Revenue grew 12%.[1]", sources: [pdfSource], createdAt: "2026-12-21T10:00:01.000Z" },
];

function baseHandlers(threads: unknown[] = []) {
  server.use(
    http.get("*/api/v1/documents", () => HttpResponse.json({ documents: [makeDocument(), makeDocument({ id: ids.doc2, filename: "notes.md", kind: "text" })] })),
    http.get("*/api/v1/threads", () => HttpResponse.json({ threads })),
  );
}

const location = () => screen.getByTestId("location").textContent;

afterEach(() => vi.restoreAllMocks());

describe("chat page", () => {
  it("starts a conversation, streams the answer, then moves to the new thread's URL", async () => {
    const bodies: unknown[] = [];
    let threads: unknown[] = [];
    baseHandlers();
    server.use(
      http.get("*/api/v1/threads", () => HttpResponse.json({ threads })),
      http.post("*/api/v1/chat/stream", async ({ request }) => {
        bodies.push(await request.json());
        threads = [makeThread()];
        return sseResponse([
          frame("step", { name: "search" }),
          frame("token", { text: "Revenue grew 12%." }),
          frame("step", { name: "check" }),
          frame("sources", { sources: [pdfSource] }),
          frame("done", { threadId: ids.thread, messageId: "m1", answer: "Revenue grew 12%.[1]" }),
        ]);
      }),
    );
    renderApp("/chat");
    expect(await screen.findByRole("heading", { name: /Hi Alice/ })).toBeInTheDocument();
    expect(await screen.findByText(/Ask about your 2 documents/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Question"), "How did revenue do?{Enter}");

    const answer = await screen.findByText("Revenue grew 12%.");
    expect(answer).toBeInTheDocument();
    expect(bodies).toEqual([{ message: "How did revenue do?" }]);
    await waitFor(() => expect(location()).toBe(`/chat/${ids.thread}`));
    // The transcript stays on screen (seeded into the cache, no reload), and the sidebar lists the thread.
    expect(screen.getByText("Revenue grew 12%.")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /How did revenue do\?/ })).toHaveAttribute("aria-current", "page");
  });

  it("loads a conversation, links citations to source cards, and continues on the same thread", async () => {
    const bodies: unknown[] = [];
    baseHandlers([makeThread()]);
    server.use(
      http.get(`*/api/v1/threads/${ids.thread}`, () => HttpResponse.json({ thread: makeThread(), messages: transcript })),
      http.post("*/api/v1/chat/stream", async ({ request }) => {
        bodies.push(await request.json());
        return sseResponse([frame("sources", { sources: [] }), frame("done", { threadId: ids.thread, messageId: "m2", answer: "Costs were flat." })]);
      }),
    );
    renderApp(`/chat/${ids.thread}`);

    const cite = await screen.findByRole("button", { name: "Source 1: report.pdf, page 2" });
    const card = screen.getByText("Revenue grew 12% in Q3.").closest("li")!;
    expect(card).not.toHaveClass("border-brand-500");
    await userEvent.click(cite);
    expect(card).toHaveClass("border-brand-500");
    expect(within(card).getByRole("button", { name: "Open page 2" })).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Document details" })).toHaveAttribute("href", `/library/${ids.doc}`);

    await userEvent.type(screen.getByLabelText("Question"), "And costs?");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Costs were flat.")).toBeInTheDocument();
    expect(bodies).toEqual([{ message: "And costs?", threadId: ids.thread }]);
  });

  it("limits the search to the documents picked (or the one in ?doc=)", async () => {
    const bodies: unknown[] = [];
    baseHandlers();
    server.use(
      http.post("*/api/v1/chat/stream", async ({ request }) => {
        bodies.push(await request.json());
        return sseResponse([frame("error", { code: "INTERNAL_ERROR", message: "Something went wrong" })]);
      }),
    );
    renderApp(`/chat?doc=${ids.doc}`);
    expect(await screen.findByRole("button", { name: /Search in: report\.pdf/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /Search in:/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: "notes.md" }));
    expect(screen.getByRole("button", { name: /Search in: 2 documents/ })).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Question"), "Summarise{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
    expect(bodies).toEqual([{ message: "Summarise", documentIds: [ids.doc, ids.doc2] }]);
  });

  it("stops an answer", async () => {
    baseHandlers();
    server.use(
      http.post("*/api/v1/chat/stream", ({ request }) => {
        // A stream that never finishes, closed when the client aborts.
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(frame("step", { name: "search" })));
            request.signal.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
          },
        });
        return new HttpResponse(body, { headers: { "Content-Type": "text/event-stream" } });
      }),
    );
    renderApp("/chat");
    await userEvent.type(await screen.findByLabelText("Question"), "Tell me everything{Enter}");
    expect(await screen.findByText("Searching your documents…")).toBeInTheDocument();
    const graph = screen.getByRole("list", { name: "Agent steps" });
    expect(within(graph).getByText("Search").closest("li")).toHaveAttribute("aria-current", "step");
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByText("You stopped this answer.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
  });

  it("opens a cited PDF at its page through the authenticated file endpoint", async () => {
    baseHandlers([makeThread()]);
    let auth: string | null = null;
    server.use(
      http.get(`*/api/v1/threads/${ids.thread}`, () => HttpResponse.json({ thread: makeThread(), messages: transcript })),
      http.get(`*/api/v1/documents/${ids.doc}/file`, ({ request }) => {
        auth = request.headers.get("authorization");
        return new HttpResponse("%PDF-1.7", { headers: { "Content-Type": "application/pdf" } });
      }),
    );
    const tab = { location: { href: "" }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    URL.createObjectURL = vi.fn(() => "blob:http://localhost/abc");
    URL.revokeObjectURL = vi.fn();

    renderApp(`/chat/${ids.thread}`);
    await userEvent.click(await screen.findByRole("button", { name: "Open page 2" }));
    await waitFor(() => expect(tab.location.href).toBe("blob:http://localhost/abc#page=2"));
    expect(auth).toBe("Bearer tok");
  });

  it("deletes a conversation from the sidebar after confirming", async () => {
    let threads = [makeThread()];
    let deleted = false;
    baseHandlers();
    server.use(
      http.get("*/api/v1/threads", () => HttpResponse.json({ threads })),
      http.get(`*/api/v1/threads/${ids.thread}`, () => HttpResponse.json({ thread: makeThread(), messages: transcript })),
      http.delete(`*/api/v1/threads/${ids.thread}`, () => {
        deleted = true;
        threads = [];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp(`/chat/${ids.thread}`);
    await userEvent.click(await screen.findByRole("button", { name: "Delete conversation How did revenue do?" }));
    expect(deleted).toBe(false);
    await userEvent.click(within(screen.getByRole("navigation", { name: "Conversations" })).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(location()).toBe("/chat"));
    expect(deleted).toBe(true);
    expect(await screen.findByText("No conversations yet.")).toBeInTheDocument();
  });

  it("rates an answer: shows the saved rating, switches to thumbs down and sends a comment", async () => {
    const bodies: unknown[] = [];
    baseHandlers([makeThread()]);
    server.use(
      http.get(`*/api/v1/threads/${ids.thread}`, () =>
        HttpResponse.json({ thread: makeThread(), messages: [transcript[0], { ...transcript[1], feedback: { rating: "up" } }] }),
      ),
      http.post("*/api/v1/feedback", async ({ request }) => {
        const body = (await request.json()) as { messageId: string; rating: string; comment?: string };
        bodies.push(body);
        return HttpResponse.json({ messageId: body.messageId, feedback: { rating: body.rating, ...(body.comment ? { comment: body.comment } : {}) } });
      }),
    );
    renderApp(`/chat/${ids.thread}`);

    const good = await screen.findByRole("button", { name: "Good answer" });
    const bad = screen.getByRole("button", { name: "Bad answer" });
    expect(good).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("Thanks for the feedback.")).not.toBeInTheDocument();

    await userEvent.click(bad);
    await waitFor(() => expect(bad).toHaveAttribute("aria-pressed", "true"));
    expect(good).toHaveAttribute("aria-pressed", "false");
    await userEvent.type(screen.getByLabelText("What was wrong? (optional)"), "It cites the wrong quarter.");
    await userEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    expect(await screen.findByText("Thanks, your note was saved.")).toBeInTheDocument();
    expect(screen.queryByLabelText("What was wrong? (optional)")).not.toBeInTheDocument();
    expect(bodies).toEqual([
      { threadId: ids.thread, messageId: "m1", rating: "down" },
      { threadId: ids.thread, messageId: "m1", rating: "down", comment: "It cites the wrong quarter." },
    ]);
  });

  it("says so when a conversation doesn't exist", async () => {
    baseHandlers();
    server.use(
      http.get(`*/api/v1/threads/${ids.thread}`, () =>
        HttpResponse.json({ error: { code: "NOT_FOUND", message: "Conversation not found" } }, { status: 404 }),
      ),
    );
    renderApp(`/chat/${ids.thread}`);
    expect(await screen.findByText("This conversation doesn't exist any more.")).toBeInTheDocument();
  });
});
