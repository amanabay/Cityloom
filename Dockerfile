# syntax=docker/dockerfile:1.6
# Multi-stage Dockerfile for Cityloom on Alibaba Cloud (ECS + Docker, or ACR + SAE).
#
# Build:   docker build -t cityloom:latest .
# Run:     docker run -p 3000:3000 --env-file .env.local cityloom:latest
#
# Requires: QWEN_API_KEY in the runtime environment.

# ---- Stage 1: dependencies ----
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --prefer-offline --no-audit --no-fund

# ---- Stage 2: build ----
FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Build the Next.js app in standalone mode (see next.config.ts: output: "standalone").
# MCP server processes are built with the app.
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# ---- Stage 3: runtime ----
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# Non-root user
RUN addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 nextjs

# Standalone build + static assets
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

# MCP servers run as separate containers in production (see docker-compose.yml
# for the multi-container setup). The Next.js app connects to them via
# MCP_ZONING_HOST / MCP_PARCEL_HOST environment variables pointing to the
# respective service names. This image only runs the Next.js app itself.

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
