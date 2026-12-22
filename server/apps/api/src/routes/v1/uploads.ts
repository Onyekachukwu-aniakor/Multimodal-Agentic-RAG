import crypto from "node:crypto";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { Router } from "express";
import { resolveUploadType, SUPPORTED_UPLOAD_EXTENSIONS, UploadTokenRequestSchema, type UploadTokenResponse } from "@mrag/shared";
import { requireAuth } from "../../auth/middleware.js";
import { maxUploadBytes } from "../../config.js";
import { AppError } from "../../http/errors.js";
import { limits } from "../../http/rateLimit.js";
import { withDb } from "../../http/withDb.js";
import { uploadPrefix } from "../../services/blobStore.js";
import { assertUploadAllowed } from "../../services/usage.js";

export const uploadsRouter = Router();
uploadsRouter.use(requireAuth, withDb, limits.upload);

/** Keeps the original name readable in the blob path without allowing path tricks. */
function safeName(filename: string): string {
  const cleaned = filename.normalize("NFKD").replace(/[^\w.-]+/g, "_").replace(/_+/g, "_").replace(/^[._]+/, "");
  return cleaned.slice(-100) || "file";
}

/**
 * Issues a short-lived client token for ONE upload to a path under the user's prefix.
 * The browser uploads straight to Vercel Blob with it (bypassing the API body limit),
 * then registers the file with POST /documents.
 */
uploadsRouter.post("/token", async (req, res) => {
  const input = UploadTokenRequestSchema.parse(req.body);
  const type = resolveUploadType(input.filename, input.contentType);
  if (!type) {
    throw new AppError("VALIDATION_ERROR", "This file type isn't supported yet", {
      filename: [`Supported now: ${SUPPORTED_UPLOAD_EXTENSIONS.join(", ")}`],
    });
  }
  const max = maxUploadBytes(type.kind);
  if (input.sizeBytes > max) {
    throw new AppError("PAYLOAD_TOO_LARGE", `Files can be at most ${Math.round(max / 1024 / 1024)} MB`);
  }
  await assertUploadAllowed(req.auth!.userId, input.sizeBytes);

  const pathname = `${uploadPrefix(req.auth!.userId)}${crypto.randomUUID()}/${safeName(input.filename)}`;
  const clientToken = await generateClientTokenFromReadWriteToken({
    pathname,
    allowedContentTypes: [type.mimeType],
    maximumSizeInBytes: max,
    validUntil: Date.now() + 10 * 60_000,
    addRandomSuffix: false,
    allowOverwrite: false,
  });
  const body: UploadTokenResponse = { clientToken, pathname, contentType: type.mimeType, access: "private" };
  res.status(201).json(body);
});
