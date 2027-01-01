# apps/api

## Purpose

Fastify control plane for **Playcraft**: REST/HTTP APIs, authentication and
RBAC, external API credentials, object storage access, internal runtime
callbacks, and BullMQ async runtime task dispatch. UI code belongs in
`apps/web/`, isolated execution worker code belongs in `apps/runtime/`, and
contracts shared across apps belong in `packages/shared/`.

## Layout

- `drizzle/` — SQL database migrations and Drizzle migration metadata
- `src/` — application entrypoint, Fastify instance assembly, runtime config, and shared HTTP error mapping
  - `src/routes/` — HTTP route handlers, request/response parsing, route-level auth guards, and declarative `config.audit` annotations; no raw SQL or storage internals
  - `src/http/` — shared Fastify HTTP utilities (such as SSE streaming helpers)
  - `src/auth/` — authentication, session management, RBAC service, Redis-backed login rate limiting, password hashing, avatar normalization, built-in admin bootstrap, and auth repositories
  - `src/oauth/` — OAuth 2.0 Authorization Code + PKCE (`S256`) interactive authorization service, Redis single-use authorization code store, PostgreSQL `oauth_tokens` repository, and refresh-token rotation
  - `src/app-credential/` — external Bearer API Key (`pc_sk_`) lifecycle, SHA-256 secret hashing, playbook grant whitelists, per-credential Redis RPS rate limiting, and external call audit logs
  - `src/external/` — unified Bearer authentication and authorization gateway (`ExternalAuthGateway`) supporting both `pc_sk_` app credentials and `pc_oat_` OAuth user tokens across `/api/v1/*`
  - `src/operation-log/` — declarative `config.audit` Fastify hooks, payload redaction, and append-only operation log repositories
  - `src/model/` — tenant-scoped model provider & model management (AES-256-GCM API key encryption, OpenAI/Anthropic/Gemini protocol adapters, metadata sync, unified `ModelService`, and PostgreSQL / in-memory repositories)
  - `src/scheduler/` — distributed scheduled job infrastructure (BullMQ/Redis engine, PostgreSQL repositories, `SchedulerService`, Cron/interval/once validation, and built-in job definitions)
  - `src/playbook/` — playbook lifecycle (`active_version_id` version pointer), unified `playbook_versions` (`status: 'draft' | 'published'`) storage, 5-stage SDLC gate (`requirements`/`design`/`develop`/`test`/`release`) with hash-based downstream cascade reset to `pending`, zero-case compile-only test pass rule, static checker (including `no-direct-network`), BullMQ pull-based async runtime dispatcher & event consumer (`queue-runner.ts` / `in-memory-runner.ts`), 7-state execution tracking (`created`/`pending`/`running`/`cancelling`/`succeeded`/`failed`/`cancelled`), AI authoring assistant (Requirements/Design/Develop/Test Agent with tool calling), and repositories
  - `src/agent-message/` — platform-wide unified Agent conversation and summary repository (`agent_messages` / `agent_summaries`) keyed by `(tenant_id, target_type, target_id, scope)`
  - `src/connector/` — tenant-scoped HTTP connector management (`active_version_id`, immutable versions, user/role grants, reference-protected deletion, structured config validation, queue-dispatched connector test execution, and playbook version bindings)
  - `src/agent-build/` — shared Agent-guided creation pipeline for playbooks and connectors (`agent_build_jobs` persistence, structured multi-round clarification with `search_connectors` / `set_connectors` tools, 3-round verify-repair loop with generalized `fix_code` / `revise_test` triage, and AI build/failure summaries)
  - `src/db/` — PostgreSQL client setup, Drizzle schema definitions, and migration runner
  - `src/storage/` — `ObjectStorage` abstraction and S3-compatible / in-memory implementations

## Rules

- Keep HTTP routing thin: delegate domain logic to domain services (such as `src/auth/`) and data access to repositories or `src/db/`.
- Access object storage through the `ObjectStorage` interface rather than calling the S3 SDK directly from routes or services.
- Keep types and DTOs shared with `apps/web/` in `packages/shared/` instead of duplicating them here.
