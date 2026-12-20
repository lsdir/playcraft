---
name: pc-taste
description: >
  Guide UI and feature design using the user's distilled Taste documents. Use
  whenever designing a new UI page, interaction flow, API surface, or product
  feature. Reads only the frontmatter metadata of taste documents under
  `tastes/` first, loads only the matching taste documents in full, and checks
  the change against them before delivery.
whenToUse: A task involves UI design, interaction layout, or feature design.
---

# PC Taste

Taste documents live under `<skill base dir>/tastes/`, **one topic per Markdown
document**. They distill the user's product and visual judgment so agents make
decisions that feel cohesive, restrained, and intentional. Each document starts
with a YAML frontmatter block so agents can discover relevant tastes without
loading every document into context.

Commands below show `<skill base dir>`. That stands for the directory holding
this `SKILL.md`; resolve it from wherever your runtime reports the skill's
location.

## 1. Read taste metadata first (progressive disclosure)

Before proposing or implementing a UI or feature design, list the metadata of
all taste documents:

```bash
python3 "<skill base dir>/scripts/list-tastes.py" [--scope ui|feature|both]
```

Pass `--scope ui` for UI/layout tasks, `--scope feature` for product/functional
design, or omit `--scope` to inspect all taste documents. Add `--format json`
if needed.

Read the exit code before drawing conclusions:

- `0` — one or more matching taste documents were listed. Review their `name`,
  `scope`, `appliesTo`, and `summary`, then **read only the full documents that
  apply** to the current task.
- `1` — bad usage. Fix the invocation.
- `2` — no taste documents exist yet under `tastes/`, or none matched the
  filter. Not an error: tell the user no matching taste document was found,
  proceed with the design, and offer to distill reusable judgment as a new
  taste document afterwards.

Do not read unrelated taste bodies upfront. The whole point of the metadata pass
is keeping context focused on the taste that governs this task.

## 2. Apply matching taste documents

- Treat every matching taste document as a binding contract for the task.
- Always read the full text of every matching taste document in the current turn
  or before writing code — never rely on memory from earlier turns or summaries.
  Do not claim alignment with a taste document you did not read.
- When two matching taste documents conflict on the same decision, stop and
  report both documents and the exact conflict so the user can decide; do not
  pick a winner silently.

## 3. Audit the diff before delivery

Do not treat alignment as a rubber-stamp statement at the end of a reply.
Before reporting completion, inspect the concrete diff you produced against
every loaded taste document:

- **Visible copy & visual self-explanation (`ui` tastes)**: scan every added or
  modified user-visible string (i18n message catalogs, JSX labels, headings,
  column titles, placeholders, tags, and API display values shown directly in
  the UI) for parenthetical annotations, redundant explanations, or raw
  engineering jargon. Fix any violation before replying.
- **UI structure & behavior (`ui` tastes)**: verify light/dark Design Token
  usage (no hardcoded surface/text colors), menu levels and icons, action-column
  layout (1 primary action exposed + secondary actions in "More"), URL query
  synchronization, and server-side pagination/filtering.
- **Service & feature invariants (`feature` tastes)**: verify statelessness (no
  in-memory mutable business/security state), no bare in-process timers, no
  local disk persistence, and storage-level concurrency/idempotency.
- **Honest reporting**: state which taste documents were loaded and audited,
  what concrete items were checked, and clearly distinguish static diff/test
  verification from live browser verification.

## 4. Authoring and updating taste documents

Each taste document covers **one cohesive concern** in its own file under
`tastes/<taste-name>.md`, using [`templates/taste.md`](templates/taste.md):

```markdown
---
name: <lowercase-hyphenated-id>
title: <short title>
scope: ui | feature | both
appliesTo: <which pages, components, or features this taste governs>
summary: <one-line summary of the judgment this taste captures>
---
```

Governance rules:

- **User priority**: Follow explicit user requests to add, edit, or delete a
  taste document directly. Never alter existing taste documents under `.agents/`
  on your own; when you spot a reusable preference worth distilling, propose
  adding a new taste document and wait for approval.
- **No patch-style edits**: When a taste changes, rewrite the affected passage
  directly so the document reads as one coherent current standard.
- **Keep each taste focused**: Split unrelated concerns into separate files
  under `tastes/` so metadata filtering stays sharp.
