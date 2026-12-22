# Multimodal Agentic RAG — Project Plan

**Stack:** Node 22 + TypeScript + Express on Vercel · MongoDB Atlas + Mongoose + Atlas Vector Search · LangGraph.js · Claude (generation) · Gemini Embedding 2 (multimodal embeddings) · Inngest (jobs) · Vercel Blob (files) · JWT auth · Vite + React + TypeScript + Tailwind CSS v4 · Axios

> Library APIs, Vercel limits and Gemini limits were written from general knowledge. Verify them against current docs at the start of each phase.

---

## 1. Supported content

| Input | Unit | Embedded as | What Claude sees when it answers |
|---|---|---|---|
| Text / Markdown / DOCX | Text chunks (~800–1,000 tokens, ~15% overlap) | Text | Text |
| PDF | One chunk per page (+ text chunks for text-heavy pages) | Page (PDF/image) + extracted text | Page image + extracted text |
| Images (PNG/JPG/WebP) | One chunk per image | Image | Image + generated caption |
| Audio (MP3/WAV/M4A) | Time segments (30–60 s) | Audio segment | Transcript with timestamps |
| Video (MP4/MOV) | Time segments (30–60 s) | Video segment | Transcript + 1–3 keyframe images |
| **Query:** text or image | — | Same model, same vector space | — |

- Every chunk also stores a **text version** (the text itself, a caption or a transcript), used for grading, full-text search, citations and Claude's context.
- Claude can't take audio or video as input, so it gets transcripts and keyframes instead.
- `gemini-embedding-2`: max 8,192 input tokens; output 128–3072 dims (Matryoshka). **This project uses 1536.** Check the current per-request limits for video and audio length, and set the segment size to fit them.

## 2. Vercel constraints that shape the design

| Constraint | Consequence |
|---|---|
| No always-on processes | Inngest calls functions over HTTP |
| Function time limits (depend on your plan) | Ingestion split into small Inngest steps |
| ~4.5 MB request body limit | Browser uploads go straight to **Vercel Blob** (client uploads) |
| Bundle size limits, no `ffmpeg` | Audio and video splitting runs on the **media worker** container |
| Many short-lived instances | Cached Mongoose connection; rate limiting uses a shared store |
| Streaming supported | SSE chat streaming from Express |

## 3. The agentic flow

```
user message (text and/or image)
   → agent (Claude Sonnet 5.5 with tools):
        search_knowledge(query, modalities?, documentIds?)
        search_by_image(imageRef)
        or answer directly
   → retrieve: embed query → $vectorSearch + Atlas Search full-text, fused by rank (filter: userId, modality?)
   → grade (Claude Haiku 5.5: text version + thumbnail for visual chunks)
        not relevant → rewrite query / change modality filter → retrieve again (max N loops)
        relevant     → build mixed context:
                         text → text
                         images / PDF pages / keyframes → image blocks
                         audio / video → transcript + timestamps
   → generate answer with citations (doc, page, image, mm:ss)
   → check the answer: grounded and actually answers the question?
        no → regenerate or say "I don't know"
   → stream answer + source cards
```

## 4. Tech stack

### Backend (Node 22 + TypeScript + Express on Vercel)
| Layer | Choice |
|---|---|
| API | Express, exported as a Vercel function |
| Validation | Zod (shared package) |
| Orchestration | `@langchain/langgraph` + `@langchain/core` |
| Answer LLM | Claude Sonnet 5.5 via `@anthropic-ai/sdk`, called from the LangGraph nodes. Not `@langchain/anthropic`: the agent needs `search_result` citations inside tool results, server-side `fallbacks`, `effort`, mid-conversation `system` messages, and thinking blocks echoed back unchanged (append-only history). |
| Helper LLM | Claude Haiku 5.5: grading, captions |
| Transcription | A Gemini Flash-class model via `@google/genai` |
| Embeddings | `gemini-embedding-2`, 1536 dims |
| Database | MongoDB Atlas + Mongoose |
| Vector search | Atlas Vector Search; filter fields `userId`, `modality`, `documentId` |
| Full-text search | Atlas Search on `Chunk.text` |
| Memory | `@langchain/langgraph-checkpoint-mongodb` |
| File storage | Vercel Blob, **private** store `multimodal-rag-files` (originals + derived media); paths `users/<userId>/uploads/…` and `users/<userId>/docs/<documentId>/…` |
| Background jobs | Inngest |
| Parsing | `pdf-parse` / `unpdf`, `mammoth`, `@langchain/textsplitters` |
| PDF page images | `unpdf` / `pdfjs-dist` |
| Image processing | `sharp` |
| Auth | `jose` (JWT), `@node-rs/argon2` |
| Security | `helmet`, `express-rate-limit` (MongoDB-backed shared store), `cookie-parser`; daily cost limits (`Usage`) |
| Observability | LangSmith (optional tracing of each chat run, with user ratings attached) + `pino` |
| Testing | Vitest + Supertest, plus an eval script (`tests/evals`) |

### Media worker (Docker container on Railway, Fly.io or Cloud Run)
| Layer | Choice |
|---|---|
| Runtime | Node 22 + Express + `inngest/express` `serve()` |
| Media | `ffmpeg` via `fluent-ffmpeg` or child processes |
| Jobs | `media/segment.requested`: split, keyframes, thumbnails → Blob |
| Code sharing | `packages/shared`, `packages/core` |

### Frontend (Vite + React + TypeScript + Tailwind CSS v4 + Axios)
| Layer | Choice |
|---|---|
| Build | Vite, static deploy on Vercel |
| Styling | Tailwind v4 via `@tailwindcss/vite`; CSS-first config (`@import "tailwindcss";` + `@theme`), no `tailwind.config.js` |
| Components | Small Tailwind components in `components/ui` (Button, ConfirmButton, TextField). shadcn/ui was not adopted: the app needs few primitives so far; revisit if that grows. |
| Routing | React Router |
| HTTP client | Axios for all REST calls (see section 5) |
| Chat streaming | `fetch` + ReadableStream, for `POST /chat/stream` only |
| Answer rendering | `react-markdown` + `remark-gfm` (GitHub-flavoured Markdown; raw HTML is not rendered). A small remark plugin turns `[n]` in text nodes into citation buttons, so markers in code stay literal. Adds ~50 kB gzipped; lazy-load if bundle size matters. |
| Server state | TanStack Query with Axios-based query and mutation functions |
| Uploads | `@vercel/blob/client` `upload()` (token from an Axios call), `onUploadProgress` |
| Multimodal input | Paste/attach image in the chat box (Phase 7, up to 3 per question); optional voice note |
| Media display | Image lightbox, PDF page preview, `<audio>`/`<video>` that jump to timestamps |
| Forms | React Hook Form + Zod |
| Testing | Vitest + React Testing Library + MSW |

