**English** | [简体中文](architecture.zh-CN.md)

# Architecture

This document records the agreed language, repository layout, technology stack,
and core runtime boundaries for **Playcraft**. It is a design baseline;
implementation details not yet settled are intentionally left out.

## Language and repository layout

The project uses **TypeScript** throughout on **Node.js 24 LTS**, organized as a
**pnpm Workspace** monorepo:

```text
apps/
  api/          Control plane (REST/HTTP API, internal callback, async queue dispatch)
  web/          Web console (static SPA with route-level code splitting)
  runtime/      Isolated playbook/function execution worker (BullMQ pull worker + health probe)
  docs/         VitePress product & user documentation site
packages/
  shared/       Shared TypeScript types, SSRF/sandbox constants, and contracts
  sdk/          TypeScript HTTP client (@pc/sdk) for the /api/v1/* Open API
  cli/          Interactive & agent CLI (@pc/cli, playcraft binary) with OAuth 2.0 PKCE
e2e/            Playwright end-to-end tests, mock upstreams, and E2E helpers
```

Development and verification tooling:

- **Package manager**: `pnpm`
- **Type checking**: `tsc --noEmit`
- **Testing**: `Vitest` (unit and route integration), `Playwright` (`@playwright/test`, Chromium, browser E2E)
- **Linting and formatting**: `Biome`

## Technology stack

### Control plane (`apps/api`)

- **HTTP framework**: **Fastify** (with **`@fastify/cookie`** for HttpOnly
  session cookies and **`@fastify/multipart`** for file uploads)
- **Database**: **PostgreSQL**, accessed with **`pg` (`node-postgres`)** and
  **Drizzle ORM**
- **Shared ephemeral state**: **Redis**, accessed via **`ioredis`** (distributed
  rate limiting, job queue coordination, and multi-instance state)
- **Distributed job scheduling**: **BullMQ** on Redis behind a `JobScheduler`
  interface for decentralized cron, fixed-interval, one-shot delayed, and manual
  jobs, with PostgreSQL (`scheduled_jobs` / `scheduled_job_logs`) as the durable
  source of truth for definitions and execution history
- **Object storage**: S3-compatible storage (**RustFS**, Apache 2.0, for local
  development and self-hosting), accessed behind an `ObjectStorage` interface
  via **`@aws-sdk/client-s3`**
- **Image processing**: **`sharp`** (resizes, auto-orients, strips EXIF
  metadata, and encodes uploaded images such as user avatars before writing to
  object storage)
- **Schema validation**: **Ajv** (JSON Schema validation for function inputs and
  outputs)
- **AI SDK & orchestration**: **Vercel AI SDK (`ai`)** with
  **`@ai-sdk/openai`** / **`@ai-sdk/anthropic`** / **`@ai-sdk/google`** and
  **`zod`** (runs server-side only, dynamically injecting decrypted tenant API
  keys per request for multi-protocol calls, structured outputs, SSE streaming,
  and deterministic verify-repair loops)
- **Static check**: **TypeScript Compiler API** (pre-publish syntax, import,
  and `no-direct-network` checks blocking direct `fetch` / `WebSocket` /
  `XMLHttpRequest` / `EventSource` / `process.getBuiltinModule` calls)
- **Execution runtime (`apps/api` ⇄ Redis/BullMQ ⇄ `apps/runtime`)**:
  `apps/api` dispatches playbook executions asynchronously (`POST /api/playbooks/:id/invoke`
  returns `202 Accepted` with `executionId`, tracking a 7-state lifecycle:
  `created → pending → running → cancelling → succeeded | failed | cancelled`)
  onto Redis/BullMQ queues (`pc-runtime-playbooks` for top-level runs and draft
  verification; `pc-runtime-interactive` for nested child playbook calls and
  connector tests to prevent parent-child capacity deadlocks). `apps/runtime`
  actively pulls tasks with a configurable local concurrency cap (default `20`),
  stops pulling when saturated so it never spawns unbounded child processes,
  broadcasts cancellation over Redis Pub/Sub, publishes node capacity heartbeats
  to Redis, and returns durable `started` / `finished` lifecycle events through
  `pc-runtime-events` for `apps/api` to persist idempotently. Inside each
  isolated Node.js 24 LTS worker (`executor.ts` / `worker.ts`), untrusted code
  still has no access to Redis, PostgreSQL, or object storage: external HTTP
  access goes exclusively through `ctx.connector(alias).call(params)` via stdio
  RPC routed to `connector-executor.ts` (Origin-locked, `redirect: "manual"`,
  SSRF-guarded, context-aware placeholder escaping), and bound child playbooks
  (`ctx.playbook(alias).call(input)`) or tenant chat models
  (`ctx.model("<modelId>@<providerCode>").chat(...)`) call back to the control
  plane (`POST /api/internal/playbooks/invoke` and
  `POST /api/internal/playbooks/llm`) with stateless HMAC tokens whose TTL
  scales with the execution timeout. The control plane exposes `GET /health`
  (liveness) and `GET /ready` (PostgreSQL + Redis readiness) probes.

### Web console (`apps/web`)

