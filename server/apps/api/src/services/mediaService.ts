import type { MediaUrlResponse } from "@mrag/shared";
import { signMediaToken } from "./mediaTokens.js";

type PlayableDoc = { _id: { toString(): string }; kind: string; mimeType: string; playbackMimeType?: string | null };

/** What the players stream: the playback copy if the worker made one, else the original. */
export function playbackOf(doc: { blobPathname: string; mimeType: string; playbackPathname?: string | null; playbackMimeType?: string | null }) {
  return doc.playbackPathname
    ? { pathname: doc.playbackPathname, mimeType: doc.playbackMimeType || doc.mimeType }
    : { pathname: doc.blobPathname, mimeType: doc.mimeType };
}

/** A signed, same-origin URL for an audio or video document (optionally a segment of it), valid for 5 minutes. */
export async function mediaUrlFor(
  userId: string,
  doc: PlayableDoc,
  segment?: { startSec?: number | null; endSec?: number | null },
): Promise<MediaUrlResponse> {
  const { token, expiresAt } = await signMediaToken(userId, doc._id.toString());
  return {
    url: `/api/v1/play/${token}`,
    expiresAt: expiresAt.toISOString(),
    mimeType: doc.playbackMimeType || doc.mimeType,
    kind: doc.kind as "audio" | "video",
    ...(segment?.startSec != null ? { startSec: segment.startSec } : {}),
    ...(segment?.endSec != null ? { endSec: segment.endSec } : {}),
  };
}
