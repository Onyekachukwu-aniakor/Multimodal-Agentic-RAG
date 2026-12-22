import { Router } from "express";
import { Chunk, DocumentModel } from "@mrag/core";
import { requireAuth } from "../../auth/middleware.js";
import { AppError } from "../../http/errors.js";
import { objectIdParam } from "../../http/params.js";
import { sendBlob } from "../../http/sendBlob.js";
import { withDb } from "../../http/withDb.js";
import { mediaUrlFor } from "../../services/mediaService.js";

export const mediaRouter = Router();
mediaRouter.use(requireAuth, withDb);

const TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".png": "image/png",
  ".pdf": "application/pdf",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
};
const contentTypeOf = (pathname: string) => TYPES[pathname.slice(pathname.lastIndexOf(".")).toLowerCase()] ?? "application/octet-stream";

/** The user's own chunk (of a document that isn't being deleted), or 404. */
async function findOwnedChunk(userId: string, id: unknown) {
  const chunk = await Chunk.findOne({ _id: objectIdParam(id, "Media"), userId }, { documentId: 1, modality: 1, mediaUrl: 1, thumbnailUrl: 1, page: 1, startSec: 1, endSec: 1 }).lean();
  if (!chunk) throw new AppError("NOT_FOUND", "Media not found");
  const doc = await DocumentModel.exists({ _id: chunk.documentId, userId, status: { $ne: "deleting" } });
  if (!doc) throw new AppError("NOT_FOUND", "Media not found");
  return chunk;
}

// Derived media never changes at its path, so the browser may cache it for a while (private only).
const MAX_AGE_SEC = 3600;

/** A chunk's derived media: an image's normalised JPEG, a PDF page as a single-page PDF, or a segment's small clip. */
mediaRouter.get("/:chunkId", async (req, res) => {
  const chunk = await findOwnedChunk(req.auth!.userId, req.params.chunkId);
  if (!chunk.mediaUrl) throw new AppError("NOT_FOUND", "Media not found");
  await sendBlob(res, chunk.mediaUrl, { contentType: contentTypeOf(chunk.mediaUrl), maxAgeSec: MAX_AGE_SEC });
});

/** A chunk's small WebP preview (images, rendered PDF pages, video segments). */
mediaRouter.get("/:chunkId/thumbnail", async (req, res) => {
  const chunk = await findOwnedChunk(req.auth!.userId, req.params.chunkId);
  if (!chunk.thumbnailUrl) throw new AppError("NOT_FOUND", "Thumbnail not found");
  await sendBlob(res, chunk.thumbnailUrl, { contentType: contentTypeOf(chunk.thumbnailUrl), maxAgeSec: MAX_AGE_SEC });
});

/** A 5-minute player URL for an audio or video segment's recording, with where the segment starts and ends. */
mediaRouter.post("/:chunkId/url", async (req, res) => {
  const userId = req.auth!.userId;
  const chunk = await findOwnedChunk(userId, req.params.chunkId);
  if (chunk.modality !== "audio" && chunk.modality !== "video") throw new AppError("NOT_FOUND", "This source isn't audio or video");
  const doc = await DocumentModel.findOne({ _id: chunk.documentId, userId }, { kind: 1, mimeType: 1, playbackMimeType: 1 }).lean();
  if (!doc) throw new AppError("NOT_FOUND", "Media not found");
  res.json(await mediaUrlFor(userId, doc, chunk));
});