- **Framework & build**: **React 19** + **Vite** (built as a static SPA)
- **UI**: **Ant Design (`antd`)** with **`@ant-design/pro-components`** and
  **`@ant-design/icons`**
- **Routing**: **React Router**
- **Data fetching**: **TanStack Query**
- **Code & diff viewer**: **Monaco Editor**

### Execution runtime (`apps/runtime`)

- Runs on **Node.js 24 LTS** using its natively supported erasable TypeScript
  subset, with no compile step per invocation.
- Pulls execution tasks from Redis/BullMQ via `src/queue-worker.ts` with local
  concurrency capacity management (`src/capacity.ts`, pausing pulls when
  saturated), executes untrusted code in isolated child processes via
  `src/executor.ts` and `src/worker.ts` with controlled outbound HTTP handled by
  `src/connector-executor.ts`, and exposes only a lightweight `GET /health`
  probe in `src/server.ts`.
- Third-party packages are not installed at runtime; packages approved by the
  platform are pre-baked into the runtime image.

## Core boundaries

```text
  caller / web console
          │  REST/HTTP API (202 async submit + poll/cancel)
          ▼
  ┌────────────────────────────┐              SQL                ┌────────────┐
  │ Control Plane (Fastify)    │ ◀─────────────────────────────▶ │ PostgreSQL │
  └───────▲───────────┬────────┘                                 └────────────┘
          │           │  Redis / BullMQ (queues, events, cancel, heartbeats)
          │           ▼
          │     ┌────────────┐
          │     │   Redis    │
          │     └─────▲──────┘
          │           │  Active Pull (bounded by maxConcurrency)
          │     ┌─────┴────────────────────────┐
          │     │ Execution Runtime            │
          └─────┤ (queue-worker + worker.ts)   │
  HMAC callback └──────────────────────────────┘
  (/api/internal/playbooks/invoke & /llm)
```

- **Storage**: PostgreSQL is the single source of truth for tenants, users,
  `oauth_tokens` (interactive CLI/SDK user sessions linked to `users` and
  `tenants` with rotating refresh tokens), models, scheduled jobs, playbooks,
  connectors, `app_credentials` (with explicit `app_credential_playbooks` grants
  and `app_credential_logs` call audit), `agent_build_jobs`, versions, grants,
  and execution records (including `credential_id` for external API-key
  isolation). Both `playbooks` and `connectors` point to their live version via
  `active_version_id` on the parent table (immutable version rows carry no
  `is_active` flag). Redis backs distributed rate limiting (login and
  per-credential RPS), single-use OAuth 2.0 PKCE authorization codes
  (`pc:oauth:code:*`, 5-minute TTL, atomic `GETDEL`), BullMQ job scheduling,
  decoupled API-Runtime task/event queues, cancellation pub/sub, and runtime
  node heartbeats.
- **Control plane domains**: `apps/api/src/` is organized by domain:
  `auth`, `oauth`, `app-credential`, `external`, `operation-log`, `model`,
  `scheduler`, `playbook`, `connector`, `agent-build`, `storage`, and `db`, with
  thin Fastify route handlers in `src/routes/`.
- **Exposure**: The control plane exposes REST/HTTP APIs (and SSE streams for
  AI-assisted playbook authoring) to the web console, plus an async-first Open
  API (`/api/v1/whoami`, `/api/v1/playbooks`, `/api/v1/playbooks/:code`,
  `POST /api/v1/playbooks/:code/executions` returning `202 Accepted`,
  `GET /api/v1/executions`, `GET /api/v1/executions/:id`,
  `POST /api/v1/executions/:id/cancel`, plus OAuth-user-only local authoring
  endpoints `GET/PATCH /api/v1/playbooks/:code/draft`,
  `POST /api/v1/playbooks/:code/confirm`, `POST /api/v1/playbooks/:code/test`, and
  `POST /api/v1/playbooks/:code/publish`) fronted by
  a unified `ExternalAuthGateway` accepting both machine API Keys (`pc_sk_*`)
  and OAuth 2.0 PKCE user tokens (`pc_oat_*`, intersecting token permissions
  with real-time RBAC). External applications and AI agents consume this
  surface directly over HTTP, via `@pc/sdk`, or via the `playcraft` CLI
  (`@pc/cli`) authenticated through browser loopback OAuth 2.0 PKCE
  (`/oauth/authorize`) or `PLAYCRAFT_API_KEY`. The control plane also
  self-hosts CLI and Agent Skill distribution (`/api/cli/install.sh`,
  standalone `/api/cli/playcraft.mjs`, and `/api/cli/SKILL.md`) so any deployed
  instance can onboard developers and AI agents with a single shell command
  without requiring an external package registry.
- **Isolation & execution**: The control plane never pushes HTTP requests to
  `apps/runtime`. Instead, `apps/runtime` pulls tasks from Redis/BullMQ up to
  its configured capacity ceiling and runs untrusted code in an isolated child
  worker (`env: {}`, global network APIs disabled) that can only invoke bound
  `ctx.connector(alias).call(params)`, `ctx.playbook(alias).call(input)`, and
  `ctx.model(ref).chat(...)` via the runtime parent process, without connecting
  directly to PostgreSQL or object storage.