## 5. HTTP client decision (frontend)

- **Axios for every REST call:** auth, documents, threads, feedback, upload tokens, non-streaming chat.
- **`fetch` only for `POST /chat/stream`**, reading the same in-memory access token through a shared token store, so auth behaves the same everywhere.
- **Newer Axios versions include a `fetch` adapter that may support streaming.** If testing confirms it works, you can move streaming to Axios too.

```
lib/http/
├── tokenStore.ts     # in-memory access token: get/set/clear + subscribe
├── axios.ts          # axios.create({ baseURL: '/api/v1', withCredentials: true, timeout })
│                     #   request interceptor  → add Authorization: Bearer <token>
│                     #   response interceptor → on 401: one shared /auth/refresh call,
│                     #      queue the other failed requests, retry once;
│                     #      if the refresh fails → clear token, redirect to /login
├── errors.ts         # turn AxiosError into { code, message, fieldErrors }
└── stream.ts         # fetch-based SSE reader for /chat/stream (uses tokenStore,
                      #   refreshes and retries once on 401)
lib/api/
├── auth.ts           # register, login, refresh, logout, me
├── documents.ts      # list, get, create, delete, uploadToken
├── threads.ts        # list, get, delete
├── chat.ts           # send (non-streaming)
└── feedback.ts       # submit
```

Rules:
- Every API function parses responses with the **shared Zod schemas**, so the frontend and backend contracts can't drift apart.
- **Only one refresh request runs at a time.** Ten requests failing with 401 together must trigger one `/auth/refresh`, not ten. Otherwise refresh-token rotation sees the extra calls as token reuse and logs the user out.
- Use an `AbortController` for cancellable requests (search-as-you-type, leaving a page).

## 6. Ingestion pipeline (Inngest)

`document/ingest.requested` `{ documentId, userId }` sends each file down a path based on `kind`:

- **Text / DOCX:** `parse` → `chunk` → `embed-batch-N` → `finalize`
- **PDF:** `split-pages` → `render-page-images` → `extract-text` → `embed-pages-batch-N` → `caption-pages` (optional) → `finalize`
  - *As built (Phase 2):* one `parse-and-chunk` step splits the PDF into single-page PDFs (pdf-lib, stored in Blob) and extracts each page's text (unpdf). `gemini-embedding-2` embeds each single-page PDF directly, so no page images are rendered. Pages with almost no text get a Claude Haiku caption (`caption-pages`). Pages with more than about 3,000 characters also get text chunks. Page thumbnail images for the UI are deferred to Phase 7.
  - *As built (Phase 7):* `render-pages-N` steps (10 pages each) render every page with unpdf + `@napi-rs/canvas` to a JPEG (≤1280 px, `Chunk.imageUrl`) and a WebP thumbnail (≤320 px, `Chunk.thumbnailUrl`). Best effort: a page that fails stays text-only, and a batch where nothing renders stops the rendering. Stage `rendering` ("Preparing pages").
  - Gemini finding: an array of plain strings in one `embedContent` call returns **one combined** embedding. Batch with one Content object per item (`embedMany` in `packages/core`).
- **Image:** `normalize` (`sharp`) → `caption` (Haiku) → `embed` → `finalize`
  - *As built (Phase 7):* PNG, JPEG and WebP. `parse-and-chunk` re-encodes with sharp (EXIF orientation, metadata stripped, transparency on white, ≤50 MP input) to `image.jpg` (≤1280 px; `mediaUrl` and `imageUrl`) and `thumb.webp` (≤320 px). One `image` chunk; Haiku writes the caption (its text version, fallback "Image: <filename>"); `gemini-embedding-2` embeds the JPEG.
- **Audio / video:** `media/segment.requested` (media worker) → `transcribe-segments` (Gemini) → `embed-segments-batch-N` → `finalize`
  - *As built (Phase 8):* MP3, WAV, M4A (`audio/mp4`), MP4 and MOV; up to `MAX_MEDIA_UPLOAD_MB` (200). `parse-and-chunk` checks the user's media allowance (`MAX_MEDIA_MINUTES` in total, default 60) and calls the worker's `segment-media` function with `step.invoke` (cross-app `referenceFunction`, 2 h timeout); it is never triggered by an event.
  - The worker downloads the original once per container, probes it (ffprobe), refuses it if it's longer than the allowance left (`too_long`) or has no audio/video (`unreadable`), and cuts 60 s segments (`segmentBounds`: a tail under 15 s joins the last segment, so ≤ 75 s, under the ~80 s limit for video with audio in one `gemini-embedding-2` request). Steps of 10 segments: audio → mono 16 kHz MP3; video → ≤480p 15 fps H.264 MP4 + mono AAC, cut exactly (re-encoded), plus 3 keyframes (15/50/85 %) joined side by side into one JPEG strip (360 px high, `Chunk.imageUrl`, what Claude sees) and a WebP thumbnail. Then a best-effort playback copy (≤720p H.264/AAC MP4, or AAC M4A, faststart). All files go under `users/<userId>/docs/<documentId>/media/`, so the delete job removes them. The worker needs Blob only (no database).
  - Back in the API: `store-segments` inserts one chunk per segment (`modality` audio/video, `startSec`/`endSec`, `mediaUrl` = the clip) and sets `Document.durationSec` and `playbackPathname`; if the document was deleted meanwhile, it removes the worker's files instead. `transcribe-batch-N` (4 at a time) sends each clip inline to the Flash model with a JSON schema `{ transcript, visual }`: the text version is the transcript (video: "Speech:" + "On screen:" description; audio: + "Sound:"), or "No speech in <file> at mm:ss." Embedding sends one clip per request (the model takes one audio/video per request), 4 in parallel per step.
  - Stages: `segmenting` (no count), `transcribing` (done/total), `embedding`.

