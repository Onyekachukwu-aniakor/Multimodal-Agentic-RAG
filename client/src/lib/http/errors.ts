import { isAxiosError } from "axios";
import { ApiErrorSchema, type ErrorCode } from "@mrag/shared";

export type ClientErrorCode = ErrorCode | "NETWORK_ERROR" | "UNKNOWN";
export type ClientError = { code: ClientErrorCode; message: string; fieldErrors?: Record<string, string[]> };

/** Turns anything thrown by an API call into `{ code, message, fieldErrors }`. */
export function toClientError(err: unknown): ClientError {
  if (isAxiosError(err)) {
    const parsed = ApiErrorSchema.safeParse(err.response?.data);
    if (parsed.success) return parsed.data.error;
    if (!err.response) return { code: "NETWORK_ERROR", message: "Can't reach the server. Check your connection." };
    return { code: "UNKNOWN", message: `Request failed (${err.response.status})` };
  }
  return { code: "UNKNOWN", message: err instanceof Error ? err.message : "Something went wrong" };
}
