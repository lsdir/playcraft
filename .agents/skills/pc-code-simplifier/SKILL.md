---
name: pc-code-simplifier
description: >
  Simplify recently modified code for clarity, consistency, and maintainability
  without changing what it does. Use after writing or editing code, when a diff
  reads more complicated than the problem it solves, or when a change is about to
  be reviewed and the structure still needs work. Applies the project's own
  `AGENTS.md` standards, keeps refactors behaviour-preserving and scoped to the
  change, and reports any place where simplification would require changing
  behaviour.
whenToUse: A change is implemented but its structure, naming, or nesting still
  needs cleanup before review.
---

# PC Code Simplifier

Simplification is a refactor with a hard constraint: observable behaviour stays
identical. Every edit must make the code materially easier to read, and the
pass itself must stay lean — inspect only what is needed to judge and verify a
real improvement.

## Two rules that override everything else

1. **Preserve functionality.** Same inputs, same outputs, same side effects, same
   errors, same ordering. If a simplification would change any of that, stop and
   report it instead of applying it.
2. **Stay inside the change.** Refine only what this task touched. Leave
   pre-existing ugliness alone unless the user asks for a broader pass.

## Where the standards come from

The applicable `AGENTS.md` files for the touched directories are the source of
truth for style, naming, and structure. Read only the `AGENTS.md` chain covering
the candidate files; where it is silent, match the surrounding file.

## Execution budget & context isolation

A simplification pass should normally complete in **3–4 turns**. Avoid turning
a small cleanup into a high-token audit:

- **Isolate from heavy sessions.** When invoked inside a long conversation (for
  example, while closing an iteration), delegate the pass to a fresh subagent
  with write access rather than running it in the main thread. Pass only the
  working directory, diff base (e.g. `main...HEAD`), and relevant `AGENTS.md`
  paths; have it return only the concise final report.
- **Skip low-value files up front.** Before reading any code, filter out files
  that rarely benefit from structural simplification: lockfiles, generated
  files, SQL migrations, config/JSON/Markdown, and trivial diffs (< ~15 lines
  with no branching). Skip i18n/locale dictionaries and pure type/DTO or barrel
  files for *structural* edits too — check them only when verifying whether a
  key, type, or export referenced by removed code in the diff is now orphaned.
  If nothing remains, stop immediately and report that no simplification is
  needed.
- **Diff first, targeted reads second.** Inspect candidate hunks via
  `git diff -U5 -- <files>` first. Read surrounding code **only** for hunks
  that show a concrete smell — read the enclosing function (by line range) and
  grep/read its direct callers only when a refactor could affect them. Never
  load an entire large file end to end when only one function changed.
- **Batch edits and verify once.** Apply all independent simplifications for a
  file in a single batched edit call (and across independent files in
  parallel). Run the verification suite **once** after all edits are applied,
  re-running only if a check fails.

## Find and triage the change set

Work from a diff, not from memory:

```bash
git status --short
git diff --stat                     # unstaged
git diff --cached --stat            # staged
git diff --stat <trunk>...HEAD      # a branch, e.g. main...HEAD
```

Drop non-candidate files from the list, then inspect the remaining hunks with
`git diff -U5 -- <candidate-files>`.

## What to improve

Act only on high-signal readability issues a reviewer would stumble over:

- deep nesting that hides the main path — invert early returns to flatten it
- duplicated logic in the diff that has diverged only cosmetically
- dead branches, unused parameters, or redundant intermediate variables
- multi-condition conditionals that read clearer as a switch or lookup table
- needless abstraction with a single caller and no second use in sight
- names that obscure meaning, or comments that merely restate the code
- stale counterparts orphaned by the change itself (defined below)

Prefer explicit over clever. Skip cosmetic micro-churn that does not
meaningfully improve how a reader follows the code.

## What counts as stale code

Treat something as stale when **any** of the first three holds (and it is not
an exception below):

1. **Unreferenced orphan:** zero live references across source, tests, `e2e/`,
   scripts, and configs (files, functions, exports/types, routes, i18n keys,
   env vars, DB tables).
2. **Superseded path:** the diff replaces an entry point, field, or endpoint
   with a new one and the old path is no longer called by product code (e.g. a
   non-streaming endpoint left behind after switching to streaming).
3. **Transition/test-only residue:** unreachable in production and kept alive
   only by stale test payloads, mock-only fallbacks, or completed migration
   compatibility code.
4. **Concept drift (rename/fix, do not delete):** live code whose comments,
   parameter names, or labels still describe a retired concept. Fix tiny local
   comments in place; report broad renames as a finding rather than mixing them
   into a simplification pass.

**Not stale — never auto-delete:**

- Dynamically referenced artifacts (e.g. paths built with `path.join`, template
  URLs like `` `/api/.../${id}` ``, or dynamic i18n prefixes like
  `opAction.*`).
- Public contracts (external `/api/v1/*` routes, SDK exports, or redirects
  that may still serve external bookmarks) unless the task explicitly drops
  them.
- Low-frequency operational code (admin tools, scheduled jobs, migrations)
  that is still wired and valid.

Remove only items made demonstrably stale by the current change; report
broader pre-existing debt as a finding instead of expanding scope.

## What not to do

- Do not restructure beyond the change's footprint.
- Do not rename public API, change signatures, or reorder exports.
- Do not reformat untouched lines; unrelated diff noise hides the real change.
- Do not delete a comment that records a constraint, workaround, or rationale.
- Do not merge unrelated concerns into one function to reduce function count.
- Do not trade clarity for fewer lines (nested ternaries, dense one-liners, or
  implicit control flow are regressions).

## Process

1. **Triage (1 turn):** Run `--stat` to get the changed files, filter out
   low-value files, read the applicable `AGENTS.md` files and `git diff -U5`
   for the remaining candidates. If no concrete smells appear, stop here.
2. **Targeted context (1 turn, only if needed):** For each real smell, read
   only the enclosing function/block (line-ranged) and any direct callers
   needed to confirm behaviour is preserved. For any deleted or replaced symbol,
   route, or key in the diff, grep the repo (including tests and `e2e/`) to
   spot orphaned counterparts before editing.
3. **Batched edits (1 turn):** Plan all safe simplifications, verify branch
   equivalence mentally, and apply them in batched per-file edits (in parallel
   across files).
4. **Single verification (1 turn):** Run tests, typecheck, and lint for the
   touched packages once. Fix or revert if anything fails.

## Verify

Run the project's checks for the touched code (tests, type checker, linter)
scoped to affected packages when possible. If the project has no automated
checks, say so and state what was verified by hand.

A refactor that passes no checks is unverified, not correct.

## Report

State, briefly:

- the files touched and the shape of each simplification or orphan cleanup (or
  that no changes were needed)
- the check run and its result
- any stale code deliberately left alone (e.g. shared dynamic keys, test-mock
  fallbacks, or broader pre-existing debt), and why
- any place where a real simplification would change behaviour (as a finding,
  not an edit)

## When this runs inside an iteration

`pc-iterator` runs this pass as a mandatory step while closing an iteration,
before the review step. Delegate it to a fresh subagent so it does not carry or
bloat the iteration's main conversation context. Record the outcome as an
action on the iteration's document.

## Attribution

Adapted from an Apache-2.0 upstream agent definition. Provenance, copyright, and
the list of local changes are recorded in [`NOTICE.md`](NOTICE.md); the license
text is in [`LICENSE`](LICENSE).

Provenance is a historical fact, not a runtime requirement. This skill assumes no
particular agent product, editor, or model — only Git and a POSIX shell.
