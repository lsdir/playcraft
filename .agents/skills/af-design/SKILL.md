---
name: af-design
description: >
  Guide UI and feature design using project design specification documents. Use
  whenever designing a new UI page, interaction flow, API surface, or product
  feature. Reads only the frontmatter metadata of spec documents under `specs/`
  first, loads only the matching specifications in full, and checks the design
  against them before delivery.
whenToUse: A task involves UI design, interaction layout, or feature design.
---

# AF Design

Design specifications live under `<skill base dir>/specs/`, **one specification
per Markdown document**. Each document starts with a YAML frontmatter block
recording its metadata so agents can discover relevant specs without loading
every specification into context.

Commands below show `<skill base dir>`. That stands for the directory holding
this `SKILL.md`; resolve it from wherever your runtime reports the skill's
location.

## 1. Read spec metadata first (progressive disclosure)

Before proposing or implementing a UI or feature design, list the metadata of
all design specs:

```bash
python3 "<skill base dir>/scripts/list-specs.py" [--scope ui|feature|both]
```

Pass `--scope ui` for UI/layout tasks, `--scope feature` for product/functional
design, or omit `--scope` to inspect all specs. Add `--format json` if needed.

Read the exit code before drawing conclusions:

- `0` — one or more matching specs were listed. Review their `name`, `scope`,
  `appliesTo`, and `summary`, then **read only the full documents that apply**
  to the current task.
- `1` — bad usage. Fix the invocation.
- `2` — no specs exist yet under `specs/`, or none matched the filter. Not an
  error: tell the user no matching design specification was found, proceed with
  the design, and offer to capture reusable decisions as a new spec afterwards.

Do not read unrelated spec bodies upfront. The whole point of the metadata pass
is keeping context focused on the specs that govern this task.

## 2. Apply matching specifications

- Treat every matching specification as a binding design contract for the task.
- Always read the full text of every matching spec in the current turn or before
  writing code — never rely on memory from earlier turns or summaries. Do not
  claim compliance with a specification you did not read.
- When two matching specifications conflict on the same decision, stop and
  report both specs and the exact conflict so the user can decide; do not pick
  a winner silently.

## 3. Audit the diff before delivery

Do not treat compliance as a rubber-stamp statement at the end of a reply.
Before reporting completion, inspect the concrete diff you produced against
every loaded spec:

- **Visible copy & visual self-explanation (`ui` specs)**: scan every added or
  modified user-visible string (i18n message catalogs, JSX labels, headings,
  column titles, placeholders, tags, and API display values shown directly in
  the UI) for parenthetical annotations, redundant explanations, or raw
  engineering jargon. Fix any violation before replying.
- **UI structure & behavior (`ui` specs)**: verify light/dark Design Token
  usage (no hardcoded surface/text colors), menu levels and icons, action-column
  layout (1 primary action exposed + secondary actions in "More"), URL query
  synchronization, and server-side pagination/filtering.
- **Service & feature invariants (`feature` specs)**: verify statelessness (no
  in-memory mutable business/security state), no bare in-process timers, no
  local disk persistence, and storage-level concurrency/idempotency.
- **Honest reporting**: state which specifications were loaded and audited,
  what concrete items were checked, and clearly distinguish static diff/test
  verification from live browser verification.

## 4. Authoring and updating specifications

Each specification covers **one cohesive topic** in its own file under
`specs/<spec-name>.md`, using [`templates/spec.md`](templates/spec.md):

```markdown
---
name: <lowercase-hyphenated-id>
title: <short title>
scope: ui | feature | both
appliesTo: <which pages, components, or features this spec governs>
summary: <one-line summary of what this spec enforces>
---
```

Governance rules:

- **User priority**: Follow explicit user requests to add, edit, or delete a
  spec directly. Never alter existing specs under `.agents/` on your own; when
  you spot a reusable convention worth recording, propose adding a new spec and
  wait for approval.
- **No patch-style edits**: When a specification changes, rewrite the affected
  passage directly so the document reads as one coherent current standard.
- **Keep each spec focused**: Split unrelated concerns into separate files
  under `specs/` so metadata filtering stays sharp.
