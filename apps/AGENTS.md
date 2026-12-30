# apps

## Purpose

Deployable or independently runnable applications that make up **Playcraft**.
Code shared across two or more apps does not belong here; extract it to `packages/`.

## Layout

- [api/](api/AGENTS.md) — Fastify control plane (REST/HTTP API, auth & RBAC, external API credentials, internal callbacks, async BullMQ runtime dispatch)
- [web/](web/AGENTS.md) — React + Ant Design web console (static SPA)
- [runtime/](runtime/AGENTS.md) — isolated BullMQ pull worker for executing playbook invocations and connector tests
- `docs/` — VitePress product and user documentation site
