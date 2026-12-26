# apps/runtime

## Purpose

Container-side entrypoint that executes a single function invocation inside an
isolated Node.js 24 container and posts the result back to `apps/api/` using a
single-use callback token. Control-plane logic, direct PostgreSQL access, and
web UI code do not belong here.

## Layout

- `src/server.ts` — HTTP execution server (`GET /health`, `POST /invoke`, `POST /connector-test`, guarded by optional `x-runtime-token`)
- `src/executor.ts` — isolated worker orchestration, stdio RPC routing for `ctx.connector(alias).call(params)`, and stdout line-buffer bounds
- `src/worker.ts` — sandboxed execution entrypoint that disables direct network globals before loading user code
- `src/connector-executor.ts` — controlled outbound HTTP executor (Origin lock, `redirect: "manual"`, SSRF blocking, context-aware placeholder escaping, response cap, timeout)

## Rules

- Never connect directly to PostgreSQL or object storage from this app; communicate only through the control-plane callback contract.
- Stay within Node.js 24's natively supported erasable TypeScript subset so functions execute without a per-invocation build step.
