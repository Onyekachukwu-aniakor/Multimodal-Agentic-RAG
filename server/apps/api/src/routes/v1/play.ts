import { Router } from "express";
import { DocumentModel } from "@mrag/core";
import { AppError } from "../../http/errors.js";
import { sendBlobRange } from "../../http/sendBlob.js";
import { withDb } from "../../http/withDb.js";
import { playbackOf } from "../../services/mediaService.js";
import { MEDIA_TOKEN_TTL_SEC, verifyMediaToken } from "../../services/mediaTokens.js";

/**
 * Audio and video for the players. No Authorization header (media elements can't send one): the path
 * carries a 5-minute token from POST /media/:chunkId/url or POST /documents/:id/url, bound to one
 * user's document. Supports Range requests.
 */
export const playRouter = Router();
playRouter.use(withDb);

playRouter.get("/:token", async (req, res) => {
  const claims = await verifyMediaToken(String(req.params.token));
  if (!claims) throw new AppError("UNAUTHORIZED", "This media link has expired");
  const doc = await DocumentModel.findOne(
    { _id: claims.documentId, userId: claims.userId, kind: { $in: ["audio", "video"] }, status: { $ne: "deleting" } },
    { blobPathname: 1, mimeType: 1, playbackPathname: 1, playbackMimeType: 1 },
  ).lean();
  if (!doc) throw new AppError("NOT_FOUND", "Media not found");
  const { pathname, mimeType } = playbackOf(doc);
  await sendBlobRange(req, res, pathname, { contentType: mimeType, maxAgeSec: MEDIA_TOKEN_TTL_SEC });
});
