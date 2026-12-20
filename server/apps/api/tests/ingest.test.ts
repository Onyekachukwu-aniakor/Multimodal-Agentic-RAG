import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { resolveUploadType } from "@mrag/shared";
import { extractPageTexts, splitPdfPages } from "../src/ingest/pdf.js";
import { CHUNK_CHARS, extractText, splitText } from "../src/ingest/text.js";

describe("text chunking", () => {
  it("splits long text into overlapping chunks of bounded size", async () => {
    const paragraph = "The quick brown fox jumps over the lazy dog. ".repeat(40);
    const chunks = await splitText(Array.from({ length: 12 }, () => paragraph).join("\n\n"));
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.every((c) => c.length <= CHUNK_CHARS)).toBe(true);
  });

  it("returns nothing for blank input and normalises line endings", async () => {
    expect(await splitText("  \r\n \n ")).toEqual([]);
    expect(await splitText("a\r\nb")).toEqual(["a\nb"]);
  });

  it("decodes plain text as UTF-8", async () => {
    expect(await extractText(Buffer.from("héllo ✓", "utf8"), "text/plain")).toBe("héllo ✓");
  });
});

describe("resolveUploadType", () => {
  it("uses the MIME type, or the extension when the browser sends none", () => {
    expect(resolveUploadType("a.pdf", "application/pdf")).toEqual({ mimeType: "application/pdf", kind: "pdf" });
    expect(resolveUploadType("notes.md", "")).toEqual({ mimeType: "text/markdown", kind: "text" });
    expect(resolveUploadType("r.docx", "application/octet-stream")?.kind).toBe("text");
  });

  it("rejects types that aren't supported yet", () => {
    expect(resolveUploadType("song.mp3", "audio/mpeg")).toBeNull();
    expect(resolveUploadType("noext", undefined)).toBeNull();
  });
});

describe("PDF handling", () => {
  it("splits pages and extracts each page's text", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const word of ["Apples", "Bananas", "Cherries"]) {
      doc.addPage([300, 200]).drawText(`Page about ${word}`, { x: 20, y: 150, size: 14, font });
    }
    const pdf = Buffer.from(await doc.save());

    const pages = await splitPdfPages(pdf);
    expect(pages).toHaveLength(3);
    expect((await PDFDocument.load(pages[1]!)).getPageCount()).toBe(1);

    const texts = await extractPageTexts(pdf);
    expect(texts).toHaveLength(3);
    expect(texts[2]).toContain("Cherries");
  });
});
