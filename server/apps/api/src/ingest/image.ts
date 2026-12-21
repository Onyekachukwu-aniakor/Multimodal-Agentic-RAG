import sharp from "sharp";
import { getDocumentProxy, renderPageAsImage } from "unpdf";

/** Longest side of the JPEG Claude sees. Claude downsizes past ~1568 px anyway; 1280 keeps requests small. */
export const VIEW_EDGE = 1280;
/** Longest side of the WebP previews shown in the UI and to the grader. */
export const THUMB_EDGE = 320;
/** Refuse decoded images larger than this (a small file can decode to gigapixels). */
const MAX_INPUT_PIXELS = 50_000_000;

export type PreparedImage = {
  /** JPEG, at most VIEW_EDGE px per side, EXIF orientation applied, transparency on white. */
  view: Buffer;
  /** WebP, at most THUMB_EDGE px per side. */
  thumbnail: Buffer;
  width: number;
  height: number;
};

/**
 * Re-encodes an uploaded or attached image: orientation applied, metadata stripped, size bounded.
 * Throws if the bytes aren't an image sharp can decode.
 */
export async function prepareImage(data: Buffer, edge = VIEW_EDGE): Promise<PreparedImage> {
  const base = sharp(data, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" }).rotate();
  const view = await base
    .clone()
    .flatten({ background: "#ffffff" })
    .resize(edge, edge, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });
  const thumbnail = await sharp(view.data).resize(THUMB_EDGE, THUMB_EDGE, { fit: "inside", withoutEnlargement: true }).webp({ quality: 72 }).toBuffer();
  return { view: view.data, thumbnail, width: view.info.width, height: view.info.height };
}

/**
 * Renders PDF pages to images (pdf.js on @napi-rs/canvas). Pages are 1-based.
 * Returns null for a page that fails to render; the caller keeps that page text-only.
 */
export async function renderPdfPages(pdf: Buffer, pages: number[]): Promise<Map<number, PreparedImage | null>> {
  const doc = await getDocumentProxy(new Uint8Array(pdf));
  const out = new Map<number, PreparedImage | null>();
  for (const page of pages) {
    try {
      const png = await renderPageAsImage(doc, page, {
        canvasImport: () => import("@napi-rs/canvas"),
        width: VIEW_EDGE,
      });
      out.set(page, await prepareImage(Buffer.from(png)));
    } catch (err) {
      console.error(`Rendering PDF page ${page} failed`, err);
      out.set(page, null);
    }
  }
  return out;
}
