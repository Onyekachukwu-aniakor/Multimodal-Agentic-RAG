import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "../../test/server";
import { frame, sseResponse } from "../../test/sse";
import { AskPanel } from "./AskPanel";

const threadId = "665f1c2e8b3e4a0012345679";
const source = { chunkId: "c1", documentId: "d1", filename: "report.pdf", modality: "pdf_page", text: "Revenue grew 12% in Q3.", page: 2, score: 0.8 };

describe("AskPanel", () => {
  it("streams an answer, shows its sources, and sends follow-ups on the same thread", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post("*/api/v1/chat/stream", async ({ request }) => {
        bodies.push(await request.json());
        const n = bodies.length;
        return sseResponse([
          frame("token", { text: "Let me check." }),
          frame("step", { name: "search" }), // clears the draft
          frame("token", { text: "Revenue grew 12%." }),
          frame("step", { name: "check" }),
          frame("sources", { sources: [source] }),
          frame("done", { threadId, messageId: `m${n}`, answer: n === 1 ? "Revenue grew 12%.[1]" : "Costs were flat.[1]" }),
        ]);
      }),
    );
    render(<AskPanel />);
    await userEvent.type(screen.getByLabelText("Question"), "  How did revenue do?  ");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));

    expect(await screen.findByText("Revenue grew 12%.[1]")).toBeInTheDocument();
    expect(screen.getByText("[1] report.pdf, page 2")).toBeInTheDocument();
    expect(screen.queryByText("Let me check.")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Question"), "And costs?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByText("Costs were flat.[1]")).toBeInTheDocument();
    expect(bodies).toEqual([{ message: "How did revenue do?" }, { message: "And costs?", threadId }]);

    await userEvent.click(screen.getByRole("button", { name: "New conversation" }));
    expect(screen.queryByText("Costs were flat.[1]")).not.toBeInTheDocument();
  });

  it("shows an error sent on the stream", async () => {
    server.use(
      http.post("*/api/v1/chat/stream", () => sseResponse([frame("error", { code: "INTERNAL_ERROR", message: "Something went wrong" })])),
    );
    render(<AskPanel />);
    await userEvent.type(screen.getByLabelText("Question"), "Hi");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
  });
});
