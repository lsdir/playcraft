**English** | [简体中文](local-development.zh-CN.md)

# Local Development

## Prerequisites

- **Node.js** `>= 24.5.0` (LTS; required by `--use-env-proxy` in `@pc/api`)
- **pnpm** (`10.x`)
- **Docker** and **Docker Compose**

## 1. Install dependencies & build shared types

```bash
pnpm install
pnpm --filter @pc/shared build
```

`@pc/shared` must be compiled into `dist/` before running `apps/api` directly on Node.js 24, and rebuilt whenever `packages/shared/src/` changes.

## 2. Start local infrastructure

```bash
docker compose up -d
```

This starts:

- **PostgreSQL 17** on `localhost:5432`
- **Redis 7** on `localhost:6379`
- **RustFS** on `localhost:9000` (S3 API) and `localhost:9001` (Web console)

When `NODE_ENV` is not `production`, `apps/api` uses local development defaults matching `docker-compose.yml` and `.env.example`. Copy `.env.example` to `.env` if you want to override any setting.

## 3. Run database migrations

```bash
pnpm --filter @pc/api db:migrate
```

## 4. Start development servers

```bash
# Terminal 1: Fastify control plane (http://localhost:3000)
pnpm dev:api

# Terminal 2: Isolated execution runtime sandbox (http://localhost:4100)
pnpm dev:runtime

# Terminal 3: Vite web console (http://localhost:5173, proxies /api -> :3000)
pnpm dev:web

# Terminal 3: Isolated execution runtime (apps/runtime)
pnpm --filter @pc/runtime dev
```

On first startup, `apps/api` seeds the built-in `admin` account with initial password `admin123` (`resetPassword: true`), which requires setting a new password on first login.

## 5. Verification

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```
