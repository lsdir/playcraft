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
  runtime/      Container entrypoint for executing functions
packages/
  shared/       Shared TypeScript types and contracts
```

Development and verification tooling:

- **Package manager**: `pnpm`
- **Type checking**: `tsc --noEmit`
- **Testing**: `Vitest`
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
- **Static check**: **TypeScript Compiler API** (pre-publish syntax and import
  checks)
- **Container integration**: Abstract `SandboxRuntime` interface, targeting the
  **Docker Engine API** via **`dockerode`** initially

### Web console (`apps/web`)

- **Framework & build**: **React 19** + **Vite** (built as a static SPA)
- **UI**: **Ant Design (`antd`)** with **`@ant-design/pro-components`** and
  **`@ant-design/icons`**
- **Routing**: **React Router**
- **Data fetching**: **TanStack Query**
- **Code & diff viewer**: **Monaco Editor**

### Function runtime (`apps/runtime`)

- Functions run directly on **Node.js 24 LTS** using its natively supported
  erasable TypeScript subset, with no compile step per invocation.
- Third-party packages are not installed at runtime; packages approved by the
  platform are pre-baked into the base runtime container image.

## Core boundaries

```text
  caller / web console
          │  REST/HTTP API
          ▼
  ┌────────────────────────────┐       SQL + LISTEN/NOTIFY       ┌────────────┐
  │ Control Plane (Fastify)    │ ◀─────────────────────────────▶ │ PostgreSQL │
  └───────┬───────────▲────────┘                                 └────────────┘
          │ Docker API│ callback (single-use token)
          ▼           │
  ┌────────────────────────────┐       Egress Proxy (allowlist)
  │ Isolated Container         │ ──────────────────────────────▶ External Services
  │ (runtime.ts + function.ts) │
  └────────────────────────────┘
```

- **Storage**: PostgreSQL is the single source of truth for functions, versions,
  and execution records, and coordinates completion notifications via
  `LISTEN/NOTIFY`.
- **Exposure**: The control plane exposes functions through a simple REST/HTTP
  API supporting both synchronous waiting for short runs and asynchronous status
  retrieval for long-running functions.
- **Isolation & execution**: Each invocation runs in a dedicated short-lived
  container with read-only root filesystem and resource limits. Containers never
  connect directly to PostgreSQL; external network access passes through a
  controlled Egress Proxy, and `runtime.ts` posts execution results back to the
  control plane with a single-use run token. A background Reaper handles crashed
  or timed-out containers.
