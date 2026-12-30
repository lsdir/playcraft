# Multi-stage production build for @pc/runtime
FROM node:24-alpine AS builder

WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY packages/shared/src ./packages/shared/src
COPY apps/runtime/package.json apps/runtime/tsconfig.json ./apps/runtime/
COPY apps/runtime/src ./apps/runtime/src

RUN pnpm install --frozen-lockfile --filter @pc/runtime... --filter @pc/shared \
  && pnpm --filter @pc/shared build

FROM node:24-alpine AS runner

WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json ./packages/shared/
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY apps/runtime/package.json apps/runtime/tsconfig.json ./apps/runtime/
COPY apps/runtime/src ./apps/runtime/src

RUN pnpm install --frozen-lockfile --prod --filter @pc/runtime...

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV RUNTIME_HEALTH_PORT=4100

USER node
EXPOSE 4100

HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.RUNTIME_HEALTH_PORT || 4100) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/runtime/src/server.ts"]
