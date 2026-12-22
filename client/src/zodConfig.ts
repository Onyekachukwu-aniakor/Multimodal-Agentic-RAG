import { z } from "zod";

// The page's Content-Security-Policy (vercel.json) forbids eval. Zod's object parser would otherwise probe
// `Function("")` on first use to compile faster validators, which the browser reports as a CSP violation.
z.config({ jitless: true });