Shared settings:
- **Retries:** 3 per step. An `onFailure` handler sets `status: 'failed'` and saves the error.
- **Concurrency:**
  - 2 jobs per user (`key: event.data.userId`).
  - A global limit on embedding and transcription steps (Gemini rate limits).
- **Progress:** `Document.progress` updates after each step.
- **`document/delete.requested`:** removes chunks and all blobs.
- **Per-user limits:** maximum file size, maximum media minutes, monthly embedding budget.
- Served at `/api/inngest` with `serve()` from `inngest/express`; registered on deploy by the Vercel integration. Local development: `npx inngest-cli dev`.

## 7. Data model (Mongoose)

```
User          { _id, email (unique), passwordHash, name, role, createdAt }
RefreshToken  { _id, userId, tokenHash, family, expiresAt (TTL), revokedAt, replacedBy, createdAt }

Document      { _id, userId, filename, mimeType,
                kind: 'text'|'pdf'|'image'|'audio'|'video',
                blobUrl, sizeBytes, durationSec?, pageCount?,
                status: 'uploaded'|'processing'|'ready'|'failed'|'deleting',
                progress: { stage, done, total }, chunkCount, error, createdAt }

Chunk         { _id, userId, documentId,
                modality: 'text'|'image'|'pdf_page'|'audio'|'video',
                text, mediaUrl?, imageUrl? /* JPEG Claude sees */, thumbnailUrl?, keyframeUrls?: [String],
                page?, startSec?, endSec?, metadata,
                embedding: [Number] /* 1536 */, createdAt }

Thread        { _id /* = LangGraph thread_id */, userId, title, turnCount, imageCount, lastMessageAt,
                checkpointId? /* last successful run's checkpoint */,
                runningUntil? /* per-thread run lock */, createdAt }
                // The conversation itself lives in the LangGraph checkpoint (MongoDBSaver,
                // collections `checkpoints` / `checkpoint_writes`), including a display transcript.

Feedback      { _id, userId, threadId, messageId /* assistant message in the transcript */,
                rating: 'up'|'down', comment?, createdAt, updatedAt }   // unique { userId, messageId }
```

