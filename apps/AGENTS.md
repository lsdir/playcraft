# apps

## Purpose

Deployable or independently runnable applications that make up `agentic-function`.
Code shared across two or more apps does not belong here; extract it to `packages/`.

## Layout

- `api/` — Fastify control plane (REST/HTTP API, internal callbacks, container orchestration)
- `web/` — React + Ant Design web console (static SPA)
- `runtime/` — container entrypoint for executing functions
