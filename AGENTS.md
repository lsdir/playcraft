# Playcraft

## Purpose

Development contract for agents working in this repository. For what the project
is and how it is used, see [README](README.md); for local development setup,
database migrations, and running tests, see
[Local Development](docs/local-development.md).

By default an agent does not modify this repository's [AGENTS.md](AGENTS.md) or
its [skills](.agents/skills/). Where that is necessary, ask the user first.

## Layout

Read the `AGENTS.md` inside each directory before working in it.

- [apps/](apps/AGENTS.md) — independently runnable or deployable applications; no shared libraries
  - [apps/api/](apps/api/AGENTS.md) — Fastify control plane (REST/HTTP API, auth & RBAC, external API credentials, internal callbacks, async BullMQ runtime dispatch)
  - [apps/web/](apps/web/AGENTS.md) — React + Ant Design web console (static SPA)
  - [apps/runtime/](apps/runtime/AGENTS.md) — isolated BullMQ pull worker for executing playbook invocations and connector tests
  - `apps/docs/` — VitePress product and user documentation site
- [packages/](packages/AGENTS.md) — internal libraries shared across multiple apps; no standalone services
- `e2e/` — Playwright end-to-end tests, mock upstream servers, and database reset helpers; no product code
- `docs/` — repository-level architecture and design documents; no code or agent skills
- [.agents/](.agents/AGENTS.md) — agent skills and workspace customizations; no product code

## Skills

Read the `SKILL.md` that matches the task, and read the references it points to
only when needed. Do not chain skills into a mandatory sequence; invoke what the
work actually requires.

| When | Skill |
|---|---|
| Deciding which directory a new file belongs in, or about to touch a file or directory | [pc-project-conventions](.agents/skills/pc-project-conventions/SKILL.md) |
| Architecture decisions, keeping the architecture document true, adopting a new technology | [pc-architecture](.agents/skills/pc-architecture/SKILL.md) |
| Designing UI pages, interaction flows, or product features aligned with distilled user Taste | [pc-taste](.agents/skills/pc-taste/SKILL.md) |
| Reviewing code before a merge; before closing an iteration | [pc-code-review](.agents/skills/pc-code-review/SKILL.md) |
| Tidying structure and naming after code has changed | [pc-code-simplifier](.agents/skills/pc-code-simplifier/SKILL.md) |
| Committing; fixing a commit message | [pc-git](.agents/skills/pc-git/SKILL.md) |
| Opening, routing, modifying, recording, or closing an iteration — including any requirement that lands in `.worktree/<name>/` | [pc-iterator](.agents/skills/pc-iterator/SKILL.md) |

## Rules

### 1. No patch-style additions. Fix the problem, rewrite the passage.

- **Requirement:** when a plan, design, or piece of code is found to be flawed,
  incomplete, or in need of adjustment, change and restructure it directly, so it
  reads as one coherent, complete, natural expression.
- **Prohibited:** appending a correction on top of a wrong statement or a stale
  assumption — keeping the old text and adding "the user corrected this, so it is
  now x" beside it, or "note: the above is obsolete, the real answer is y".
- **Example:**
  - **Wrong:** `Store sessions in local memory. Note: the user has confirmed multi-instance deployment is required, so this should use Redis instead.`
  - **Right:** `Store sessions in Redis, so multiple instances share them and expiry is centralized.`

### 2. Hold the line on readability and design quality

- **Requirement:** readability, structural clarity, and design quality are both
  the means to getting the work done and the point of the engineering itself.
- **Prohibited:** trading away craft to hit a deadline or to get something running
  — giant functions, hardcoded patches, copy-pasted logic, vague names, and broken
  layering or abstraction boundaries are all out of bounds.
- **Standard:** every change keeps a single responsibility, clear logic, and sharp
  boundaries. When a local change makes the surrounding structure worse, straighten
  it or extract what belongs elsewhere, rather than leaving the complexity for
  someone else to maintain.

### 3. Follow the iteration protocol whenever work belongs to an iteration

- **Requirement:** when a request lands in an open iteration or modifies files
  inside `.worktree/<name>/`, read
  [pc-iterator](.agents/skills/pc-iterator/SKILL.md) on demand and follow its
  protocol: confirm the owning iteration, work in its worktree, and record
  meaningful steps in `iteration.md` as they complete via `iterate.py action`.
  After context compaction, treat the skill as unread and re-check it before
  continuing.
- **Prohibited:** implementing requirements inside an iteration worktree while
  skipping `pc-iterator` or leaving `iteration.md` out of sync with the work
  actually done.
