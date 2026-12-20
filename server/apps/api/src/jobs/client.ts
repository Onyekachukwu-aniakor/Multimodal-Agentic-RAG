import { Inngest } from "inngest";

// Reads INNGEST_EVENT_KEY / INNGEST_SIGNING_KEY from the environment.
// INNGEST_DEV=1 points it at the local Dev Server instead of Inngest Cloud.
export const inngest = new Inngest({ id: "multimodal-agentic-rag" });
