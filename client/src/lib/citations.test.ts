import { describe, expect, it } from "vitest";
import { splitCitations } from "./citations";

describe("splitCitations", () => {
  it("splits markers that match a source and keeps the rest as text", () => {
    expect(splitCitations("Revenue grew 12%.[1] Costs fell [2][3] in [2024].", 2)).toEqual([
      { type: "text", text: "Revenue grew 12%." },
      { type: "cite", n: 1 },
      { type: "text", text: " Costs fell " },
      { type: "cite", n: 2 },
      { type: "text", text: "[3] in [2024]." },
    ]);
  });

  it("returns the whole text when there are no sources", () => {
    expect(splitCitations("Hello [1]", 0)).toEqual([{ type: "text", text: "Hello [1]" }]);
    expect(splitCitations("", 3)).toEqual([]);
  });
});
