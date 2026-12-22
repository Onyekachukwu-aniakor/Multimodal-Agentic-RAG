# Media worker: Node 22 + ffmpeg, serving the `segment-media` Inngest function on $PORT (default 3001).
# Build from the repository root (the pnpm workspace):
#   docker build -f server/apps/media-worker/Dockerfile -t mrag-media-worker .
FROM node:22-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/tsconfig.base.json server/tsconfig.base.json
COPY server/packages/shared server/packages/shared
COPY server/apps/media-worker server/apps/media-worker
# Only the worker and what it depends on. ffmpeg-static/ffprobe-static are dev-only (Debian's ffmpeg is used here).
RUN pnpm install --frozen-lockfile --filter "@mrag/media-worker..."
RUN pnpm --filter "@mrag/media-worker..." build
# Keep production dependencies only.
RUN rm -rf node_modules server/packages/shared/node_modules server/apps/media-worker/node_modules \
 && pnpm install --frozen-lockfile --prod --filter "@mrag/media-worker..."

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production FFMPEG_PATH=/usr/bin/ffmpeg FFPROBE_PATH=/usr/bin/ffprobe PORT=3001
WORKDIR /repo
COPY --from=build /repo ./
WORKDIR /repo/server/apps/media-worker
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=10s CMD node -e "fetch('http://localhost:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/server.js"]
