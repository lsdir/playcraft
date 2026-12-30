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
  api/          Control plane (REST/HTTP API, internal callback, container orchestration)
  web/          Web console (static SPA)
  runtime/      Isolated playbook/function execution service (Node.js HTTP server + worker)
packages/
  shared/       Shared TypeScript types and contracts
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
- **Execution runtime (`apps/api` → `apps/runtime`)**: `apps/runtime` exposes an
  HTTP execution server (`GET /health`, `POST /invoke`, `POST /connector-test`,
  protected by optional `x-runtime-token`) that runs each invocation through
  `executor.ts` / `worker.ts` inside Node.js 24 LTS. Playbook workers access
  external HTTP resources exclusively through `ctx.connector(alias).call(params)`
  over stdio RPC routed to `connector-executor.ts` (Origin-locked,
  `redirect: "manual"`, SSRF-guarded, context-aware placeholder escaping), and
  invoke bound child playbooks (`ctx.playbook(alias).call(input)`) or tenant
  chat models (`ctx.model("<modelId>@<providerCode>").chat(...)`) over the
  same stdio RPC via stateless HMAC-authenticated control-plane callbacks
  (`POST /api/internal/playbooks/invoke` and `POST /api/internal/playbooks/llm`)
  so no API keys enter the worker sandbox. The control plane also retains the
  **`dockerode`** dependency for Docker Engine API container orchestration.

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
- Exposes an HTTP server (`src/server.ts`) with `GET /health`, `POST /invoke`,
  and `POST /connector-test` endpoints, and executes untrusted code in
  isolation via `src/executor.ts` and `src/worker.ts` with controlled outbound
  HTTP handled by `src/connector-executor.ts`.
- Third-party packages are not installed at runtime; packages approved by the
  platform are pre-baked into the runtime image.

## Core boundaries

```text
  caller / web console
          │  REST/HTTP API
          ▼
  ┌────────────────────────────┐       SQL + LISTEN/NOTIFY       ┌────────────┐
  │ Control Plane (Fastify)    │ ◀─────────────────────────────▶ │ PostgreSQL │
  └───────┬───────────┬────────┘                                 └────────────┘
          │           │  Redis / BullMQ                          ┌────────────┐
          │           └────────────────────────────────────────▶ │   Redis    │
          │ HTTP /invoke (x-runtime-token)                       └────────────┘
          ▼
  ┌────────────────────────────┐
  │ Execution Runtime          │
  │ (server.ts + worker.ts)    │
  └────────────────────────────┘
```

- **Storage**: PostgreSQL is the single source of truth for tenants, users,
  models, scheduled jobs, playbooks, connectors, `app_credentials` (with
  explicit `app_credential_playbooks` grants and `app_credential_logs` call
  audit), `agent_build_jobs`, versions, grants, and execution records, and
  coordinates notifications via `LISTEN/NOTIFY`. Both `playbooks` and
  `connectors` point to their live version via `active_version_id` on the parent
  table (immutable version rows carry no `is_active` flag). Redis backs
  distributed rate limiting (login and per-credential RPS), BullMQ job
  scheduling, and short-lived shared state.
- **Control plane domains**: `apps/api/src/` is organized by domain:
  `auth`, `app-credential`, `operation-log`, `model`, `scheduler`, `playbook`,
  `connector`, `agent-build`, `storage`, and `db`, with thin Fastify route
  handlers in `src/routes/`.
- **Exposure**: The control plane exposes REST/HTTP APIs (and SSE streams for
  AI-assisted playbook authoring) to the web console, plus Bearer API Key
  authenticated external invocation (`POST /api/v1/playbooks/:code/invoke`)
  for agents and integrations.
- **Isolation & execution**: Invocations are dispatched from the control plane
  to `apps/runtime` (`POST /invoke` and `POST /connector-test`), which executes
  code via an isolated worker with global network APIs disabled and forwards
  only bound `ctx.connector(alias).call(params)`, `ctx.playbook(alias).call(input)`,
  and `ctx.model(ref).chat(...)` requests through the runtime parent process
  without connecting directly to PostgreSQL or object storage.
