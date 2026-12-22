import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

// Local development only: load server/.env (shared with the API). In the container, variables come from the host.
// The file's PORT is the API's, so it's skipped: the worker uses MEDIA_WORKER_PORT locally (default 3001).
const here = path.dirname(fileURLToPath(import.meta.url));
const fromFile: Record<string, string> = {};
dotenv.config({ path: path.resolve(here, "../../../.env"), quiet: true, processEnv: fromFile });
for (const [key, value] of Object.entries(fromFile)) {
  if (key !== "PORT" && process.env[key] === undefined) process.env[key] = value;
}
