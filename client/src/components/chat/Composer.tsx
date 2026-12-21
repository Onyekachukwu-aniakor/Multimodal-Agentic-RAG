import { useState, type FormEvent, type KeyboardEvent } from "react";
import { CHAT_MESSAGE_MAX } from "@mrag/shared";
import { Button } from "../ui/Button";
import { ScopePicker } from "./ScopePicker";

/** The question box. Enter sends, Shift+Enter adds a line. While an answer streams, Stop replaces Send. */
export function Composer({
  pending,
  disabled,
  placeholder,
  scope,
  onScopeChange,
  onSend,
  onStop,
}: {
  pending: boolean;
  disabled?: boolean;
  placeholder: string;
  scope: string[];
  onScopeChange: (ids: string[]) => void;
  onSend: (message: string) => void;
  onStop: () => void;
}) {
  const [message, setMessage] = useState("");

  function submit(e?: FormEvent) {
    e?.preventDefault();
    const question = message.trim();
    if (!question || pending || disabled) return;
    setMessage("");
    onSend(question);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
  }

  return (
    <form onSubmit={submit} className="rounded-2xl border border-slate-300 bg-white p-2 shadow-sm focus-within:border-brand-500">
      <label htmlFor="question" className="sr-only">
        Question
      </label>
      <textarea
        id="question"
        rows={2}
        value={message}
        maxLength={CHAT_MESSAGE_MAX}
        disabled={disabled}
        onChange={(e) => setMessage(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        className="block max-h-48 w-full resize-none bg-transparent px-2 py-1 text-sm outline-none placeholder:text-slate-400 disabled:cursor-not-allowed"
      />
      <div className="mt-1 flex items-center justify-between gap-2">
        <ScopePicker value={scope} onChange={onScopeChange} />
        {pending ? (
          <Button variant="secondary" size="sm" onClick={onStop}>
            Stop
          </Button>
        ) : (
          <Button type="submit" size="sm" disabled={disabled || !message.trim()}>
            Send
          </Button>
        )}
      </div>
    </form>
  );
}
