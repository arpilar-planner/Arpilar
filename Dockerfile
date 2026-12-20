# syntax=docker/dockerfile:1

# =============================================================================
# Arpilar Planner — Producción (Google Cloud Run)
# - Build del frontend con Bun (reproduce bun.lock exacto) + verificación TypeScript
# - Ejecución con Node.js 22 (mismo comando "node server.ts" de package.json)
# - Sin credenciales, sin .env, sin SQLite ni datos locales en la imagen
# =============================================================================

FROM oven/bun:1 AS builder
WORKDIR /app

COPY package.json bun.lock bunfig.toml ./
RUN bun install --frozen-lockfile

COPY index.html tsconfig.json vite.config.ts firebase-applet-config.json ./
COPY public ./public
COPY src ./src

# Elimina cualquier adjunto interno de AI Studio si existiera en el contexto
RUN rm -rf /app/public/assets/aistudio

# Variable pública opcional de dominio para enlaces de invitación (no secreta)
ARG VITE_PUBLIC_APP_URL=""
ENV VITE_PUBLIC_APP_URL=${VITE_PUBLIC_APP_URL}

RUN bun run build

FROM oven/bun:1 AS prod-deps
WORKDIR /app

COPY package.json bun.lock bunfig.toml ./
RUN bun install --frozen-lockfile --production

FROM node:22-slim AS runtime
WORKDIR /app

# Certificados raíz para conexiones TLS salientes (Google Cloud Storage, etc.)
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV APP_ENV=production
ENV PORT=3000

COPY --chown=node:node package.json ./package.json
COPY --chown=node:node --from=prod-deps /app/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/dist ./dist
COPY --chown=node:node server.ts ./server.ts
COPY --chown=node:node server ./server
# Dependencia compartida importada por server/db.ts
COPY --chown=node:node src/lib/phases.ts ./src/lib/phases.ts

USER node
EXPOSE 3000

CMD ["node", "server.ts"]
