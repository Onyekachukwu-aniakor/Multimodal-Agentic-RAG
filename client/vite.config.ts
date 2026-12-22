/// <reference types="vitest/config" />
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // Use the shared Zod contracts straight from source.
    alias: {
      "@mrag/shared": fileURLToPath(new URL("../server/packages/shared/src/index.ts", import.meta.url)),
    },
  },
  build: {
    // Fonts always ship as files: the CSP's font-src 'self' blocks data: URLs.
    assetsInlineLimit: (file) => (/\.woff2?$/.test(file) ? false : undefined),
  },
  server: {
    port: 5173,
    strictPort: true,
    // Same origin in development too: the browser calls /api, Vite forwards it to the API.
    proxy: { "/api": { target: "http://localhost:3000", changeOrigin: false } },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
