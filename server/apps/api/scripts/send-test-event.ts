// Sends `system/ping` to Inngest (the Dev Server when INNGEST_DEV=1).
import "../src/loadEnv.js";
import { inngest } from "../src/jobs/client.js";

const { ids } = await inngest.send({ name: "system/ping", data: { from: "send-test-event" } });
console.log("Sent system/ping:", ids);
