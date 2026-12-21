import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { server } from "../test/server";
import { frame, sseResponse } from "../test/sse";
import { ids, makeDocument, makeThread, renderApp } from "../test/render";

// Resizing needs a real canvas; the composer's use of it is what's tested here.
vi.mock("../lib/images", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  toChatImage: vi.fn(async (file: File) => ({ mediaType: "image/jpeg", data: "QUJD", previewUrl: `blob:preview-${file.name}`, name: file.name })),
}));

const imageSource = {
  chunkId: "c9",
  documentId: ids.doc2,
  filename: "cat.png",
  modality: "image",
  text: "A tabby cat asleep on a red sofa.",
  thumbnailUrl: "/media/c9/thumbnail",
  mediaUrl: "/media/c9",
  score: 0.9,
};
const attachedId = "0b5a6c1e-2f3d-4e5f-8a9b-0c1d2e3f4a5b";

function handlers(fetched: string[]) {
  const image = (type: string) => ({ request }: { request: Request }) => {
    fetched.push(new URL(request.url).pathname);
    return new HttpResponse("image-bytes", { headers: { "Content-Type": type } });
  };
  server.use(
    http.get("*/api/v1/documents", () => HttpResponse.json({ documents: [makeDocument()] })),
    http.get("*/api/v1/threads", () => HttpResponse.json({ threads: [makeThread()] })),
    http.get(`*/api/v1/threads/${ids.thread}`, () =>
      HttpResponse.json({
        thread: makeThread(),
        messages: [
          { id: "u1", role: "user", content: "Is this my cat?", images: [{ id: attachedId }], createdAt: "2026-12-21T10:00:00.000Z" },
          { id: "m1", role: "assistant", content: "Yes, it looks like the cat in your photo.[1]", sources: [imageSource], createdAt: "2026-12-21T10:00:01.000Z" },
        ],
      }),
    ),
    http.get(`*/api/v1/threads/${ids.thread}/images/:imageId`, image("image/jpeg")),
    http.get("*/api/v1/media/c9/thumbnail", image("image/webp")),
    http.get("*/api/v1/media/c9", image("image/jpeg")),
  );
}

describe("images in chat", () => {
  it("shows a saved conversation's attached image and image sources, fetched with auth, and opens them full size", async () => {
    const fetched: string[] = [];
    handlers(fetched);
    renderApp(`/chat/${ids.thread}`);

    const attached = await screen.findByRole("img", { name: "Attached image 1" });
    await waitFor(() => expect(attached.getAttribute("src")).toMatch(/^blob:/));
    expect(fetched).toContain(`/api/v1/threads/${ids.thread}/images/${attachedId}`);

    const card = screen.getByText("A tabby cat asleep on a red sofa.").closest("li")!;
    expect(within(card).getByText("Image")).toBeInTheDocument();
    expect(await within(card).findByRole("img", { name: "Preview of cat.png" })).toBeInTheDocument();
    expect(fetched).toContain("/api/v1/media/c9/thumbnail");

    await userEvent.click(within(card).getByRole("button", { name: "View image" }));
    const dialog = screen.getByRole("dialog", { name: "cat.png" });
    expect(await within(dialog).findByRole("img", { name: "cat.png" })).toBeInTheDocument();
    expect(fetched).toContain("/api/v1/media/c9");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("attaches images to a question: previews, remove, a limit of 3, and sends them with the message", async () => {
    const bodies: unknown[] = [];
    handlers([]);
    server.use(
      http.post("*/api/v1/chat/stream", async ({ request }) => {
        bodies.push(await request.json());
        return sseResponse([frame("sources", { sources: [] }), frame("done", { threadId: ids.thread, messageId: "m2", answer: "A dog." })]);
      }),
    );
    renderApp(`/chat/${ids.thread}`);
    const input = await screen.findByLabelText("Choose images to attach");
    const file = (name: string) => new File(["x"], name, { type: "image/png" });

    await userEvent.upload(input, [file("a.png"), file("b.png")]);
    const attached = screen.getByRole("list", { name: "Attached images" });
    expect(await within(attached).findByRole("img", { name: "b.png" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Remove a.png" }));
    expect(within(attached).queryByRole("img", { name: "a.png" })).toBeNull();

    await userEvent.upload(input, [file("c.png"), file("d.png"), file("e.png")]);
    expect(await screen.findByRole("alert")).toHaveTextContent("up to 3 images");
    expect(within(attached).getAllByRole("img")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Attach images" })).toBeDisabled();

    await userEvent.type(screen.getByLabelText("Question"), "What animal is this?{Enter}");
    await screen.findByText("A dog.");
    expect(bodies).toEqual([
      {
        message: "What animal is this?",
        threadId: ids.thread,
        images: [1, 2, 3].map(() => ({ mediaType: "image/jpeg", data: "QUJD" })),
      },
    ]);
    // The sent question shows its images from the local previews; the composer is empty again.
    const bubble = screen.getByText("What animal is this?").closest("li")!;
    expect(within(bubble).getAllByRole("img").map((i) => i.getAttribute("src"))).toEqual([
      "blob:preview-b.png",
      "blob:preview-c.png",
      "blob:preview-d.png",
    ]);
    expect(screen.queryByRole("list", { name: "Attached images" })).toBeNull();
  });
});
