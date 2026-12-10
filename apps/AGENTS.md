# apps

## Purpose

Deployable or independently runnable applications that make up `agentic-function`.
Code shared across two or more apps does not belong here; extract it to `packages/`.

## Layout

- [api/](api/AGENTS.md) — Fastify control plane (REST/HTTP API, auth & RBAC, internal callbacks, container orchestration)
- [web/](web/AGENTS.md) — React + Ant Design web console (static SPA)
- [runtime/](runtime/AGENTS.md) — container entrypoint for executing function invocations
