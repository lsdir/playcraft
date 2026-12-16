# apps/api

## Purpose

Fastify control plane for `agentic-function`: REST/HTTP APIs, authentication and
RBAC, object storage access, internal runtime callbacks, and container
orchestration. UI code belongs in `apps/web/`, container-side execution code
belongs in `apps/runtime/`, and contracts shared across apps belong in
`packages/shared/`.

## Layout

- `drizzle/` — SQL database migrations and Drizzle migration metadata
- `src/` — application entrypoint, Fastify instance assembly, runtime config, and shared HTTP error mapping
  - `src/routes/` — HTTP route handlers, request/response parsing, route-level auth guards, and declarative `config.audit` annotations; no raw SQL or storage internals
  - `src/auth/` — authentication, session management, RBAC service, Redis-backed login rate limiting, password hashing, avatar normalization, built-in admin bootstrap, and auth repositories
  - `src/operation-log/` — declarative `config.audit` Fastify hooks, payload redaction, and append-only operation log repositories
  - `src/model/` — tenant-scoped model provider & model management (AES-256-GCM API key encryption, OpenAI/Anthropic/Gemini protocol adapters, metadata sync, unified `ModelService`, and PostgreSQL / in-memory repositories)
  - `src/scheduler/` — distributed scheduled job infrastructure (BullMQ/Redis engine, PostgreSQL repositories, `SchedulerService`, Cron/interval/once validation, and built-in job definitions)
  - `src/db/` — PostgreSQL client setup, Drizzle schema definitions, and migration runner
  - `src/storage/` — `ObjectStorage` abstraction and S3-compatible / in-memory implementations

## Rules

- Keep HTTP routing thin: delegate domain logic to domain services (such as `src/auth/`) and data access to repositories or `src/db/`.
- Access object storage through the `ObjectStorage` interface rather than calling the S3 SDK directly from routes or services.
- Keep types and DTOs shared with `apps/web/` in `packages/shared/` instead of duplicating them here.
