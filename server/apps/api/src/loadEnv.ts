import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

// Local development only: load server/.env. On Vercel the file is absent and
// variables come from the project settings.
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../../../.env"), quiet: true });
