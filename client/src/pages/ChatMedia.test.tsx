import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "../test/server";
import { ids, makeDocument, makeThread, renderApp } from "../test/render";

const videoSource = {
  chunkId: "c7",
  documentId: ids.doc2,
  filename: "talk.mp4",
  modality: "video",
  text: "Speech:\nWe shipped the new engine in March.\n\nOn screen: A speaker beside a slide.",
  startSec: 180,
  endSec: 240,
  thumbnailUrl: "/media/c7/thumbnail",
  mediaUrl: "/media/c7",
  score: 0.8,
};
const audioSource = { ...videoSource, chunkId: "c8", filename: "memo.m4a", modality: "audio", text: "Call the supplier on Monday.", startSec: 60, endSec: 120 };
delete (audioSource as Partial<typeof audioSource>).thumbnailUrl;

const urlFor = (n: number, startSec?: number) => ({
  url: `/api/v1/play/token-${n}`,
  expiresAt: new Date(Date.now() + 300_000).toISOString(),
  mimeType: "video/mp4",
  kind: "video",
  ...(startSec != null ? { startSec, endSec: startSec + 60 } : {}),
});

function handlers(urlRequests: string[]) {
  let n = 0;
  server.use(
    http.get("*/api/v1/documents", () => HttpResponse.json({ documents: [makeDocument()] })),
    http.get("*/api/v1/threads", () => HttpResponse.json({ threads: [makeThread()] })),
    http.get(`*/api/v1/threads/${ids.thread}`, () =>
      HttpResponse.json({
        thread: makeThread(),
        messages: [
          { id: "u1", role: "user", content: "When did they ship the engine?", createdAt: "2026-12-21T10:00:00.000Z" },
          {
            id: "m1",
            role: "assistant",
            content: "In March, said at about 3:00 in the talk.[1] There's also a reminder in your memo.[2]",
            sources: [videoSource, audioSource],
            createdAt: "2026-12-21T10:00:01.000Z",
          },
        ],
      }),
    ),
    http.get("*/api/v1/media/c7/thumbnail", () => new HttpResponse("img", { headers: { "Content-Type": "image/webp" } })),
    http.post("*/api/v1/media/:chunkId/url", ({ request, params }) => {
      urlRequests.push(String(params.chunkId));
      const authorised = request.headers.get("Authorization")?.startsWith("Bearer ");
      if (!authorised) return HttpResponse.json({ error: { code: "UNAUTHORIZED", message: "no" } }, { status: 401 });
      return HttpResponse.json({ ...urlFor(++n, params.chunkId === "c7" ? 180 : 60), kind: params.chunkId === "c7" ? "video" : "audio" });
    }),
  );
}

describe("audio and video sources", () => {
  it("shows segments with their time span and plays a video segment from its start with a signed URL", async () => {
    const urlRequests: string[] = [];
    handlers(urlRequests);
    renderApp(`/chat/${ids.thread}`);

    const card = (await screen.findByText(/We shipped the new engine/)).closest("li")!;
    expect(within(card).getByText("03:00–04:00")).toBeInTheDocument();
    expect(within(card).getByText("Video")).toBeInTheDocument();
    expect(await within(card).findByRole("img", { name: "Preview of talk.mp4, 03:00–04:00" })).toBeInTheDocument();
    expect(urlRequests).toEqual([]); // nothing is fetched until the user plays it

    await userEvent.click(within(card).getByRole("button", { name: "Play from 03:00" }));
    const video = (await within(card).findByLabelText("talk.mp4, 03:00–04:00")) as HTMLVideoElement;
    expect(video.tagName).toBe("VIDEO");
    expect(video.getAttribute("src")).toBe("/api/v1/play/token-1");
    expect(urlRequests).toEqual(["c7"]);

    // Once the metadata is in, the playhead goes to the segment's start.
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(180);

    await userEvent.click(within(card).getByRole("button", { name: "Hide player" }));
    expect(within(card).queryByLabelText("talk.mp4, 03:00–04:00")).toBeNull();
  });

  it("fetches a fresh URL when the old one stops working, and resumes where it was", async () => {
    const urlRequests: string[] = [];
    handlers(urlRequests);
    renderApp(`/chat/${ids.thread}`);

    const card = (await screen.findByText("Call the supplier on Monday.")).closest("li")!;
    expect(within(card).getByText("01:00–02:00")).toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: "Play from 01:00" }));
    const audio = (await within(card).findByLabelText("memo.m4a, 01:00–02:00")) as HTMLAudioElement;
    expect(audio.tagName).toBe("AUDIO");
    fireEvent.loadedMetadata(audio);
    audio.currentTime = 95;

    fireEvent.error(audio); // e.g. the 5-minute URL expired while paused
    await waitFor(() => expect(audio.getAttribute("src")).toBe("/api/v1/play/token-2"));
    fireEvent.loadedMetadata(audio);
    expect(audio.currentTime).toBe(95);
    expect(urlRequests).toEqual(["c8", "c8"]);
  });

  it("plays a whole recording on its document page", async () => {
    const doc = makeDocument({ id: ids.doc2, filename: "talk.mp4", mimeType: "video/mp4", kind: "video", durationSec: 3725, chunkCount: 62 });
    const asked: string[] = [];
    server.use(
      http.get(`*/api/v1/documents/${ids.doc2}`, () => HttpResponse.json({ document: doc })),
      http.post(`*/api/v1/documents/${ids.doc2}/url`, () => {
        asked.push(ids.doc2);
        return HttpResponse.json(urlFor(1));
      }),
    );
    renderApp(`/library/${ids.doc2}`);

    const video = await screen.findByLabelText("talk.mp4");
    expect(video.tagName).toBe("VIDEO");
    expect(video.getAttribute("src")).toBe("/api/v1/play/token-1");
    expect(screen.getByText("1:02:05")).toBeInTheDocument();
    expect(screen.getByText("Segments indexed")).toBeInTheDocument();
    expect(asked).toEqual([ids.doc2]);
  });
});
