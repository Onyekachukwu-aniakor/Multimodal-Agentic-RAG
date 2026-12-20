import { setupServer } from "msw/node";

/** MSW server shared by all tests; each test adds its own handlers. */
export const server = setupServer();

export const testUser = {
  id: "665f1c2e8b3e4a0012345678",
  email: "alice@example.com",
  name: "Alice",
  role: "user" as const,
  createdAt: "2026-12-20T10:00:00.000Z",
};
