# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS base
WORKDIR /app
RUN npm install -g pnpm@10.20.0

# 1. Install all dependencies and generate Prisma client (postinstall)
FROM base AS deps
COPY package.json pnpm-lock.yaml prisma.config.ts ./
COPY prisma ./prisma
RUN pnpm install --frozen-lockfile

# 2. Build NestJS application (also usable as `target: builder` for prisma migrate deploy)
FROM deps AS builder
COPY nest-cli.json tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN pnpm build

# 3. Prune devDependencies while keeping generated Prisma client & native argon2
FROM deps AS prod-deps
RUN pnpm prune --prod --ignore-scripts

# 4. Minimal non-root production runtime
FROM node:22-bookworm-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    PORT=4000

# Local storage root MUST sit outside /app (LocalStorageDriver security rule)
RUN mkdir -p /var/lib/edms/uploads && chown -R node:node /var/lib/edms /app

COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/package.json ./package.json

USER node
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/main.js"]
