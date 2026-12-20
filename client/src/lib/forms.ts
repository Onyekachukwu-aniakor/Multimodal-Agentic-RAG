import type { FieldValues, Path, UseFormSetError } from "react-hook-form";
import { toClientError } from "./http/errors";

/** Puts server field errors on their inputs and anything else in the form-level error. */
export function applyServerError<T extends FieldValues>(err: unknown, setError: UseFormSetError<T>, fields: readonly Path<T>[]) {
  const e = toClientError(err);
  let placed = false;
  for (const [field, messages] of Object.entries(e.fieldErrors ?? {})) {
    if ((fields as readonly string[]).includes(field) && messages[0]) {
      setError(field as Path<T>, { type: "server", message: messages[0] });
      placed = true;
    }
  }
  if (!placed) setError("root.server" as Path<T>, { type: "server", message: e.message });
}
