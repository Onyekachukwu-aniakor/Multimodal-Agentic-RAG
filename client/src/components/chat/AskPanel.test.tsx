import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "../../test/server";
import { AskPanel } from "./AskPanel";

function renderPanel() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AskPanel />
    </QueryClientProvider>,
  );
}

describe("AskPanel", () => {
  it("sends the question through Axios and shows the answer with its cited sources", async () => {
    let body: unknown;
    server.use(
      http.post("*/api/v1/chat", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({
          answer: "Revenue grew 12%[1].",
          threadId: "t-1",
          sources: [
            { chunkId: "c1", documentId: "d1", filename: "report.pdf", modality: "pdf_page", text: "Revenue grew 12% in Q3.", page: 2, score: 0.8 },
          ],
        });
      }),
    );
    renderPanel();
    await userEvent.type(screen.getByLabelText("Question"), "  How did revenue do?  ");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));

    expect(await screen.findByText("Revenue grew 12%[1].")).toBeInTheDocument();
    expect(screen.getByText("[1] report.pdf, page 2")).toBeInTheDocument();
    expect(body).toEqual({ message: "How did revenue do?" });
  });

  it("shows the API's error message", async () => {
    server.use(
      http.post("*/api/v1/chat", () =>
        HttpResponse.json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong" } }, { status: 500 }),
      ),
    );
    renderPanel();
    await userEvent.type(screen.getByLabelText("Question"), "Hi");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
  });
});
