import { useState, type ReactNode } from "react";
import { Button } from "./Button";

/** A button that asks inline before doing something that can't be undone. */
export function ConfirmButton({
  label,
  confirmLabel,
  onConfirm,
  loading,
  ariaLabel,
  children,
}: {
  label: string;
  confirmLabel: string;
  onConfirm: () => void;
  loading?: boolean;
  ariaLabel?: string;
  children?: ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button variant="ghost" size="sm" aria-label={ariaLabel} loading={loading} onClick={() => setAsking(true)}>
        {children ?? label}
      </Button>
    );
  }
  return (
    <span className="inline-flex items-center gap-1">
      <Button
        variant="danger"
        size="sm"
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {confirmLabel}
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setAsking(false)}>
        Cancel
      </Button>
    </span>
  );
}
