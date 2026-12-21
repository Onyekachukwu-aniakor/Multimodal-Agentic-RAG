import { isAxiosError } from "axios";
import { ApiErrorSchema, type ErrorCode } from "@mrag/shared";

export type ClientErrorCode = ErrorCode | "NETWORK_ERROR" | "UNKNOWN";
export type ClientError = { code: ClientErrorCode; message: string; fieldErrors?: Record<string, string[]> };

/** An API error from a non-Axios request (the fetch-based chat stream). */
export class ApiRequestError extends Error {
  constructor(
    public readonly code: ClientErrorCode,
    message: string,
    public readonly fieldErrors?: Record<string, string[]>,
  ) {
    super(message);
  }
}

/** Turns anything thrown by an API call into `{ code, message, fieldErrors }`. */
export function toClientError(err: unknown): ClientError {
  if (err instanceof ApiRequestError) return { code: err.code, message: err.message, fieldErrors: err.fieldErrors };
  if (isAxiosError(err)) {
    const parsed = ApiErrorSchema.safeParse(err.response?.data);
    if (parsed.success) return parsed.data.error;
    if (!err.response) return { code: "NETWORK_ERROR", message: "Can't reach the server. Check your connection." };
    return { code: "UNKNOWN", message: `Request failed (${err.response.status})` };
  }
  return { code: "UNKNOWN", message: err instanceof Error ? err.message : "Something went wrong" };
}
