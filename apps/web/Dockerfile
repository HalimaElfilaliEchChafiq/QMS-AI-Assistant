# syntax=docker/dockerfile:1.7
# QualityPilot web app: Next.js standalone server on a distroless Node image
# (no shell, no package manager, no npm), run as the unprivileged `nonroot`
# user. Build from the repository root:
#   docker build -f apps/web/Dockerfile -t qualitypilot-web .
# The `tools` stage keeps the workspace and its dependencies for one-shot jobs
# (the demo seed) and is never served.

ARG NODE_IMAGE=node:24.17.0-bookworm-slim
# Same Node 24 line; digest pinned on 2026-12-24.
ARG RUNTIME_IMAGE=gcr.io/distroless/nodejs24-debian13:nonroot@sha256:5fdb66b60fd1637afb585b529db7d4a3c58df77d6deecae93e6fb918844497fe

FROM ${NODE_IMAGE} AS deps
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.18.2 --activate
WORKDIR /repo
# Packages are fetched from the lockfile alone, so a source change keeps this
# layer; the install below then links them offline.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm fetch --store-dir /pnpm/store
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --offline --store-dir /pnpm/store

FROM deps AS build
# Public values inlined into the browser bundle. The defaults are the local
# Docker stack's gateway and its well-known demo anon key (local only).
ARG NEXT_PUBLIC_SITE_URL=http://localhost:3100
ARG NEXT_PUBLIC_SUPABASE_URL=http://localhost:54341
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0
ENV NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL} \
    NEXT_PUBLIC_SUPABASE_URL=${NEXT_PUBLIC_SUPABASE_URL} \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=${NEXT_PUBLIC_SUPABASE_ANON_KEY} \
    NEXT_PUBLIC_PRODUCT_NAME=QualityPilot \
    NEXT_PUBLIC_AUTH_PASSWORD=true \
    NEXT_PUBLIC_AUTH_MAGIC_LINK=false \
    NEXT_OUTPUT=standalone
# The other public settings come from .env.example (public lines only: no
# server setting is baked into the image).
RUN grep '^NEXT_PUBLIC_' .env.example > apps/web/.env.production \
    && pnpm --filter web build

FROM deps AS tools
# The seed only reads the workspace (root-owned, world-readable), so no chown
# of node_modules is needed; it runs unprivileged.
USER node

FROM ${RUNTIME_IMAGE} AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3100 HOSTNAME=0.0.0.0
WORKDIR /app
# 65532 is the image's `nonroot` user.
COPY --from=build --chown=65532:65532 /repo/apps/web/.next/standalone ./
COPY --from=build --chown=65532:65532 /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=65532:65532 /repo/apps/web/public ./apps/web/public
USER 65532
EXPOSE 3100
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 \
  CMD ["/nodejs/bin/node", "-e", "fetch('http://127.0.0.1:3100/auth/sign-in').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
# The image's entrypoint is the Node binary.
CMD ["apps/web/server.js"]
