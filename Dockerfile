# ── Stage 1: install all deps (needed for build + tsx migrations) ──────────────
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# ── Stage 2: build the Next.js app ─────────────────────────────────────────────
FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# ── Stage 3: migrate target (used by docker-compose db-migrate service) ────────
# Includes full source + all deps so tsx can run migration scripts.
FROM node:22-alpine AS migrate
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
CMD ["npx", "tsx", "scripts/migrate.ts", "up"]

# ── Stage 4: lean production runner (Next.js standalone) ───────────────────────
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# Next.js standalone server listens on 0.0.0.0 when HOSTNAME is set
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

# Standalone output is self-contained — no node_modules needed for the app server
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static

EXPOSE 3000
CMD ["node", "server.js"]
