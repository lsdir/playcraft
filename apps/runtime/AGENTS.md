# apps/runtime

## Purpose

Isolated Node.js 24 execution worker that actively pulls playbook and connector
test tasks from Redis/BullMQ within its configured concurrency capacity, runs
untrusted user code in sandboxed child processes, publishes node capacity
heartbeats, and emits durable lifecycle events back to `apps/api/`. Control-plane
logic, direct PostgreSQL access, object storage access, and web UI code do not
belong here.

## Layout

- `src/server.ts` — process entrypoint bootstrapping `RuntimeQueueWorker` plus a lightweight `GET /health` probe server (no task-push HTTP endpoints)
- `src/config.ts` — typed environment configuration loader for `apps/runtime` (`RUNTIME_HEALTH_PORT`, concurrency, timeouts, shutdown grace)
- `src/queue-worker.ts` — BullMQ pull workers (`pc-runtime-playbooks` and `pc-runtime-interactive`), cancellation Pub/Sub listener, Redis capacity heartbeats, event producer (`pc-runtime-events`), and graceful shutdown
- `src/capacity.ts` — per-pool concurrency slot manager (`maxConcurrency` / `interactiveMaxConcurrency`), in-flight cancellation tracking, and saturation/draining snapshots
- `src/executor.ts` — isolated child-process orchestration, stdio RPC routing for `ctx.connector` / `ctx.playbook` / `ctx.model`, and stdout line-buffer bounds
- `src/sandbox-hook.ts` — Node.js `module.registerHooks` resolver enforcing the `ALLOWED_NODE_BUILTINS` allowlist inside sandboxed workers
- `src/worker.ts` — sandboxed execution entrypoint that disables direct network globals, installs `sandbox-hook.ts`, intercepts `process.stdout.write`, and runs with cleared `env` before loading user code
- `src/connector-executor.ts` — controlled outbound HTTP executor (Origin lock, `redirect: "manual"`, DNS + IP SSRF blocking, context-aware placeholder escaping, response cap, timeout)

## Rules

- Never connect directly to PostgreSQL or object storage from this app; only the trusted host worker connects to Redis for task pulling and heartbeats, while sandboxed `worker.ts` child processes receive an empty `env` and zero direct database/queue/network access.
- Stay within Node.js 24's natively supported erasable TypeScript subset so functions execute without a per-invocation build step.
