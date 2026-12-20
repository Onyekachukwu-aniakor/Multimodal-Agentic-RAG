import { deleteDocument } from "./deleteDocument.js";
import { ingestDocument } from "./ingest.js";
import { ping } from "./ping.js";

export { inngest } from "./client.js";
export const functions = [ping, ingestDocument, deleteDocument];
