import { NonRetriableError } from "inngest";
import { Chunk, connectDb, DocumentModel } from "@mrag/core";
import { deleteBlobPrefix, deleteBlobs, derivedPrefix } from "../services/blobStore.js";
import { inngest } from "./client.js";
import { DELETE_REQUESTED, DocumentEventData } from "./events.js";

/** Removes a document's chunks, its original file and every derived file. */
export const deleteDocument = inngest.createFunction(
  { id: "delete-document", triggers: [{ event: DELETE_REQUESTED }], retries: 5 },
  async ({ event, step }) => {
    const parsed = DocumentEventData.safeParse(event.data);
    if (!parsed.success) throw new NonRetriableError("Invalid event data");
    const { documentId, userId } = parsed.data;

    const chunks = await step.run("delete-chunks", async () => {
      await connectDb();
      return (await Chunk.deleteMany({ documentId, userId })).deletedCount;
    });
    const blobs = await step.run("delete-blobs", async () => {
      await connectDb();
      const doc = await DocumentModel.findOne({ _id: documentId, userId });
      if (doc) await deleteBlobs([doc.blobPathname]);
      return (doc ? 1 : 0) + (await deleteBlobPrefix(derivedPrefix(userId, documentId)));
    });
    await step.run("delete-document", async () => {
      await connectDb();
      await DocumentModel.deleteOne({ _id: documentId, userId });
    });
    return { documentId, chunks, blobs };
  },
);
