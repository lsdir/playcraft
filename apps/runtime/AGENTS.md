# apps/runtime

## Purpose

Container-side entrypoint that executes a single function invocation inside an
isolated Node.js 24 container and posts the result back to `apps/api/` using a
single-use callback token. Control-plane logic, direct PostgreSQL access, and
web UI code do not belong here.

## Layout

- `src/` — container invocation entrypoint and execution harness; split into focused subdirectories once the invocation contract grows beyond a single module

## Rules

- Never connect directly to PostgreSQL or object storage from this app; communicate only through the control-plane callback contract.
- Stay within Node.js 24's natively supported erasable TypeScript subset so functions execute without a per-invocation build step.
