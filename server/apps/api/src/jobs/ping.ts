import { pingDb } from "@mrag/core";
import { inngest } from "./client.js";

/** Phase 0 check that Inngest can reach this app and run steps. Send `system/ping`. */
export const ping = inngest.createFunction(
  { id: "system-ping", triggers: [{ event: "system/ping" }] },
  async ({ event, step }) => {
    const mongo = await step.run("check-mongo", async () => ((await pingDb()) ? "up" : "down"));
    return { received: event.data, mongo, at: new Date().toISOString() };
  },
);
