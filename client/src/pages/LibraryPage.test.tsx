import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { server } from "../test/server";
import { ids, makeDocument, renderApp } from "../test/render";

const blob = vi.hoisted(() => ({ put: vi.fn() }));
vi.mock("@vercel/blob/client", () => ({ put: blob.put }));

beforeEach(() => {
  blob.put.mockReset();
});

describe("library page", () => {
  it("lists documents with their processing progress, and filters them", async () => {
    server.use(
      http.get("*/api/v1/documents", () =>
        HttpResponse.json({
          documents: [
            makeDocument({ status: "processing", progress: { stage: "embedding", done: 2, total: 8 } }),
            makeDocument({ id: ids.doc2, filename: "notes.md", kind: "text", mimeType: "text/markdown", pageCount: undefined }),
          ],
        }),
      ),
    );
    renderApp("/library");
    const list = await screen.findByRole("list", { name: "Documents" });
    expect(within(list).getByText("Processing · Indexing")).toBeInTheDocument();
    expect(within(list).getByRole("progressbar", { name: "Processing report.pdf" })).toHaveAttribute("aria-valuenow", "25");
    expect(within(list).getByRole("link", { name: "Ask about notes.md" })).toHaveAttribute("href", `/chat?doc=${ids.doc2}`);
    expect(within(list).queryByRole("link", { name: "Ask about report.pdf" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Text" }));
    expect(screen.queryByText("report.pdf")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "All" }));
    await userEvent.type(screen.getByLabelText("Search documents"), "REPORT");
    expect(screen.getByText("report.pdf")).toBeInTheDocument();
    expect(screen.queryByText("notes.md")).not.toBeInTheDocument();
  });

  it("uploads files one by one with progress, and rejects unsupported ones", async () => {
    let documents: unknown[] = [];
    const registered: unknown[] = [];
    let release!: () => void;
    server.use(
      http.get("*/api/v1/documents", () => HttpResponse.json({ documents })),
      http.post("*/api/v1/uploads/token", async ({ request }) => {
        const body = (await request.json()) as { filename: string };
        return HttpResponse.json({ clientToken: "ct", pathname: `users/u/uploads/${body.filename}`, contentType: "application/pdf", access: "private" });
      }),
      http.post("*/api/v1/documents", async ({ request }) => {
        registered.push(await request.json());
        const doc = makeDocument({ status: "uploaded", progress: { stage: "", done: 0, total: 0 } });
        documents = [doc];
        return HttpResponse.json({ document: doc }, { status: 201 });
      }),
    );
    blob.put.mockImplementation(async (...args: unknown[]) => {
      (args[2] as { onUploadProgress: (p: { percentage: number }) => void }).onUploadProgress({ percentage: 40 });
      await new Promise<void>((r) => (release = r));
      return {};
    });

    renderApp("/library");
    expect(await screen.findByText("No documents yet. Upload one to get started.")).toBeInTheDocument();
    await userEvent.upload(screen.getByLabelText("Choose files to upload"), [
      new File(["%PDF"], "report.pdf", { type: "application/pdf" }),
      new File(["x"], "photo.heic", { type: "image/heic" }),
    ], { applyAccept: false });

    expect(await screen.findByRole("progressbar", { name: "Uploading report.pdf" })).toHaveAttribute("aria-valuenow", "40");
    expect(screen.getByText("Uploading 40%")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/Unsupported file type/);

    release();
    await waitFor(() => expect(screen.queryByRole("progressbar", { name: "Uploading report.pdf" })).not.toBeInTheDocument());
    expect(registered).toEqual([{ pathname: "users/u/uploads/report.pdf", filename: "report.pdf" }]);
    expect(await screen.findByRole("link", { name: "report.pdf" })).toBeInTheDocument();
    expect(screen.getByText("Queued")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Dismiss photo.heic" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("deletes a document after confirming", async () => {
    let documents = [makeDocument()];
    server.use(
      http.get("*/api/v1/documents", () => HttpResponse.json({ documents })),
      http.delete(`*/api/v1/documents/${ids.doc}`, () => {
        documents = [];
        return HttpResponse.json({ document: makeDocument({ status: "deleting" }) }, { status: 202 });
      }),
    );
    renderApp("/library");
    await userEvent.click(await screen.findByRole("button", { name: "Delete report.pdf" }));
    await userEvent.click(within(screen.getByRole("list", { name: "Documents" })).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("No documents yet. Upload one to get started.")).toBeInTheDocument();
  });
});

describe("document page", () => {
  it("shows the document's details and lets you ask about it or delete it", async () => {
    let deleted = false;
    server.use(
      http.get(`*/api/v1/documents/${ids.doc}`, () => HttpResponse.json({ document: makeDocument() })),
      http.get("*/api/v1/documents", () => HttpResponse.json({ documents: [] })),
      http.delete(`*/api/v1/documents/${ids.doc}`, () => {
        deleted = true;
        return HttpResponse.json({ document: makeDocument({ status: "deleting" }) }, { status: 202 });
      }),
    );
    renderApp(`/library/${ids.doc}`);
    expect(await screen.findByRole("heading", { name: "report.pdf" })).toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();
    expect(screen.getByText("Passages indexed").nextSibling).toHaveTextContent("5");
    expect(screen.getByRole("link", { name: "Ask about this document" })).toHaveAttribute("href", `/chat?doc=${ids.doc}`);

    await userEvent.click(screen.getByRole("button", { name: "Delete report.pdf" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete for good" }));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/library$/));
    expect(deleted).toBe(true);
  });

  it("says so when the document doesn't exist", async () => {
    server.use(
      http.get(`*/api/v1/documents/${ids.doc}`, () => HttpResponse.json({ error: { code: "NOT_FOUND", message: "Document not found" } }, { status: 404 })),
    );
    renderApp(`/library/${ids.doc}`);
    expect(await screen.findByText("This document doesn't exist any more.")).toBeInTheDocument();
  });
});
