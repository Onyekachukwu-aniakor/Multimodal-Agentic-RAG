import { head } from "@vercel/blob";
import { Router } from "express";
import { DocumentModel, toDocumentDto } from "@mrag/core";
import {
  CreateDocumentRequestSchema,
  DocumentListQuerySchema,
  resolveUploadType,
  type DocumentListResponse,
} from "@mrag/shared";
import { requireAuth } from "../../auth/middleware.js";
import { maxUploadBytes } from "../../config.js";
import { AppError } from "../../http/errors.js";
import { objectIdParam } from "../../http/params.js";
import { limits } from "../../http/rateLimit.js";
import { withDb } from "../../http/withDb.js";
import { inngest } from "../../jobs/client.js";
import { DELETE_REQUESTED, INGEST_REQUESTED } from "../../jobs/events.js";
import { sendBlob } from "../../http/sendBlob.js";
import { uploadPrefix } from "../../services/blobStore.js";
import { mediaUrlFor } from "../../services/mediaService.js";
import { assertUploadAllowed, recordUpload } from "../../services/usage.js";

export const documentsRouter = Router();
documentsRouter.use(requireAuth, withDb);

/** The user's own document, or 404 (also when it belongs to someone else). */
async function findOwned(userId: string, id: unknown) {
  const doc = await DocumentModel.findOne({ _id: objectIdParam(id), userId, status: { $ne: "deleting" } });
  if (!doc) throw new AppError("NOT_FOUND", "Document not found");
  return doc;
}

/** Registers a file the browser just uploaded to Blob and starts ingestion. */
documentsRouter.post("/", limits.upload, async (req, res) => {
  const userId = req.auth!.userId;
  const input = CreateDocumentRequestSchema.parse(req.body);
  if (!input.pathname.startsWith(uploadPrefix(userId)) || input.pathname.includes("..")) {
    throw new AppError("FORBIDDEN", "That upload doesn't belong to you");
  }
  if (await DocumentModel.exists({ blobPathname: input.pathname })) {
    throw new AppError("CONFLICT", "This upload is already registered");
  }

  let blob;
  try {
    blob = await head(input.pathname);
  } catch {
    throw new AppError("VALIDATION_ERROR", "Upload not found. Upload the file first.", { pathname: ["Upload not found"] });
  }
  const type = resolveUploadType(input.filename, blob.contentType);
  if (!type) throw new AppError("VALIDATION_ERROR", "This file type isn't supported yet");
  if (blob.size > maxUploadBytes(type.kind)) throw new AppError("PAYLOAD_TOO_LARGE", "File is too large");
  await assertUploadAllowed(userId, blob.size);

  const doc = await DocumentModel.create({
    userId,
    filename: input.filename,
    mimeType: type.mimeType,
    kind: type.kind,
    blobUrl: blob.url,
    blobPathname: blob.pathname,
    sizeBytes: blob.size,
  });
  await recordUpload(userId, blob.size);
  try {
    await inngest.send({ name: INGEST_REQUESTED, data: { documentId: doc._id.toString(), userId } });
  } catch (err) {
    console.error("Failed to queue ingestion", err);
    doc.status = "failed";
    doc.error = "Could not start processing. Try uploading again.";
    await doc.save();
  }
  res.status(201).json({ document: toDocumentDto(doc) });
});

documentsRouter.get("/", async (req, res) => {
  const query = DocumentListQuerySchema.parse(req.query);
  const docs = await DocumentModel.find({
    userId: req.auth!.userId,
    ...(query.kind ? { kind: query.kind } : {}),
    status: query.status ?? { $ne: "deleting" },
  })
    .sort({ createdAt: -1 })
    .limit(200);
  const body: DocumentListResponse = { documents: docs.map(toDocumentDto) };
  res.json(body);
});

documentsRouter.get("/:id", async (req, res) => {
  res.json({ document: toDocumentDto(await findOwned(req.auth!.userId, req.params.id)) });
});

/** The original file, streamed through the API after an ownership check (blob URLs stay private). */
documentsRouter.get("/:id/file", async (req, res) => {
  const doc = await findOwned(req.auth!.userId, req.params.id);
  await sendBlob(res, doc.blobPathname, { contentType: doc.mimeType, filename: doc.filename, sizeBytes: doc.sizeBytes });
});

/** A 5-minute player URL for an audio or video document. */
documentsRouter.post("/:id/url", async (req, res) => {
  const userId = req.auth!.userId;
  const doc = await findOwned(userId, req.params.id);
  if (doc.kind !== "audio" && doc.kind !== "video") throw new AppError("NOT_FOUND", "This document isn't audio or video");
  res.json(await mediaUrlFor(userId, doc));
});

/** Marks the document as deleting (hidden at once) and removes everything in the background. */
documentsRouter.delete("/:id", async (req, res) => {
  const userId = req.auth!.userId;
  const doc = await findOwned(userId, req.params.id);
  await DocumentModel.updateOne({ _id: doc._id }, { $set: { status: "deleting" } });
  try {
    await inngest.send({ name: DELETE_REQUESTED, data: { documentId: doc._id.toString(), userId } });
  } catch (err) {
    // Nothing will delete it: put it back as it was, so it stays visible and can be deleted again.
    console.error("Failed to queue deletion", err);
    await DocumentModel.updateOne({ _id: doc._id, status: "deleting" }, { $set: { status: doc.status } });
    throw new AppError("INTERNAL_ERROR", "Couldn't delete the document right now. Please try again in a moment.");
  }
  res.status(202).json({ document: toDocumentDto({ ...doc.toObject(), status: "deleting" }) });
});
