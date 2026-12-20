import { PDFDocument } from "pdf-lib";
import { extractText, getDocumentProxy } from "unpdf";
import { normalizeText } from "./text.js";

export const MAX_PDF_PAGES = 300;

/** Text of every page (index 0 = page 1). */
export async function extractPageTexts(data: Buffer): Promise<string[]> {
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const { text } = await extractText(pdf, { mergePages: false });
  return text.map(normalizeText);
}

/** Splits a PDF into single-page PDFs (index 0 = page 1). */
export async function splitPdfPages(data: Buffer): Promise<Buffer[]> {
  const src = await PDFDocument.load(data, { ignoreEncryption: true });
  const count = src.getPageCount();
  if (count > MAX_PDF_PAGES) throw new Error(`PDF has ${count} pages; the limit is ${MAX_PDF_PAGES}`);
  const pages: Buffer[] = [];
  for (let i = 0; i < count; i++) {
    const out = await PDFDocument.create();
    const [page] = await out.copyPages(src, [i]);
    out.addPage(page!);
    pages.push(Buffer.from(await out.save()));
  }
  return pages;
}
