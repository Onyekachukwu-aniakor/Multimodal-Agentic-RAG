# CLAUDE.md

## Multimodal Agentic RAG 


This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Status

Phase 0 complete (2026-12-20): API live at https://multimodal-rag-api.vercel.app, registered with Inngest Cloud.
Phase 1 complete (2026-12-20): auth backend + frontend (web at https://multimodal-rag-web-seven.vercel.app).
Phase 2 complete (2026-12-20): text/Markdown/DOCX/PDF upload → private Blob → Inngest ingestion → embedded chunks; Atlas indexes created; `$vectorSearch` tenant isolation checked. A minimal upload list sits on the home page (full library UI is Phase 6).
Phase 3 complete (2026-12-20): `POST /chat` retrieves the user's top chunks and answers with Claude Sonnet 5.5 using `search_result` citations, returned as `[n]` markers plus the cited `sources[]`. Stateless (no thread history until Phase 5). A minimal question box sits on the home page.
Phase 4 complete (2026-12-21): `POST /chat` runs a LangGraph agent. Sonnet 5.5 calls `search_knowledge`; Haiku 5.5 grades hits, rewrites queries that find nothing, and checks the final answer, with one regeneration on failure. Same request/response contract.
Phase 5 complete (2026-12-21): conversations (`Thread` + LangGraph MongoDB checkpointer), `POST /chat/stream` (SSE), `/threads` endpoints, the fetch SSE reader (`client/src/lib/http/stream.ts`), and a streaming follow-up conversation in the home-page panel.
Phase 7 complete (2026-12-21): images. PNG/JPEG/WebP upload (normalised, captioned by Haiku, embedded), PDF pages rendered to images and thumbnails, `search_by_image`, pictures of image and page results in Claude's context, images attached to questions, thumbnails and a lightbox in source cards. This is the MVP line.
Phase 6 complete (2026-12-21): the frontend. Chat page with a conversation sidebar, clickable citations and source cards (PDF sources open at their page), document scope picker and Stop; Library with multi-file upload progress, processing progress, filters and delete; a document page.

Phase 8 built (2026-12-22): audio and video. MP3/WAV/M4A/MP4/MOV upload; the media worker (`server/apps/media-worker`, Docker + ffmpeg, a second Inngest app) cuts 60 s segments, keyframe strips and a playback copy; the API transcribes them with Gemini Flash and embeds each clip; timestamped citations; 5-minute signed player URLs with Range support; players in source cards and on the document page. Deployed 2026-12-22: worker on Railway, API and web on Vercel from `main` (production smoke test passed).
Phase 9 built (2026-12-22): evals for every kind of content (`server/apps/api/tests/evals`), hybrid search (vector + Atlas Search full-text, fused by rank; the default), tuning settings (`RETRIEVAL_MODE`, `RETRIEVAL_TOP_K`, `AGENT_EFFORT`, `HELPER_EFFORT`), optional LangSmith tracing with user ratings attached, and the grading and answer-check fixes the evals found. Deployed 2026-12-22; LangSmith tracing on in production (`LANGSMITH_ENDPOINT` = AWS site).
Phase 10 built (2026-12-22): hardening. `helmet` and web-app security headers (CSP in `client/vercel.json`), rate limits with a MongoDB store, daily cost limits (`Usage`), refresh-token reuse tests plus a cross-tab refresh lock, and error-handling fixes.

The pnpm workspace root is the repo root; packages live in [server/](server/) (`apps/api`, `apps/media-worker`, `packages/shared`, `packages/core`) and [client/](client/) (`@mrag/web`). [PLAN.md](PLAN.md) is the source of truth for every decision (stack, data model, API, auth, jobs). Read the relevant PLAN.md section before starting a phase. When a decision changes, update PLAN.md first and keep this file in step with it.

## What this is

A multimodal agentic RAG app:
- Users upload text, PDF, image, audio and video.
- Everything is embedded with `gemini-embedding-2` (1536 dims) into one vector space in MongoDB Atlas.
- A LangGraph.js agent (Claude Sonnet 5.5, with Haiku 5.5 for grading and captions) retrieves, grades, rewrites queries and answers with citations (page, image, mm:ss timestamp).

## Commands

Run from the repo root (pnpm 10, Node 22). API secrets live in `server/.env` (git-ignored; template in `server/.env.example`).
- `pnpm dev`: API on http://localhost:3000 and web on http://localhost:5173 (Vite proxies `/api` to the API). `pnpm dev:api` / `pnpm dev:web` for one of them.
- `pnpm dev:worker`: media worker on http://localhost:3001 (`MEDIA_WORKER_PORT`; it ignores the `.env`'s `PORT`, which is the API's). Uses the `ffmpeg-static`/`ffprobe-static` dev binaries locally.
- `pnpm dev:inngest`: local Inngest Dev Server (UI on http://localhost:8288), pointed at both apps' `/api/inngest` (API :3000, worker :3001)
- `pnpm --filter @mrag/api inngest:send-test`: send a `system/ping` event
- `pnpm build` / `pnpm typecheck` / `pnpm lint` / `pnpm test`
- Single test: `pnpm --filter @mrag/api exec vitest run tests/auth.test.ts -t "rotates"` or `pnpm --filter @mrag/web exec vitest run src/lib/http/axios.test.ts`
- API auth tests use `mongodb-memory-server` (MongoDB 7.0.24 by default, override with `MONGOMS_VERSION`).
- Smoke tests (real calls): `pnpm smoke:db`, `pnpm smoke:claude`, `pnpm smoke:gemini`
- `pnpm --filter @mrag/api delete-user <email>`: delete a user with their refresh tokens, conversations (threads, checkpoints and their images) and feedback for cleanup after manual tests. Delete their documents through the API first.
- `pnpm --filter @mrag/api create-indexes`: creates/updates regular indexes plus the Atlas Vector Search (`chunk_vector`) and Atlas Search (`chunk_text`) indexes (Mongoose doesn't manage those). Safe to rerun; rerun after changing index definitions.
- `pnpm --filter @mrag/api eval`: the Phase 9 evals (real Claude, Gemini and Atlas; costs a little). Options: `--variants vector,hybrid,hybrid-agent-medium,hybrid-helpers-medium`, `--only <case ids>`, `--retrieval-only`, `--skip-retrieval`, `--api local|prod|<url>` (where the eval user's fixtures are ingested; default prod, same database), `--concurrency 3`. Reports in `server/apps/api/tests/evals/results/`. `eval:fixtures` rebuilds the fixture files (Windows only for the speech; `--force`).
- `pnpm --filter @mrag/api check:vector-search`: live check that `$vectorSearch` never returns another user's chunks (creates and removes two throwaway users)
- Local ingestion needs both `pnpm dev:api` and `pnpm dev:inngest` running; audio/video also needs `pnpm dev:worker`.
- Media worker image (build from the repo root): `docker build -f server/apps/media-worker/Dockerfile -t mrag-media-worker .` It needs `BLOB_READ_WRITE_TOKEN`, `INNGEST_SIGNING_KEY`, `INNGEST_EVENT_KEY` (no database), and its public URL `https://<host>/api/inngest` synced as an app in Inngest Cloud (same environment as the API).

Vercel (account `onyekachukwu-aniakor`, team `onyekachukwu-aniakors-projects`):
- `multimodal-rag-api`: root directory `server/apps/api`, env vars set for production + preview. The repo root is linked to it (`.vercel/`), so `vercel deploy` from the repo root deploys the API.
- `multimodal-rag-web`: root directory `client` (Vite). `client/vercel.json` rewrites `/api/*` to the API project (same origin for the browser, so no CORS) and everything else to `index.html`.
- `APP_ORIGINS` (API env var) lists the web origins allowed to call `/auth/refresh` and `/auth/logout`; locally it defaults to `http://localhost:5173`. Add new web domains there.
- `.vercelignore` keeps `.env` files out of CLI uploads.
- Vercel Blob: private store `multimodal-rag-files` connected to `multimodal-rag-api` (manages `BLOB_READ_WRITE_TOKEN`; copy it into `server/.env` for local work). Never return blob URLs to the browser; stream through `/documents/:id/file` (and later `/media/:chunkId`).
- Both projects deploy from GitHub `main`. Vercel's Express detection checks `src/app.*` before `src/index.*` and requires the entry to import `express` itself: keep `src/index.ts` as the only file named like an entry that default-exports the app (don't add `src/app.ts`).
- Inngest comes from the Vercel Marketplace integration (resource `account-copper-cloud`, connected to `multimodal-rag-api`); it manages `INNGEST_EVENT_KEY`/`INNGEST_SIGNING_KEY` in Vercel. Don't add those by hand there. After a deploy that adds or changes Inngest functions, Inngest Cloud resyncs through the integration, or by hand with `curl -X PUT https://multimodal-rag-api.vercel.app/api/inngest`.

Railway (media worker):
- Project `multimodal-rag-media-worker`, service `media-worker`, environment `production`, URL https://media-worker-production-a81f4198.up.railway.app (`/health`, `/api/inngest`). The repo root is linked to it (Railway CLI); deploy with `railway up --ci --service media-worker` from the repo root.
- Service variables: `RAILWAY_DOCKERFILE_PATH=server/apps/media-worker/Dockerfile`, `PORT=3001`, `INNGEST_SERVE_ORIGIN` (its public URL), and `BLOB_READ_WRITE_TOKEN`/`INNGEST_SIGNING_KEY`/`INNGEST_EVENT_KEY` copied from the Vercel API project's production env (update them here too if they rotate there).
- After a deploy that changes its functions, resync with `curl -X PUT https://media-worker-production-a81f4198.up.railway.app/api/inngest` (on this Windows machine curl needs `--ssl-no-revoke`).

Workspace notes:
- Packages export `src/*.ts` under the `development` condition (used by `tsx --conditions=development` and `customConditions` in tsconfig) and `dist/` otherwise. Vitest aliases `@mrag/*` to `src`; the web app's Vite config aliases `@mrag/shared` to its source. Vercel installs from the repo root and builds the packages first (`server/apps/api/vercel.json`, `client/vercel.json`).
- TypeScript is pinned to 6.0.x because typescript-eslint does not support TS 7 yet.
- Server code is ESM with `NodeNext`: relative imports need `.js` extensions. The client uses `Bundler` resolution (no extensions).
- Ingestion: chunks are inserted without embeddings, then `embed-batch-N` steps fill them in (`embedding` missing = not yet embedded; the vector index skips those). All vector queries go through `vectorSearch()` in `server/apps/api/src/services/retrieval.ts`, which always adds the `userId` filter.
- Chat agent: `server/apps/api/src/graph/` (`state.ts` limits and state, `nodes.ts`, `builder.ts` edges + `runAgent()`, `llm.ts` every Claude call, `prompts.ts`). Claude is called through `@anthropic-ai/sdk` directly, not `@langchain/anthropic` (see PLAN.md §4).
  - Agent history is append-only: thinking blocks are bound to it. The only edit is dropping a trailing answer that failed the check, before appending a `role: "system"` retry note (system messages must follow a user message). Keep `AGENT_SYSTEM` and the tools constant; Sonnet 5.5 rejects forced `tool_choice`.
  - Citations: every `search_result` block sent to the agent is pushed to `state.results` in send order; `assembleAnswer()` maps `search_result_index` into it and emits `[n]` markers where `[n]` is `sources[n-1]`.
  - Scope: the request's `documentIds` limit every search; `effectiveScope()` intersects the tool's documentIds with it, and `retrieveContext(..., { documentIds: [] })` returns nothing (never an unfiltered search).
  - Limits: 4 searches and 2 rewrites per question, 1 answer retry, 8 agent turns. Haiku grading and the answer check fail open; the check guards grading.
  - Threads (`services/chatRunner.ts`):
    - `runChat()` checks ownership (404), takes the per-thread lock (`runningUntil`, 409) and the size limit (`MAX_THREAD_TURNS`, 409).
    - It runs the graph from `Thread.checkpointId`, records the new checkpoint on success, and prunes all the thread's other checkpoints.
    - LangGraph saves a checkpoint even for failed or aborted runs, sometimes late. Never load "the latest checkpoint": always pass the recorded `checkpoint_id` (runs and `getTranscript`).
  - Graph state across runs: `messages`, `results` and `transcript` persist. `prepareNode` resets the per-run fields and repairs the history; `finishNode` appends to the transcript. Steps are replace-reduced (`[...s.steps, x]`), not appended.
  - Streaming (`POST /chat/stream`, `http/sse.ts`):
    - Nodes emit `step`/`token` events via `config.writer` (`streamMode: ["custom", "values"]`). The route adds `sources` and `done`; `done.answer` is the final text with citation markers.
    - The stream opens only after the thread is acquired, so 404/409 stay JSON. A client disconnect aborts the run.
    - On Vercel a disconnect does not reach Express (tested 2026-12-21, even with `supportsCancellation` in `server/apps/api/vercel.json`): the run finishes and the turn is saved. Both chat routes pass their run to `waitUntil` so cleanup would still finish if Vercel cancels. See PLAN.md Phase 5.
  - The answer check sees the last three transcript turns, so answers about the conversation itself pass.
  - Client: `streamChat()` shares `refreshSession()`/`endSession()` with Axios; `useChatStream` clears the draft on `search`/`retry` steps.
- Images (Phase 7):
  - Ingestion: `src/ingest/image.ts` (`prepareImage` with sharp, `renderPdfPages` with unpdf + `@napi-rs/canvas`). `Chunk.imageUrl` is the JPEG Claude sees; `thumbnailUrl` a WebP preview. PDF rendering is best effort (a failed page stays text-only).
  - Agent history holds image *references* (`imageRef(pathname)`, data `blob:<pathname>`); `hydrateImages()` fills in the bytes for each call and never changes the stored history. Referenced images live under `threadPrefix(userId, threadId)` (attachments and copies of result pictures), deleted with the thread.
  - A tool result containing `search_result` blocks may hold nothing else: result pictures go after the tool results in the same user turn (`state.pictures`), each labelled with its source.
  - `callAgent` sends `thinking.block_binding.prefix_mismatch_behavior: "drop_block"` (beta `thinking-binding-controls-2026-08-01`): changing `AGENT_SYSTEM` or the tools drops old conversations' outdated thinking blocks instead of failing. Still keep histories append-only.
  - Every per-run graph input (`newImages`, `scope`, ...) must be passed on every run, also when empty, or the checkpoint's old value carries over.
  - Media routes: `GET /media/:chunkId[/thumbnail]`, `GET /threads/:id/images/:imageId`, all through `http/sendBlob.ts` after an ownership check. Sources expose those API paths, never blob pathnames. Client: `useAuthedImage()` / `AuthedImage` (Axios blob → object URL, revoked when the query cache drops it).
  - Client tests: `src/test/setup.ts` replaces `URL.createObjectURL` (Vitest's can't read jsdom Blobs); `lib/images.ts` (canvas resizing) is mocked in tests.
- Audio and video (Phase 8):
  - Contract in `packages/shared/src/media.ts`: `segmentBounds()` (60 s segments, a tail under 15 s merges, so ≤ 75 s: `gemini-embedding-2` takes ~80 s of video with audio and one clip per request), the worker's request/result schemas, `mediaPrefix()`, `formatTimestamp()`, `MediaUrlResponseSchema`.
  - Ingest (`jobs/ingest.ts`): `parse-and-chunk` checks the user's allowance (`MAX_MEDIA_MINUTES` total), then `step.invoke` calls the worker's `segment-media` via `referenceFunction({ appId: "mrag-media-worker", functionId: "segment-media" })`. Then `store-segments` → `transcribe-batch-N` (Flash, JSON `{ transcript, visual }`; `segmentText()` builds the text version, never empty) → embed (one clip per request) → finalize. If the document was deleted while the worker ran, `store-segments` deletes the worker's files.
  - Worker (`apps/media-worker`): Express + `inngest/express`, Blob only. `process.ts` (clips, keyframe strip, thumbnail, playback copy), `ffmpeg.ts` (binaries from `FFMPEG_PATH`/`FFPROBE_PATH`, else the static dev packages, else PATH). Steps of 10 segments; the original is downloaded once per container (`MEDIA_WORK_DIR`).
  - Chunks: `modality` audio/video, `startSec`/`endSec`, `mediaUrl` = clip, `imageUrl` = keyframe strip (video; the agent's result picture), `thumbnailUrl`. `Document.durationSec`, `playbackPathname`/`playbackMimeType`.
  - Gemini calls retry 429/503 briefly (`withGeminiRetry` in core); transcription falls back to `GEMINI_FLASH_FALLBACK_MODEL` (default `gemini-3.1-flash-lite`: a different tier, since on the free tier `gemini-3.7-flash` shared 3.8's quota) when the main Flash model is overloaded, times out or has used up its daily quota (`isQuotaExhausted`: not retried; if both are out the document fails with a plain "quota for today has run out"). `failureMessage()` shows overloads in plain words.
  - Playback: `POST /media/:chunkId/url` and `POST /documents/:id/url` → `/api/v1/play/<token>` (`services/mediaTokens.ts`: HS256 JWT with `MEDIA_URL_SECRET`, audience `mrag-media`, 5 minutes, user + document only). `routes/v1/play.ts` has no `requireAuth` (media elements can't send headers): it checks the token and ownership, then `sendBlobRange()` passes one HTTP Range to Blob (206).
  - Agent: `sourceTitle()` adds `audio|video mm:ss–mm:ss`; `AGENT_SYSTEM` covers recordings; video results' keyframe strips go in as pictures ("Three keyframes ... of"); `search_by_image` also takes a video result's chunk id.
  - Client: `components/media/MediaPlayer.tsx` (fetches the signed URL, seeks to `startSec` on `loadedmetadata`, on `error` fetches a new URL and resumes, at most 3 times). Source cards show the time span and "Play from mm:ss"; the document page plays the whole recording. Tests stub `HTMLMediaElement.prototype.play` (`test/setup.ts`).
- Quality (Phase 9):
  - Retrieval: `retrieveContext()` (chatService) runs `hybridSearch()` or `vectorSearch()` per `ragSettings().retrievalMode`; `retrieveByVector()` (image searches) is always vector. `textSearch()`/`buildTextSearchPipeline()` must keep the `userId` `equals` filter, like `$vectorSearch`. Fusion is reciprocal rank (`fuseRankings`, k = 60), so `Source.score` is a fused rank score in hybrid mode, not a cosine.
  - `ragSettings()` (config.ts) is read on every call; the eval runner changes `process.env` between variants. Vitest runs with `RETRIEVAL_MODE=vector` (vitest.config.ts) because the graph tests mock `vectorSearch` only.
  - `PASSAGE_CHARS` (llm.ts) must stay ≥ `CHUNK_CHARS`: the grader and the answer check only see that much of each passage. The answer check titles sources with `sourceTitle()` (page / time span), like the agent sees them.
  - Tracing (`services/tracing.ts`): off unless `LANGSMITH_TRACING=true` and `LANGSMITH_API_KEY`. Use `langsmith()` (shared client), `traceCallbacks()` for graph runs, `traced()` for spans, and `flushTraces()` inside `waitUntil` before a response ends. `runAgent` sets the LangGraph `runId`, which `finishNode` uses as the answer's `messageId`, so feedback can be attached to the trace. The graph input passes `runId` on every run.
  - Evals: fixtures are committed in `tests/evals/fixtures`; each fact lives in one file. When adding a case, give the facts as regexes and the expected source (`file`, `page`, `atSec`). The eval user stays in the database with its documents.
- Hardening (Phase 10):
  - Rate limits: `limits.*` in `src/http/rateLimit.ts` (MongoDB store `RateLimit`, shared by all instances). Per-user limiters must sit after `requireAuth` (inside the routers). Tests run with `RATE_LIMITS=off` (vitest.config.ts); `tests/hardening.test.ts` turns them on.
  - Cost limits: `src/services/usage.ts`. Chat routes wrap `runChat()` in `meteredChat()`; every Claude call in `llm.ts` must call `recordClaudeUsage(res.usage)` or its tokens go uncounted. Limits come from `usageLimits()` (config.ts, read on every call). Uploads: `assertUploadAllowed()` at the token and registration, `recordUpload()` after.
  - Errors: `errorHandler` maps body-parser errors to 400/413 and logs unexpected ones with a reference (`requestId`); never put internals in messages. If queueing an Inngest event fails after changing state, put the state back.
  - Web CSP (`client/vercel.json`): no inline scripts or styles, no eval (Zod runs `jitless`, `src/zodConfig.ts`, imported first in `main.tsx`). A new external host (fonts, analytics, another upload endpoint) must be added there or the browser blocks it.
  - Client refresh: `refreshSession()` runs inside the Web Locks lock `REFRESH_LOCK` so tabs refresh one at a time; keep it there.
- Design (redesign, 2026-12-22): brand name "Agentic RAG". Public home page at `/` (`pages/HomePage.tsx`; signed-in users go to `/chat`), split-screen login/register (`components/AuthLayout.tsx`). Three themes, dark by default (`src/theme/theme.ts`, `<html data-theme>`, saved in localStorage `mrag-theme`; `ThemeSwitcher` in the home, auth and app headers). Themes work by redefining Tailwind palette variables in `index.css` (slate, brand, red/amber/emerald, plus `surface`, `brand-ink`, `danger`, `code`): use `bg-surface` (not `bg-white`) for cards, `text-brand-ink` for brand-coloured text, and never rely on `bg-slate-900` being dark. Fonts are bundled (`@fontsource-variable/inter`, `plus-jakarta-sans`; `vite.config.ts` never inlines fonts, the CSP blocks `data:` fonts). While answering, `StepIndicator` shows file/image/video tiles during retrieval and a live graph of the agent steps (search → grade → rewrite → answer → check).
- Feedback: `POST /feedback` (`routes/v1/feedback.ts`) checks thread ownership with `findOwnedThread()` (`services/threads.ts`) and that the message is an assistant message of the transcript at `Thread.checkpointId`; it upserts one `Feedback` per user and message. `GET /threads/:id` adds the user's ratings (`withFeedback()`); deleting a thread deletes its feedback. UI: `components/chat/FeedbackBar.tsx`.
- Frontend (Phase 6): pages in `client/src/pages` (`ChatPage`, `LibraryPage`, `DocumentDetailPage`) inside `components/AppShell.tsx`. Query keys live with their hooks (`documentKeys`, `threadKeys`). A new conversation's first answer seeds the thread and list caches before navigating to `/chat/:threadId`. PDF files open through `useOpenDocument()` (Axios blob, then `blob:…#page=n` in a tab opened at click time). No shadcn/ui: small components in `components/ui`. Answers (and the streaming draft) render as Markdown through `components/chat/Markdown.tsx` (`react-markdown` + `remark-gfm`, no raw HTML); its remark plugin turns `[n]` in text nodes into citation buttons.
- Client tests: `src/test/render.tsx` renders the whole app at a URL, signed in, with a `location` probe. In Vitest, `beforeEach(() => mock.mockReset())` returns the mock and Vitest calls it as a cleanup hook: use a block body.
  - Tests mock `src/graph/llm.js` (graph.test.ts, with the real MongoDBSaver on mongodb-memory-server) or the graph builder (chat.test.ts). The client's `sendChat` (non-streaming) uses a 120 s Axios timeout.
- Auth: access JWT (HS256, `jose`) in memory via `tokenStore`; refresh token is opaque, stored as an HMAC hash, cookie `mrag_rt` on path `/api/v1/auth`. Logout revokes the whole token family.

## Project structure (pnpm monorepo)

```
apps/
├── api/            # Express API, deployed as a Vercel function (Vercel project #1)
│   └── src/
│       ├── auth/           # jose JWT, argon2, requireAuth middleware
│       ├── routes/v1/      # auth, uploads, documents, media, chat, threads (+ attached images), feedback
│       ├── graph/          # LangGraph: state, tools, nodes, edges, prompts, builder
│       ├── jobs/           # Inngest functions: ingest, ingestMedia, deleteDocument
│       └── services/       # chatService, documentService, mediaService
├── media-worker/   # Docker container (node:22 + ffmpeg) serving the `segment-media` Inngest function
│                   # (app "mrag-media-worker"); hosted off Vercel (Railway/Fly/Cloud Run)
└── web/            # Vite + React + TS + Tailwind v4 (Vercel project #2)
    └── src/
        ├── lib/http/       # tokenStore, axios instance, errors, stream (fetch SSE)
        ├── lib/api/        # typed Axios calls per resource
        ├── auth/ pages/ components/{chat,sources,library}/ hooks/
packages/
├── shared/         # Zod schemas + TS types: the API contract for both sides
└── core/           # Mongoose models, db connection, Gemini embed/transcribe clients
```

## Architecture rules (these span multiple files; don't break them)

- **Tenant isolation:**
  - Every `Document`, `Chunk` and `Feedback` has a `userId`.
  - Every `$vectorSearch` must filter on `userId`, and `userId` must be a filter field in the vector index.
  - Check thread ownership before resuming a LangGraph thread.
- **Vercel is serverless:**
  - No long-running workers or in-process queues. Background work runs as Inngest step functions served at `/api/inngest`, split into small steps (e.g. embed in batches) to stay within function time limits.
  - Cache the Mongoose connection globally.
  - Rate limiting needs a shared store.
- **Uploads bypass the API body limit.** The browser uploads to Vercel Blob with a token from `POST /uploads/token`, then calls `POST /documents` to register the file and start ingestion.
- **Media is never exposed by raw blob URL.** Serve it through the authenticated `/documents/:id/file` and `/media/:chunkId` endpoints, or 5-minute signed `/play/<token>` URLs for `<audio>`/`<video>` (the token names a document, never a blob pathname). Images go to Claude as base64.
- **Every chunk has a text version** (`Chunk.text`: the text itself, a caption or a transcript), used for grading, full-text search and context. Claude can't take audio or video, so it gets transcripts and keyframes.
- **Embedding dimensions are fixed at 1536.** Changing this means changing the vector index and re-embedding everything.
- **HTTP client split (frontend):**
  - Axios for every REST call.
  - `fetch` only for `POST /chat/stream`, reading the same in-memory token from `tokenStore`.
  - The Axios 401 interceptor must run **one shared refresh** and queue the other failed requests. Parallel refreshes trip refresh-token reuse detection and log the user out.
  - Moving streaming to Axios's `fetch` adapter is allowed only if it passes the same tests.
- **Auth:**
  - Access token (15 min) lives in memory only, never localStorage.
  - Refresh token sits in an httpOnly, SameSite=Strict cookie, stored hashed and rotated on each use; reusing an old one revokes the family.
  - `/api/*` is rewritten to the same origin, so there is no CORS.
- **Contracts live in `packages/shared`.** API responses, SSE events (`step`, `token`, `sources`, `done`, `error`), the `Source` object and the error shape `{ error: { code, message, fieldErrors? } }` are Zod schemas used by both apps.

## Phases (numbered as in PLAN.md)

- **Phase 0, setup:** monorepo, Atlas, both Vercel projects, Inngest (+ Dev Server), test calls to Claude and Gemini.
- **Phase 1, auth:** User/RefreshToken models, auth routes, `requireAuth`; frontend `tokenStore`, Axios interceptors, AuthContext, Login and Register pages.
- **Phase 2, text + PDF ingestion:** Blob upload → Inngest → chunks; create indexes; check `$vectorSearch` with the `userId` filter.
- **Phase 3, basic RAG:** retrieve → generate with citations (`POST /chat` via Axios).
- **Phase 4, agentic behaviour:** tools, grading, query rewriting (with a loop limit), answer check.
- **Phase 5, memory + streaming:** MongoDB checkpointer, SSE endpoint, the fetch stream reader; test on a Vercel preview.
- **Phase 6, frontend:** chat, library, upload progress, text/PDF source cards (Axios + TanStack Query).
- **Phase 7, images:** image ingestion, `search_by_image`, image blocks in Claude's context, image source cards.
- **Phase 8, audio + video:** media worker, transcription, timestamp citations, signed media URLs, players.
- **Phase 9, quality:** evals covering each modality, LangSmith, tuning, optional hybrid search.
- **Phase 10, hardening:** helmet, rate and cost limits, testing refresh-token reuse detection, production deploy.

MVP line: after Phase 7 (text + PDF + images).
