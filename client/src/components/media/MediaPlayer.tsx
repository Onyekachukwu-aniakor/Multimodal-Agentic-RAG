import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatTimestamp, type MediaUrlResponse } from "@mrag/shared";
import { toClientError } from "../../lib/http/errors";

/** Fresh URLs fetched after the player fails (the signed URL lasts 5 minutes). Then it gives up. */
const MAX_RELOADS = 3;

/**
 * An <audio> or <video> player for an authenticated recording. Media elements can't send the access token,
 * so `load` asks the API for a 5-minute signed URL. Starts at `startSec` (a cited segment). When the URL
 * expires mid-playback the element errors: a new URL is fetched and playback resumes where it was.
 */
export function MediaPlayer({
  kind,
  load,
  startSec,
  autoPlay = false,
  label,
}: {
  kind: "audio" | "video";
  load: (signal?: AbortSignal) => Promise<MediaUrlResponse>;
  startSec?: number;
  autoPlay?: boolean;
  label: string;
}) {
  const el = useRef<HTMLMediaElement | null>(null);
  const [media, setMedia] = useState<MediaUrlResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Where to put the playhead once the (new) source has loaded, and whether to play then.
  const resume = useRef<{ at: number; play: boolean }>({ at: startSec ?? 0, play: autoPlay });
  const reloads = useRef(0);
  // The latest `load` (callers pass a new arrow each render; the URL is fetched once, not per render).
  const loadRef = useRef(load);
  useLayoutEffect(() => {
    loadRef.current = load;
  });

  const fetchUrl = useCallback(async (signal?: AbortSignal) => {
    try {
      setMedia(await loadRef.current(signal));
      setError(null);
    } catch (err) {
      if (!signal?.aborted) setError(toClientError(err).message);
    }
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    void fetchUrl(ac.signal);
    return () => ac.abort();
  }, [fetchUrl]);

  function onLoadedMetadata() {
    const node = el.current;
    if (!node) return;
    const { at, play } = resume.current;
    if (at > 0) node.currentTime = at;
    if (play) safePlay(node);
  }

  function onError() {
    const node = el.current;
    if (!node || reloads.current >= MAX_RELOADS) {
      setError("This recording can't be played right now.");
      return;
    }
    reloads.current += 1;
    resume.current = { at: node.currentTime || resume.current.at, play: !node.paused || resume.current.play };
    void fetchUrl();
  }

  function seekToStart() {
    const node = el.current;
    if (!node || startSec == null) return;
    node.currentTime = startSec;
    safePlay(node);
  }

  if (error) {
    return (
      <p role="alert" className="text-xs text-red-600">
        Couldn't play {label}: {error}
      </p>
    );
  }
  if (!media) {
    return (
      <p role="status" aria-busy="true" className="text-xs text-slate-400">
        Loading player…
      </p>
    );
  }

  const shared = {
    src: media.url,
    controls: true,
    preload: "metadata" as const,
    onLoadedMetadata,
    onError,
    "aria-label": label,
  };
  return (
    <div className="space-y-1">
      {kind === "video" ? (
        <video ref={(n) => void (el.current = n)} {...shared} playsInline className="max-h-80 w-full rounded-lg bg-black" />
      ) : (
        <audio ref={(n) => void (el.current = n)} {...shared} className="w-full" />
      )}
      {startSec != null && (
        <button type="button" onClick={seekToStart} className="text-xs font-medium text-brand-600 hover:underline">
          Back to {formatTimestamp(startSec)}
        </button>
      )}
    </div>
  );
}

/** play() rejects when the browser blocks autoplay (and isn't implemented in jsdom): the controls stay usable. */
function safePlay(node: HTMLMediaElement) {
  try {
    void node.play()?.catch(() => undefined);
  } catch {
    // ignore
  }
}
