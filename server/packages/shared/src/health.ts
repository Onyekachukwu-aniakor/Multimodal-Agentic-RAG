import { z } from "zod";

export const HealthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  mongo: z.enum(["up", "down"]),
  time: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