Indexes (`scripts/create-indexes.ts`, because Mongoose doesn't manage Atlas search indexes):
- **Vector Search** on `embedding`: 1536 dims, cosine, with filter fields `userId`, `modality` and `documentId`.
- **Atlas Search** (full-text) on `text`.
- **Regular indexes:** `{ userId, documentId }` and `{ userId, createdAt }`.

**Every `$vectorSearch` must filter on `userId`**, or users can retrieve each other's files.

## 8. Media access and privacy

- Media is served only through authenticated endpoints (`/documents/:id/file`, `/media/:chunkId`), which check ownership. Raw blob URLs never reach the browser.
- `<img>`, `<video>` and `<audio>` tags can't send an `Authorization` header:
  - Images and thumbnails: fetch with Axios (`responseType: 'blob'`) and use `URL.createObjectURL`.
  - Audio and video: the API returns a **short-lived signed URL** (a 5-minute media token) that the player streams from.
- When sending images to Claude, the server sends them as base64.
  - *As built (Phase 7):* the agent's history stores image *references* (an image block whose base64 data is `blob:<pathname>`), filled in with the bytes right before each Claude call (`graph/images.ts`). The checkpoint stays small, and the bytes are identical on every call (append-only history). Referenced images live under the thread's own prefix `users/<userId>/threads/<threadId>/` (`attachments/<uuid>.jpg` for images attached to questions, `context/<chunkId>.jpg` for copies of result pictures), so a conversation stays readable after a document is deleted. Deleting the thread (or the user) deletes the prefix.
  - Sources carry API paths, never blob pathnames: `thumbnailUrl: /media/<chunkId>/thumbnail`, `mediaUrl: /media/<chunkId>`. The browser fetches them with Axios as blobs (`useAuthedImage`).
- *As built (Phase 8):* `POST /media/:chunkId/url` (a segment, with its `startSec`/`endSec`) and `POST /documents/:id/url` (a whole recording) return `{ url: /api/v1/play/<token>, expiresAt, mimeType, kind }`. The token is an HS256 JWT signed with `MEDIA_URL_SECRET` (audience `mrag-media`, so an access token isn't accepted and vice versa) naming the user and document, valid 5 minutes; the path holds no blob pathname. `GET /play/:token` checks it, finds the document (owner, not deleting) and streams the playback copy (or the original) with a single HTTP Range passed through to Blob storage (206 + `Content-Range`), `Accept-Ranges: bytes`, `Cache-Control: private, max-age=300`. Players re-fetch a URL when the old one stops working and resume at the same time.

## 9. Auth (JWT)

- **Access token:** 15 minutes, signed with `jose`, kept in memory (`tokenStore`). Axios attaches it through an interceptor; `stream.ts` reads it for `fetch`.
- **Refresh token:**
  - 30 days, in an httpOnly, Secure, SameSite=Strict cookie (`withCredentials: true` on Axios).
  - Its hash is stored in MongoDB and rotated on every refresh; reuse of an old one revokes the token family.
- **On app load**, `AuthContext` calls `/auth/refresh` to restore the session.
- **Passwords:** argon2.
- **Same origin:** `/api/*` is rewritten to the API project, so there's no CORS. The refresh and logout endpoints check the `Origin` header.
- **`requireAuth`** on every `/api/v1/*` route except register, login, refresh and health. `/api/inngest` is verified with `INNGEST_SIGNING_KEY`.
- **Rate limits:** strict on login and register, per user on chat and uploads (values and store: Phase 10 in §13).
- **Several tabs:** the client refreshes inside a Web Locks lock shared by all tabs, so two tabs loading together don't send the same refresh token at once (which reuse detection would punish).

## 10. REST API (Express)

| Method | Endpoint | Client | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/auth/register` | Axios | Create account; returns access token + refresh cookie |
| `POST` | `/api/v1/auth/login` | Axios | Same |
| `POST` | `/api/v1/auth/refresh` | Axios | Rotate refresh token; returns new access token |
| `POST` | `/api/v1/auth/logout` | Axios | Revoke the refresh token, clear the cookie |
| `GET` | `/api/v1/auth/me` | Axios | Current user |
| `POST` | `/api/v1/uploads/token` | Axios | Blob client upload token (checks type and size) |
| `POST` | `/api/v1/documents` | Axios | Register an uploaded blob and start ingestion |
| `GET` | `/api/v1/documents` | Axios | List (filter by `kind`, `status`) |
| `GET` | `/api/v1/documents/:id` | Axios | Details + progress |
| `GET` | `/api/v1/documents/:id/file` | Axios (blob) | Authenticated original file |
| `DELETE` | `/api/v1/documents/:id` | Axios | Start deletion |
| `GET` | `/api/v1/media/:chunkId` | Axios (blob) | Authenticated derived media |
| `POST` | `/api/v1/media/:chunkId/url` | Axios | Short-lived signed URL for audio/video players (a segment: `startSec`, `endSec`) |
| `POST` | `/api/v1/documents/:id/url` | Axios | Same, for a whole audio/video document |
| `GET` | `/api/v1/play/:token` | `<audio>`/`<video>` | The recording, with Range support; the 5-minute token in the path replaces the access token |
| `POST` | `/api/v1/chat` | Axios | `{ message, images?, threadId?, documentIds? }` → `{ answer, sources[], threadId, messageId }`. `images`: up to 3 `{ mediaType, data /* base64 */ }`, ≤1 MB each |
| `POST` | `/api/v1/chat/stream` | **fetch** | SSE: tokens, steps, `sources`, `done` |
| `GET` | `/api/v1/threads` | Axios | List threads |
| `GET` | `/api/v1/threads/:id` | Axios | Thread + its transcript (`messages[]`: user and assistant turns, with sources; user turns list attached `images[]`) |
| `GET` | `/api/v1/threads/:id/images/:imageId` | Axios (blob) | An image attached to a question in the thread (owner only) |
| `DELETE` | `/api/v1/threads/:id` | Axios | Delete a thread |
| `POST` | `/api/v1/feedback` | Axios | Thumbs up/down |
| `POST` | `/api/inngest` | Inngest | Job endpoint (API app + media worker) |
| `GET` | `/api/v1/health` | Axios | Liveness + MongoDB |

Error format (all endpoints):
```
{ error: { code: 'VALIDATION_ERROR'|'UNAUTHORIZED'|'NOT_FOUND'|..., message, fieldErrors? } }
```
Source object:
```
{ chunkId, documentId, filename, modality, text, page?, startSec?, endSec?,
  thumbnailUrl?, mediaUrl?, score }
```
SSE events: `step` `{ name }`, `token` `{ text }`, `sources` `{ sources[] }`, `done` `{ threadId, messageId, answer }`, `error` `{ code, message }`.
- `token` streams the agent's text as it's written. A `search` or `retry` step means that text wasn't the final answer: the client clears its draft.
- `done.answer` is the final answer with its `[n]` citation markers (markers are added after generation, and a failed answer check can replace the text). The client shows it in place of the draft.

## 11. Project structure (pnpm monorepo)

> Actual layout: the pnpm workspace root is the repository root. `apps/api` and `packages/*` below live under `server/`, and `apps/web` lives in `client/` (package `@mrag/web`). The workspace root moved up from `server/` in Phase 1 so the web app can share `packages/shared`.

```
multimodal-agentic-rag/
├── apps/
│   ├── api/                          # Vercel project #1 (Express)
│   │   ├── src/
│   │   │   ├── createApp.ts          # Express, helmet, cookie-parser, routes, error handler
│   │   │   ├── index.ts              # Vercel entry
│   │   │   ├── config.ts
│   │   │   ├── auth/                 # tokens.ts, passwords.ts, middleware.ts
│   │   │   ├── routes/v1/            # auth, uploads, documents, media, chat, threads, feedback
│   │   │   ├── graph/                # state, tools, nodes, edges, prompts, builder
│   │   │   ├── jobs/                 # client, ingest, ingestMedia, deleteDocument, index
│   │   │   └── services/             # chatService, documentService, mediaService
│   │   ├── scripts/create-indexes.ts
│   │   ├── tests/                    # unit + evals/
│   │   └── vercel.json
│   ├── media-worker/                 # Docker container
│   │   ├── src/server.ts, functions/segment.ts
│   │   └── Dockerfile                # node:22 + ffmpeg
│   └── web/                          # Vercel project #2 (Vite + React)
│       ├── src/
│       │   ├── index.css             # @import "tailwindcss"; @theme { ... }
│       │   ├── lib/
│       │   │   ├── http/             # tokenStore, axios, errors, stream
│       │   │   └── api/              # auth, documents, threads, chat, feedback
│       │   ├── auth/                 # AuthContext, ProtectedRoute
│       │   ├── pages/                # Login, Register, Chat, Library, DocumentDetail
│       │   ├── components/
│       │   │   ├── chat/             # ChatWindow, MessageBubble, Composer, StepIndicator
│       │   │   ├── sources/          # SourceCard, ImageSource, PdfPageSource, MediaSource
│       │   │   └── library/          # UploadZone, DocumentList, ProgressBadge
│       │   ├── hooks/                # useChatStream, useDocuments, useUpload, useAuth, useMediaUrl
│       │   └── main.tsx
│       ├── vite.config.ts            # react() + tailwindcss(), dev proxy /api → localhost API
│       └── vercel.json               # rewrite /api/* → api project
├── packages/
│   ├── shared/                       # Zod schemas + types (API contracts, Source, SSE events, errors)
│   └── core/                         # Mongoose models, db connect, Gemini clients
├── pnpm-workspace.yaml
├── .env.example
├── PLAN.md
└── CLAUDE.md
```

## 12. Environment variables

```
# API / worker
ANTHROPIC_API_KEY, GOOGLE_API_KEY, MONGODB_URI, BLOB_READ_WRITE_TOKEN
INNGEST_EVENT_KEY, INNGEST_SIGNING_KEY
JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, MEDIA_URL_SECRET
ACCESS_TOKEN_TTL=15m, REFRESH_TOKEN_TTL=30d
EMBEDDING_DIMENSIONS=1536, MAX_UPLOAD_MB, MAX_MEDIA_UPLOAD_MB, MAX_MEDIA_MINUTES
GEMINI_FLASH_MODEL (optional)

# Media worker
BLOB_READ_WRITE_TOKEN, INNGEST_EVENT_KEY, INNGEST_SIGNING_KEY, PORT (host-set; MEDIA_WORKER_PORT locally)
FFMPEG_PATH, FFPROBE_PATH, MEDIA_WORK_DIR (optional)
LANGSMITH_TRACING, LANGSMITH_API_KEY, LANGSMITH_PROJECT (optional; API only)
LANGSMITH_ENDPOINT (optional; for LangSmith's EU or AWS site)
RETRIEVAL_MODE=hybrid|vector, RETRIEVAL_TOP_K=8, AGENT_EFFORT=low, HELPER_EFFORT=low (API, optional)
DAILY_CHAT_LIMIT=100, DAILY_TOKEN_LIMIT=3000000, APP_DAILY_TOKEN_LIMIT=30000000, DAILY_UPLOAD_LIMIT=50, DAILY_UPLOAD_MB=2000 (API, optional; 0/off = none)
RATE_LIMITS (API, optional; `off` disables rate limiting)

# Web (Vite)
VITE_API_BASE_URL=/api/v1
```

## 13. Phases

1. **Phase 0, setup:**
   - Monorepo with `shared` and `core` packages, an Atlas cluster, both Vercel projects linked.
   - Inngest + its Vercel integration, and the Inngest Dev Server locally.
   - `CLAUDE.md`, plus test calls to Claude and Gemini (text + image).
2. **Phase 1, auth:**
   - Backend: models, routes, `requireAuth`.
   - Frontend: `tokenStore`, the Axios instance with interceptors and a single shared refresh, `AuthContext`, Login and Register pages.
3. **Phase 2, text + PDF ingestion:** Blob upload → Inngest → chunks; create the indexes; test `$vectorSearch` with the `userId` filter.
4. **Phase 3, basic RAG:** retrieve → generate with citations; `POST /chat` called through Axios.
   - *As built:*
     - `POST /chat` embeds the message and runs `vectorSearch()` (top 8, user-scoped, chunks of `deleting` documents dropped).
     - It passes the hits to Claude Sonnet 5.5 as `search_result` blocks with citations on, one text block per paragraph. Effort is `low`, with the `"default"` server-side fallback on refusals.
     - Answers come back with `[n]` markers. `sources[]` holds only the cited chunks, numbered in order of first citation, so marker `[n]` is `sources[n-1]`. If nothing matches, the API answers without calling Claude.
     - Context is the chunk text only (text, extracted page text or page caption); PDF page images go into the context in Phase 4/7.
     - Phase 3 is stateless: there is no history yet, and `threadId` is returned (echoed, or a new UUID) only so the contract is stable. Stored threads and the ownership check arrive with the checkpointer in Phase 5.
     - `documentIds?` limits the search to some documents. `images?` arrives in Phase 7.
5. **Phase 4, agentic behaviour:** tools, grading, query rewriting, answer check.
   - *As built:*
     - A LangGraph `StateGraph` in `apps/api/src/graph/`: `agent → (search → grade → rewrite?)* → agent → check → done`.
     - **Agent:** Claude Sonnet 5.5 with one tool, `search_knowledge(query, modalities?, documentIds?)` (strict schema). It answers greetings directly and searches for everything else. `search_by_image` arrives in Phase 7.
     - **Scope:** the request's `documentIds` are a hard limit. The tool's `documentIds` can only narrow it, and an empty intersection searches nothing.
     - **Grading:** Claude Haiku 5.5 grades each new hit against the query, using structured output. Chunks already shown to the agent are not sent again.
     - **Rewriting:** with no new relevant hits, Haiku rewrites the query (and drops any modality filter). At most 2 rewrites per question. There is no rewrite when the search also matched chunks the agent already has; the tool result says they were already returned.
     - **Limits:** at most 4 searches per question and 8 agent turns. Past the search limit, the tool result tells the agent to answer with what it has.
     - **Tool results:** relevant chunks go back as `search_result` blocks with citations. `[n]` markers use the order of every `search_result` block sent in the conversation.
     - **Answer check:** Haiku checks that the answer is grounded in its cited sources and answers the question (or clearly says it isn't in the documents). On failure, the failed answer turn is dropped and the agent regenerates once, with the problem given in a mid-conversation `system` message. A second failure returns a fixed "couldn't find a reliable answer" reply. From Phase 5 the check also sees the last three turns of the conversation, so follow-ups and questions about the conversation itself ("what did I ask first?") are judged correctly; the agent answers those from the conversation without searching.
     - History is append-only apart from dropping that trailing failed answer, so thinking blocks stay valid.
     - Effort: agent `low`, Haiku `low`, to be tuned in Phase 9.
     - `POST /chat` keeps its Phase 3 contract. The graph records step names (`search`, `grade`, `rewrite`, `answer`, `check`, `retry`) for the Phase 5 SSE `step` events.
6. **Phase 5, memory and streaming:**
   - MongoDB checkpointer, SSE endpoint, the `fetch` reader in `stream.ts`. Test on a Vercel preview.
   - Optionally try the Axios `fetch` adapter for streaming. Switch only if it passes the same tests.
   - *As built:*
     - **Threads:** a `Thread` document per conversation, and its `_id` is the LangGraph `thread_id`. A request with a `threadId` must own that thread (otherwise 404). Without one, a thread is created, titled with the first question; if that first run fails, the empty thread is deleted.
     - **Run lock:** one run per thread at a time. `runningUntil` is set atomically (5-minute lease, longer than a function can run); a second request gets 409.
     - **Checkpointer:** `MongoDBSaver` on Mongoose's `MongoClient`, run with `durability: "exit"` (one checkpoint per run). The `setup()` indexes are created by `create-indexes`.
     - **Failed runs:** LangGraph still saves a checkpoint when a run fails or is aborted, and after an abort the save can land after the error reached us.
       - So `Thread.checkpointId` records the last *successful* run's checkpoint. Each run starts from it (`checkpoint_id` in the config) and transcripts are read at it, so a stray checkpoint is never used.
       - Failed runs are rolled back right away as a best effort. After each success, every checkpoint except the recorded one is pruned, strays included.
     - **Graph state across turns:** the agent `messages`, the `results` that citations index into, and a display `transcript` (`{ id, role, content, sources?, createdAt }`) carry over. Per-run fields are reset by a `prepare` node, which also repairs a history a crashed run could leave invalid (a dangling `tool_use`, or a trailing `system` note). A `finish` node appends the user and assistant turns to the transcript.
     - **Thread size:** at most 25 questions per thread (409, "start a new conversation"). This bounds context and checkpoint size (MongoDB's 16 MB document limit).
     - **Streaming:** `POST /chat/stream` runs the same graph with `streamMode: ["custom", "values"]`. Nodes emit `step` and `token` events through `config.writer`, and the agent turn uses `messages.stream()`. There's a 15-second heartbeat comment, and a client disconnect aborts the run (nothing is saved).
       - On Vercel the disconnect does **not** reach the Express function (tested 2026-12-21 on production, direct and through the web rewrite): the run finishes and its turn is saved, typically within seconds. The client stops reading either way. `server/apps/api/vercel.json` sets `supportsCancellation: true` (Vercel's opt-in, documented for Web `Request.signal` handlers) and both chat routes register their run with `waitUntil`, so if Vercel does start cancelling, the cleanup (unlock, rollback) still finishes. Revisit in Phase 10 (cost limits). *Phase 10:* such runs are counted in the daily usage like any other (see Phase 10).
     - **Fallbacks:** after a mid-stream fallback, the thinking and `tool_use` blocks before the last `fallback` block are not echoed into history, per the API rules.
     - **Client:** `lib/http/stream.ts` reads SSE with `fetch` and the shared `tokenStore`; on a 401 it runs the same single-flight `refreshSession()` as Axios, then retries once. The Axios `fetch` adapter was not adopted.
     - **Thread endpoints:** `GET/DELETE /threads/:id` and `GET /threads`. Deleting removes the checkpoints too.
7. **Phase 6, frontend:** chat, library, upload progress, text and PDF source cards (Axios + TanStack Query).
   - *As built:*
     - **Routes:** `/chat` (new conversation), `/chat/:threadId`, `/library`, `/library/:documentId`; everything else goes to `/chat`. Signed-in pages share `AppShell` (top bar: Chat, Library, account, log out). Logging out clears the TanStack Query cache.
     - **Chat:** a sidebar lists conversations (`GET /threads`) with New chat and delete (inline confirm). A conversation loads its transcript (`GET /threads/:id`) and continues over the stream. The first answer of a new conversation seeds the thread's query cache and the sidebar list, then moves to `/chat/:threadId` without a reload.
     - **Composer:** Enter sends, Shift+Enter adds a line, Stop aborts the stream (shown as "You stopped this answer"; on Vercel the server still finishes and saves it, see Phase 5). A picker limits the search to chosen ready documents (`documentIds`); `/chat?doc=<id>` starts with one. At 25 questions the box is disabled with a link to a new conversation.
     - **Citations and source cards:** `[n]` markers become buttons that highlight and scroll to source card n (markers with no matching source stay text). A card shows the file, page and an expandable excerpt. PDF sources (`pdf_page`, or any source with a page) open the original at that page: Axios fetches `/documents/:id/file` as a blob, then a tab opened at click time (so popup blockers allow it) loads `blob:…#page=n`. Every card links to its document page.
     - **Library:** drag-and-drop or pick several files; they upload one at a time with a progress bar (Vercel Blob `onUploadProgress`), and unsupported types are rejected before upload. The list polls every 2 s while anything is processing and shows the stage (Reading, Indexing) with a progress bar; filter by type and search by name; delete with an inline confirm.
     - **Document page:** details (size, pages, passages indexed, date), live progress, Open file, Ask about this document, delete.
     - **Tests:** MSW page tests drive the whole app (`test/render.tsx`). The UI was also driven end to end in Edge (playwright-core, a scratch script) against local dev servers with real Claude, Gemini and Atlas.
     - **Feedback (added after Phase 6):** `POST /feedback` `{ threadId, messageId, rating: 'up'|'down', comment? }` rates an answer. The thread must be the user's and `messageId` an assistant message in its transcript (404 otherwise). One `Feedback` per user and message (unique index): rating again replaces the rating and comment. `GET /threads/:id` attaches the user's own `feedback` to assistant messages; deleting a thread (or the user, `delete-user`) deletes its feedback. In the UI, "Was this helpful?" sits under each answer; a thumbs down asks what was wrong (optional).
8. **Phase 7, images:** ingestion, `search_by_image`, image blocks in Claude's context, image source cards (blob URLs from Axios).
   - *As built:*
     - **Ingestion:** images and PDF page rendering as in section 6. `GET /media/:chunkId` (normalised image, or a PDF page as a single-page PDF) and `/media/:chunkId/thumbnail` check the chunk's owner and that its document isn't being deleted; `Cache-Control: private, max-age=3600`.
     - **Attached images:** `POST /chat` and `/chat/stream` take `images` (≤3 per question, ≤1 MB each decoded; the browser downsizes to ≤1568 px JPEG). The server re-encodes them with sharp before taking the thread (unreadable data is a 400), stores them under the thread, and counts them: at most 12 per conversation (409). The JSON limit on `/api/v1/chat` is 4.5 MB (Vercel's body limit).
     - **Agent:** attached images go into the user turn, each after a label (`image_1`, `image_2`, numbered across the conversation). A second tool, `search_by_image(image, modalities?, documentIds?)`, takes a label (embeds that image with Gemini) or a result's chunk id (reuses its stored embedding and leaves that chunk out). There is no query rewrite for image searches.
     - **Pictures in context:** for image and rendered-page results, the picture is sent after the tool results in the same user turn, labelled with the result's source: the API rejects a tool result that mixes `search_result` blocks with anything else. At most 3 pictures per search and 40 per conversation; beyond that, results are text-only.
     - **Grading and checking:** Haiku grades with each hit's thumbnail (and the query image for an image search). The answer check sees this question's attachments and the pictures of cited sources (up to 4), so claims about what an image shows can pass.
     - **Thinking blocks:** adding the tool changed the system prompt and tool list, which invalidates the thinking blocks of conversations started before. Every agent call sends `thinking.block_binding.prefix_mismatch_behavior: "drop_block"` (beta `thinking-binding-controls-2026-08-01`), so such blocks are dropped instead of failing the request. New conversations stay append-only, so nothing is dropped there.
     - **UI:** the composer attaches images (button or paste) with previews; sent questions show their images (local preview, then `GET /threads/:id/images/:imageId`). Source cards show thumbnails: an image opens full size in a lightbox, a page opens the PDF at that page. The library takes images, and the document page shows the image.
     - **Checked:** 95 API and 35 client tests; a local end-to-end run against real Claude, Gemini, Atlas and Blob (26/26: captions, rendering, media access, a chart read from its picture, `search_by_image` with an attachment, cleanup); and the UI driven in Edge (12/12).
9. **Phase 8, audio and video:** media worker, transcription, timestamp citations, signed media URLs, players.
   - *As built:*
     - **Media worker** (`server/apps/media-worker`): a second Inngest app (`mrag-media-worker`), Express + `inngest/express` + ffmpeg, packaged by `Dockerfile` (Debian `ffmpeg`, build from the repo root). One function, `segment-media`, invoked by the API with `step.invoke`; details in section 6. It needs Blob and Inngest keys only. Not deployed yet: it needs a container host (Railway, Fly.io or Cloud Run) and its URL synced in Inngest Cloud.
     - **Ingestion:** section 6. Per-file upload limit `MAX_MEDIA_UPLOAD_MB` (200), per-user total `MAX_MEDIA_MINUTES` (60).
     - **Gemini resilience** (`packages/core/src/gemini.ts`): every call has a timeout (a request hung for 10+ minutes under load on 2026-12-22) and retries 429/503/timeouts briefly; budgets keep a step's worst case under Vercel's 300 s. Transcription falls back to `gemini-3.1-flash-lite` when the main Flash model is overloaded or out of quota (`gemini-3.7-flash` shared 3.8's free-tier quota). A used-up daily quota is not retried: the document fails with a plain message.
     - **Agent:** source titles carry the time span (`talk.mp4, video 03:00–04:00`); the system prompt explains segments, keyframes and that result pictures don't come from the user; video results send their keyframe strip as the result picture; `search_by_image` accepts a video result's chunk id.
     - **Playback:** section 8.
     - **UI:** source cards for segments show the time span, a keyframe thumbnail (video) and "Play from mm:ss", which opens a player in the card at the segment's start. The document page plays the whole recording and shows its length and segment count. Library stages: "Splitting recording", "Transcribing". The upload zone takes .mp3, .wav, .m4a, .mp4, .mov.
     - **Checked:** API 109, client 38, worker 6 (real ffmpeg), core 5 tests. Local end-to-end run against real Atlas, Blob, Gemini, Claude and the Inngest Dev Server (18/18): an 82 s MP4 (2 segments) and an M4A ingested; answers cite the right segment with timestamps; thumbnail and clip served; signed URL, Range 206, tampered token refused; cleanup. The UI driven in Edge (8/8): the document page plays and seeks the video and plays the audio; "Play from 01:00" in a source card plays from 60 s. Deployed 2026-12-22: the worker image built and runs on Railway (synced to Inngest Cloud as `mrag-media-worker`); production smoke test passed (an M4A ingested in 10 s, answer cited it with a time span, signed URL Range 206, tampered token 401, cleanup).
     - **Known limits:** a free-tier Gemini key allows about 20 Flash requests a day, one per minute of recording, so real use needs a paid key. The worker cuts a file's segments one after another, and the playback copy is a single ffmpeg pass in one step, so long videos take minutes on a small container (locally, a 20 s M4A went through the worker in 8 s; the 82 s test video took several minutes, mostly uploading its files over a slow home connection).
10. **Phase 9, quality:** evals covering each modality, LangSmith, tuning, optional hybrid search.
   - *As built:*
     - **Eval set** (`server/apps/api/tests/evals/`): one fictional company, Kestrel Labs, with each fact in exactly one file: a handbook (Markdown, 2 chunks), a 3-page PDF report (page 2 is only a chart picture), three images (whiteboard, receipt, chart), a stand-up voice memo (M4A) and a 79 s onboarding video (2 segments; the guest Wi-Fi name is only on screen). `make-fixtures.ts` builds them (Windows text-to-speech for the speech; the files are committed). `cases.ts` has 24 questions: text 5, PDF 3, PDF chart 1, image 3, an attached photo of the receipt (`search_by_image`) 1, audio 3, video speech 3, video on-screen 1, two sources 1, not in the documents 3.
     - **Runner** (`pnpm --filter @mrag/api eval`): uploads the fixtures for a dedicated eval user (`eval-bot@kestrel-labs.example`, password derived from a server secret) through the API (production by default, so the deployed worker ingests the media; `--api local` for local servers), and keeps them for later runs. Then (1) retrieval: each question searched as-is in both modes, recall@1/3/k and MRR of the right source; (2) answers: every question through the real agent in-process (`runChat`), once per variant (env overrides). A case passes when the answer has every required fact and cites the right source, or, for questions the documents don't answer, says it couldn't find it. Reports go to `tests/evals/results/<time>.md` (the JSON details are git-ignored). Conversations are deleted after each case.
     - **Hybrid search:** `textSearch()` runs Atlas Search (`chunk_text`) with a `userId` filter (plus modality and document filters) and skips chunks not embedded yet; `hybridSearch()` runs it alongside `$vectorSearch` (each fetching twice the limit) and fuses the lists by reciprocal rank (k = 60). Text searches use it by default (`RETRIEVAL_MODE`); image searches stay vector-only.
     - **Tuning:** `ragSettings()` reads `RETRIEVAL_MODE`, `RETRIEVAL_TOP_K`, `AGENT_EFFORT` and `HELPER_EFFORT` on each call, so the eval compares variants in one process. Medium effort for the agent or the helpers didn't improve answers on this set and made them slower, so both stay `low`.
     - **Fixes the evals found:** the grader and the answer check saw only the first 2,500 characters of a passage while text chunks run to 3,600, so a fact late in a chunk was graded irrelevant (now 6,000, and a test keeps it above the chunk size). The answer check saw sources under their bare filename, so it rejected correct timing claims; it now gets the same titles as the agent (page or time span), the agent is told not to guess a time inside a segment, and a partial answer that names what's missing counts as answering. A question's embedding now retries twice (a per-minute Gemini 429 outlasted one retry). A failed answer check is logged with its reason.
     - **LangSmith** (`services/tracing.ts`): on when `LANGSMITH_TRACING=true` and `LANGSMITH_API_KEY` are set. One shared client: the LangGraph run (`runName: "chat"`, metadata `user_id` and `thread_id`, never the email), the Anthropic client (`wrapAnthropic`, so each Claude call nests under its node) and the retrievers (`traced()`, showing each hit's source). The run id is the answer's message id, so `POST /feedback` also sends the rating to LangSmith (`user_rating`, 1 or 0). The chat and feedback routes flush traces inside `waitUntil`. Traces contain questions, document text and pictures.
     - **Results** (reports in `tests/evals/results/`): retrieval, vector vs hybrid: recall@1 43% → 52%, recall@3 62% → 100%, MRR 0.59 → 0.75 (recall@8 is 100% for both: the set is only 11 chunks). Answers before the fixes: 22/24 in both modes. After them: vector 24/24, hybrid 24/24 (all 21 answerable questions with every fact and the right citation, all 3 unanswerable refused), agent at medium effort 24/24 but about 1 s slower on average; answer retries fell from about 0.2 to under 0.1 per question. Median answer time about 7.5 s.
     - **Checked:** API 125, client 38, worker 6, core 5 tests; tracing run with an invalid LangSmith key (answers unaffected, the rejected uploads only logged). Real traces checked locally (2026-12-22): 3 questions (document, video, receipt photo) each arrived as one "chat" trace with its graph nodes, Claude calls (4–5, token counts) and retriever hits, and a `user_rating` feedback attached. The account is on LangSmith's AWS site, so `LANGSMITH_ENDPOINT=https://aws.api.smith.langchain.com` is needed (the default US address answers 403). Production tracing is on (2026-12-22): `LANGSMITH_TRACING`, `LANGSMITH_API_KEY` (sensitive) and `LANGSMITH_ENDPOINT` set on the Vercel API project, production only; a live chat arrived as a "chat" trace and its thumbs-up as `user_rating=1`. Turn it off by setting `LANGSMITH_TRACING=false` and redeploying. The positional `createFeedback(runId, key, …)` form still works but is deprecated in langsmith 0.16 in favour of passing `sessionId`.
     - **Known limits:** the set is small (24 questions, 11 chunks), so it catches regressions and big differences, not small ones; runs vary a little because the models do (run a case a few times before trusting a single failure). The eval user and its documents live in the production database. Hybrid search needs the `chunk_text` Atlas Search index (`create-indexes`).
11. **Phase 10, hardening:** `helmet`, rate limits, cost limits, testing refresh-token reuse detection, error handling, production deploy.
   - *As built:*
     - **Security headers:** the API uses `helmet` with `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` (it only returns JSON and files) and `Cross-Origin-Resource-Policy: same-origin`. The web app's pages get headers from `client/vercel.json` (not the `/api` rewrite): a CSP allowing only its own scripts and styles, `data:`/`blob:` images, `blob:` media and `https://vercel.com` (browser uploads to Vercel Blob), plus `nosniff`, `X-Frame-Options: DENY`, a referrer policy, a permissions policy and `Cross-Origin-Opener-Policy: same-origin`. The client sets Zod's `jitless` (`src/zodConfig.ts`): its `Function("")` probe was the only CSP violation.
     - **Rate limits** (`http/rateLimit.ts`): `express-rate-limit` with a MongoDB store (`RateLimit` collection, one fixed window per key, TTL-deleted), so all Vercel instances share the counters; a store error lets the request through. 429s use the API's error shape plus `Retry-After` and `RateLimit` headers. Per IP: all of `/api/v1` 600/min, login 20/15 min, register 5/hour, refresh and logout 60/15 min. Failed logins per account (email) 10/15 min. Per user: chat 10/min, uploads 100 requests/10 min (two per file). Client IPs come from Vercel's `X-Forwarded-For` (`trust proxy` 1). `RATE_LIMITS=off` turns them off (the test suite does, except in their own tests).
     - **Cost limits** (`services/usage.ts`, `Usage` collection, one row per user and UTC day plus an app-wide `_all` row, kept 35 days): both chat routes run the agent through `meteredChat()`, which refuses with 429 when the user is over today's questions or Claude tokens, or the app is over its daily token budget. Every Claude response in a metered run reports its usage (`recordClaudeUsage()` in `llm.ts`, through `AsyncLocalStorage`); the total, and the question if Claude ran, are added when the run ends, also when it fails or the client has left (on Vercel the run finishes anyway, so abandoned runs are counted too). Uploads are checked at `POST /uploads/token` and `POST /documents` and counted at registration. Ingestion's own Claude calls (captions) are bounded by the upload limits, not metered. The eval runner calls `runChat()` directly and isn't metered.
     - **Refresh-token reuse:** new server tests: a thief who refreshes first is cut off when the real user's next refresh revokes the family; reuse revokes only that family (other sign-ins keep working); an expired token is refused and its cookie cleared. Testing on production found a real problem: two tabs reloading at the same moment sent the same refresh token, so one was treated as reuse and the session ended in both. Fixed in the client with a Web Locks lock around `refreshSession()` (`REFRESH_LOCK`), with a test; the server stays strict.
     - **Error handling:** malformed JSON is a 400 and an oversized body a 413 (both were 500s), in the error shape. Unexpected errors are logged with a reference (Vercel's request id) and the method and path (signed `/play` tokens redacted), and the user gets only `Something went wrong ... reference <id>` (`requestId` in the error body). A failed queueing of a document deletion (Inngest unreachable) used to leave the document stuck as `deleting`; it now restores its status and asks the user to try again.
     - **Checked:** API 143, client 39, worker 6, core 5 tests; typecheck, lint, build. Browser check in Edge against the built web app served with `vercel.json`'s headers and the new API (10/10): CSP header present and no violations; a streamed answer, counted in `Usage` (+11.6k tokens); video plays; image preview; a PDF opens in a new tab; a file uploads to Blob; two tabs reloading together three times stay signed in.
     - **Known limits:** limits overshoot slightly under concurrency (checked before a run, counted after; the per-minute chat limit bounds it). Access tokens stay valid until they expire (15 min) after logout or a revoked family. Losing a refresh response (network drop) still ends the session at the next refresh, by design of reuse detection.

**MVP line:** after Phase 7 (text + PDF + images).

## 14. Models

- **Building in Claude Code:** Opus 5.5 with plan mode for each phase and for hard debugging (the Axios refresh queue, SSE streaming, multimodal context building). Sonnet 5.5 for routine routes, components and tests if you want it faster or cheaper.
- **Inside the app:**
  - **Claude Sonnet 5.5:** agent and multimodal answers.
  - **Claude Haiku 5.5:** grading and captions.
  - **A Gemini Flash-class model:** audio and video transcription.
  - **`gemini-embedding-2` (1536 dims):** all embeddings.
