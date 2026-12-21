import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AnswerMarkdown } from "./Markdown";

describe("AnswerMarkdown", () => {
  it("renders Markdown formatting, lists and tables", () => {
    const text = "The **total** is *high*.\n\n- first\n- second\n\n| A | B |\n|---|---|\n| 1 | 2 |";
    const { container } = render(<AnswerMarkdown text={text} />);
    expect(screen.getByText("total").tagName).toBe("STRONG");
    expect(screen.getByText("high").tagName).toBe("EM");
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["first", "second"]);
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(container.textContent).not.toContain("**");
  });

  it("turns [n] into citation buttons, inside formatting too, but not in code or past the source count", async () => {
    const onCite = vi.fn();
    render(
      <AnswerMarkdown
        text={"Revenue grew **12% [1]**, see `arr[2]` and [3].\n\n- item [2]"}
        sourceCount={2}
        citeLabel={(n) => `Source ${n}`}
        onCite={onCite}
      />,
    );
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Source 1", "Source 2"]);
    expect(screen.getByText("arr[2]").tagName).toBe("CODE");
    expect(screen.getByText(/and \[3\]\./)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Source 2" }));
    expect(onCite).toHaveBeenCalledWith(2);
  });

  it("leaves [n] as text without a cite handler, ignores raw HTML and opens links in a new tab", () => {
    const { container } = render(<AnswerMarkdown text={"See [1] <img src=x onerror=alert(1)> [docs](https://example.com)"} sourceCount={1} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    const link = screen.getByRole("link", { name: "docs" });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });
});
