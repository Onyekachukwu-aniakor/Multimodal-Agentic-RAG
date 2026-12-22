import { useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
import { CHAT_IMAGE_TYPES, CHAT_MESSAGE_MAX, MAX_CHAT_IMAGES } from "@mrag/shared";
import { isAttachableImage, toChatImage, type PendingImage } from "../../lib/images";
import { Button } from "../ui/Button";
import { ScopePicker } from "./ScopePicker";

/**
 * The question box. Enter sends, Shift+Enter adds a line. While an answer streams, Stop replaces Send.
 * Images can be attached (button or paste), up to MAX_CHAT_IMAGES per question; they're downsized here.
 */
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
  onSend: (message: string, images: PendingImage[]) => void;
  onStop: () => void;
}) {
  const [message, setMessage] = useState("");
  const [images, setImages] = useState<PendingImage[]>([]);
  const [preparing, setPreparing] = useState(0);
  const [imageError, setImageError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const room = MAX_CHAT_IMAGES - images.length - preparing;

  async function attach(files: File[]) {
    setImageError(null);
    const usable = files.filter(isAttachableImage);
    if (usable.length < files.length) setImageError("Only PNG, JPEG and WebP images can be attached.");
    const take = usable.slice(0, Math.max(0, room));
    if (usable.length > take.length) setImageError(`You can attach up to ${MAX_CHAT_IMAGES} images to a question.`);
    if (!take.length) return;
    setPreparing((n) => n + take.length);
    for (const file of take) {
      try {
        const img = await toChatImage(file);
        setImages((list) => [...list, img]);
      } catch (err) {
        setImageError(err instanceof Error ? err.message : "Couldn't attach that image.");
      } finally {
        setPreparing((n) => n - 1);
      }
    }
  }

  function remove(i: number) {
    setImages((list) => {
      URL.revokeObjectURL(list[i]!.previewUrl);
      return list.filter((_, j) => j !== i);
    });
  }

  function submit(e?: FormEvent) {
    e?.preventDefault();
    const question = message.trim();
    if (!question || pending || disabled || preparing) return;
    setMessage("");
    setImages([]); // the previews now belong to the sent message
    setImageError(null);
    onSend(question, images);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    void attach(files);
  }

  return (
    <form onSubmit={submit} className="rounded-2xl border border-slate-300 bg-surface p-2 shadow-sm focus-within:border-brand-500">
      {(images.length > 0 || preparing > 0) && (
        <ul className="mb-2 flex flex-wrap gap-2 px-1" aria-label="Attached images">
          {images.map((img, i) => (
            <li key={img.previewUrl} className="relative">
              <img src={img.previewUrl} alt={img.name} className="h-16 w-16 rounded-lg border border-slate-200 object-cover" />
              <button
                type="button"
                onClick={() => remove(i)}
                aria-label={`Remove ${img.name}`}
                className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-brand-600 text-xs text-white hover:bg-brand-700"
              >
                ×
              </button>
            </li>
          ))}
          {Array.from({ length: preparing }, (_, i) => (
            <li key={`preparing-${i}`} aria-label="Preparing image" className="h-16 w-16 animate-pulse rounded-lg bg-slate-100" />
          ))}
        </ul>
      )}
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
        onPaste={onPaste}
        placeholder={placeholder}
        className="block max-h-48 w-full resize-none bg-transparent px-2 py-1 text-sm outline-none placeholder:text-slate-400 disabled:cursor-not-allowed"
      />
      {imageError && (
        <p role="alert" className="px-2 pb-1 text-xs text-red-600">
          {imageError}
        </p>
      )}
      <div className="mt-1 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <ScopePicker value={scope} onChange={onScopeChange} />
          <Button variant="ghost" size="sm" disabled={disabled || room <= 0} onClick={() => picker.current?.click()} aria-label="Attach images">
            Attach image
          </Button>
          <input
            ref={picker}
            type="file"
            multiple
            accept={CHAT_IMAGE_TYPES.join(",")}
            className="hidden"
            aria-label="Choose images to attach"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length) void attach(files);
            }}
          />
        </div>
        {pending ? (
          <Button variant="secondary" size="sm" onClick={onStop}>
            Stop
          </Button>
        ) : (
          <Button type="submit" size="sm" disabled={disabled || !message.trim() || preparing > 0}>
            Send
          </Button>
        )}
      </div>
    </form>
  );
}
