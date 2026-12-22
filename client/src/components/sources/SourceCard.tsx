import { useState } from "react";
import { Link } from "react-router";
import { formatTimestamp, type Source } from "@mrag/shared";
import { getSegmentMediaUrl } from "../../lib/api/media";
import { AuthedImage } from "../media/AuthedImage";
import { MediaPlayer } from "../media/MediaPlayer";
import { Lightbox } from "../ui/Lightbox";

const EXCERPT_CHARS = 280;

/** PDF page chunks, and text chunks taken from a PDF page, open the original PDF at that page. */
export const isPdfSource = (s: Source) => s.modality === "pdf_page" || s.page != null;

export const isImageSource = (s: Source) => s.modality === "image";

/** Audio and video segments: cited with their time span, played from their start. */
export const isMediaSource = (s: Source): s is Source & { modality: "audio" | "video" } => s.modality === "audio" || s.modality === "video";

/** "03:00–04:00" for a segment; null for anything else. */
export function timeSpan(s: Source): string | null {
  if (!isMediaSource(s) || s.startSec == null) return null;
  return s.endSec != null ? `${formatTimestamp(s.startSec)}–${formatTimestamp(s.endSec)}` : formatTimestamp(s.startSec);
}

/**
 * A cited passage: its number in the answer, where it comes from, and an excerpt (for an image,
 * its description). Images and rendered PDF pages show a thumbnail: an image opens full size,
 * a page opens the original PDF at that page. Audio and video segments show their time span and play
 * from their start in a player inside the card (video segments show a keyframe). Every card links to its document.
 */
export function SourceCard({
  source,
  n,
  id,
  active,
  onOpen,
  opening,
}: {
  source: Source;
  n: number;
  id: string;
  active: boolean;
  onOpen: (documentId: string, page?: number) => void;
  opening: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [playing, setPlaying] = useState(false);
  const text = source.text.replace(/\s+/g, " ").trim();
  const long = text.length > EXCERPT_CHARS;
  const pdf = isPdfSource(source);
  const image = isImageSource(source);
  const media = isMediaSource(source);
  const span = timeSpan(source);
  const label = source.page != null ? `${source.filename}, page ${source.page}` : span ? `${source.filename}, ${span}` : source.filename;
  const openThumbnail = () => (image ? setViewing(true) : media ? setPlaying(true) : onOpen(source.documentId, source.page));

  return (
    <li
      id={id}
      className={`rounded-xl border bg-surface p-3 text-sm transition ${active ? "border-brand-500 ring-2 ring-brand-50" : "border-slate-200"}`}
    >
      <div className="flex items-start gap-2">
        <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded bg-slate-100 text-xs font-semibold text-slate-600">
          {n}
        </span>
        {source.thumbnailUrl && (
          <button
            type="button"
            onClick={openThumbnail}
            aria-label={image ? `View image ${source.filename}` : media ? `Play ${label}` : `Open ${label}`}
            className="shrink-0 overflow-hidden rounded-lg border border-slate-200 hover:border-brand-500"
          >
            <AuthedImage path={source.thumbnailUrl} alt={`Preview of ${label}`} className="block h-20 w-20 object-cover" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="truncate font-medium text-slate-800">{source.filename}</span>
            {source.page != null && <span className="text-xs text-slate-500">Page {source.page}</span>}
            {source.modality === "pdf_page" && <span className="text-xs text-slate-400">PDF page</span>}
            {image && <span className="text-xs text-slate-400">Image</span>}
            {span && <span className="text-xs text-slate-500">{span}</span>}
            {media && <span className="text-xs text-slate-400">{source.modality === "video" ? "Video" : "Audio"}</span>}
          </div>
          <p className="mt-1 text-slate-600">
            {long && !expanded ? `${text.slice(0, EXCERPT_CHARS)}…` : text}
            {long && (
              <button type="button" className="ml-1 text-xs font-medium text-brand-ink hover:underline" onClick={() => setExpanded((e) => !e)}>
                {expanded ? "Show less" : "Show more"}
              </button>
            )}
          </p>
          <div className="mt-2 flex gap-3 text-xs font-medium">
            {media && source.startSec != null ? (
              <button type="button" className="text-brand-ink hover:underline" onClick={() => setPlaying((p) => !p)} aria-expanded={playing}>
                {playing ? "Hide player" : `Play from ${formatTimestamp(source.startSec)}`}
              </button>
            ) : null}
            {image && source.mediaUrl ? (
              <button type="button" className="text-brand-ink hover:underline" onClick={() => setViewing(true)}>
                View image
              </button>
            ) : null}
            {pdf ? (
              <button
                type="button"
                className="text-brand-ink hover:underline disabled:opacity-60"
                disabled={opening}
                onClick={() => onOpen(source.documentId, source.page)}
              >
                {opening ? "Opening…" : source.page != null ? `Open page ${source.page}` : "Open PDF"}
              </button>
            ) : null}
            <Link to={`/library/${source.documentId}`} className="text-slate-500 hover:text-slate-700 hover:underline">
              Document details
            </Link>
          </div>
        </div>
      </div>
      {playing && isMediaSource(source) && (
        <div className="mt-3">
          <MediaPlayer
            kind={source.modality}
            load={(signal) => getSegmentMediaUrl(source.chunkId, signal)}
            startSec={source.startSec}
            autoPlay
            label={label}
          />
        </div>
      )}
      {viewing && (
        <Lightbox label={source.filename} onClose={() => setViewing(false)}>
          <AuthedImage path={source.mediaUrl ?? source.thumbnailUrl!} alt={source.filename} className="min-h-40 min-w-40" />
        </Lightbox>
      )}
    </li>
  );
}
