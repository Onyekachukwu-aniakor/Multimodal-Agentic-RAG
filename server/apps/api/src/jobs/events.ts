import { z } from "zod";

export const INGEST_REQUESTED = "document/ingest.requested";
export const DELETE_REQUESTED = "document/delete.requested";

const objectId = z.string().regex(/^[a-f0-9]{24}$/i);
export const DocumentEventData = z.object({ documentId: objectId, userId: objectId });
export type DocumentEventData = z.infer<typeof DocumentEventData>;
