import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { resolveUploadType } from "@mrag/shared";
import { prepareImage, renderPdfPages, THUMB_EDGE, VIEW_EDGE } from "../src/ingest/image.js";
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

  it("accepts PNG, JPEG and WebP images", () => {
    expect(resolveUploadType("cat.PNG", "")).toEqual({ mimeType: "image/png", kind: "image" });
    expect(resolveUploadType("cat.jpeg", "image/jpeg")?.kind).toBe("image");
    expect(resolveUploadType("cat.webp", "application/octet-stream")?.mimeType).toBe("image/webp");
    expect(resolveUploadType("anim.gif", "image/gif")).toBeNull();
  });

  it("accepts MP3, WAV, M4A, MP4 and MOV, including other names browsers use", () => {
    expect(resolveUploadType("song.mp3", "audio/mpeg")).toEqual({ mimeType: "audio/mpeg", kind: "audio" });
    expect(resolveUploadType("memo.m4a", "audio/x-m4a")).toEqual({ mimeType: "audio/mp4", kind: "audio" });
    expect(resolveUploadType("take.wav", "audio/wave")).toEqual({ mimeType: "audio/wav", kind: "audio" });
    expect(resolveUploadType("clip.MOV", "")).toEqual({ mimeType: "video/quicktime", kind: "video" });
    expect(resolveUploadType("talk.mp4", "video/mp4")?.kind).toBe("video");
  });

  it("rejects types that aren't supported", () => {
    expect(resolveUploadType("clip.mkv", "video/x-matroska")).toBeNull();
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

describe("images", () => {
  it("normalises an image to a bounded JPEG on white, with a small WebP thumbnail", async () => {
    const png = await sharp({ create: { width: 3000, height: 1500, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 0 } } }).png().toBuffer();
    const out = await prepareImage(png);
    const view = await sharp(out.view).metadata();
    expect([view.format, view.width, view.height]).toEqual(["jpeg", VIEW_EDGE, VIEW_EDGE / 2]);
    const { data } = await sharp(out.view).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(240); // transparency flattened onto white
    const thumb = await sharp(out.thumbnail).metadata();
    expect([thumb.format, thumb.width]).toEqual(["webp", THUMB_EDGE]);
    expect([out.width, out.height]).toEqual([VIEW_EDGE, VIEW_EDGE / 2]);
  });

  it("doesn't enlarge small images and rejects bytes that aren't an image", async () => {
    const small = await sharp({ create: { width: 50, height: 40, channels: 3, background: "#808080" } }).jpeg().toBuffer();
    expect((await prepareImage(small)).width).toBe(50);
    await expect(prepareImage(Buffer.from("not an image"))).rejects.toThrow();
  });

  it("renders PDF pages to images", async () => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 2; i++) doc.addPage([300, 400]).drawRectangle({ x: 0, y: 0, width: 300, height: 200, color: rgb(1, 0, 0) });
    const pages = await renderPdfPages(Buffer.from(await doc.save()), [1, 2, 3]);
    const first = await sharp(pages.get(1)!.view).metadata();
    expect([first.format, first.width, first.height]).toEqual(["jpeg", 960, VIEW_EDGE]);
    expect(pages.get(2)).not.toBeNull();
    expect(pages.get(3)).toBeNull(); // no such page: that page stays text-only
  }, 30_000);
});
