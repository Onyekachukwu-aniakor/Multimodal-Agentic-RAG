import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";
import { tokenStore } from "../lib/http/tokenStore";
import { server } from "./server";

// Images fetched as blobs are shown through object URLs. Vitest's own createObjectURL can't read
// jsdom Blobs, so tests get fake URLs.
let blobUrls = 0;
URL.createObjectURL = () => `blob:http://localhost/test-${++blobUrls}`;
URL.revokeObjectURL = () => undefined;

// jsdom has no media playback: players get a play() that resolves and a pause() that does nothing.
HTMLMediaElement.prototype.play = () => Promise.resolve();
HTMLMediaElement.prototype.pause = () => undefined;

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  tokenStore.clear();
});
afterAll(() => server.close());
