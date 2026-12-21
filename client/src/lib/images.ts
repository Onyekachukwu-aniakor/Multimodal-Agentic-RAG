import { CHAT_IMAGE_MAX_BYTES, CHAT_IMAGE_TYPES, type ChatImage } from "@mrag/shared";

/** An image attached in the composer: what's sent, plus a local preview. */
export type PendingImage = ChatImage & { previewUrl: string; name: string };

/** Longest side sent to the API (Claude downsizes beyond ~1568 px anyway). */
const MAX_EDGE = 1568;

export const isAttachableImage = (file: File) => (CHAT_IMAGE_TYPES as readonly string[]).includes(file.type);

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * Downsizes an image in the browser to a JPEG the API accepts (at most CHAT_IMAGE_MAX_BYTES),
 * lowering quality, then size, until it fits. The server re-encodes it again.
 */
export async function toChatImage(file: File): Promise<PendingImage> {
  if (!isAttachableImage(file)) throw new Error("Attach a PNG, JPEG or WebP image.");
  const bitmap = await createImageBitmap(file);
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    let edge = Math.min(MAX_EDGE, longest);
    let quality = 0.85;
    for (let attempt = 0; attempt < 8; attempt++) {
      const scale = edge / longest;
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("This browser can't prepare images.");
      ctx.fillStyle = "#fff"; // JPEG has no transparency
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
      if (blob && blob.size <= CHAT_IMAGE_MAX_BYTES) {
        return { mediaType: "image/jpeg", data: await toBase64(blob), previewUrl: URL.createObjectURL(blob), name: file.name };
      }
      if (quality > 0.6) quality -= 0.15;
      else edge = Math.round(edge * 0.75);
    }
    throw new Error("This image is too large to attach.");
  } finally {
    bitmap.close();
  }
}
