FROM node:24-alpine

WORKDIR /app

# Copy only the workspace package metadata and shared types + runtime sources
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY packages/shared/src ./packages/shared/src
COPY apps/runtime/package.json apps/runtime/tsconfig.json ./apps/runtime/
COPY apps/runtime/src ./apps/runtime/src

RUN corepack enable && pnpm install --frozen-lockfile --prod --filter @pc/runtime... \
  && pnpm --filter @pc/shared build

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4100

USER node
EXPOSE 4100

CMD ["node", "apps/runtime/src/server.ts"]
