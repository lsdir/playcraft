---
name: pc-iterator
description: >
  Run development as a named, goal-driven iteration backed by its own Git
  worktree. Use when the user asks to start a new iteration, when a task must be
  isolated from the main branch, or when a file change has to be routed to the
  iteration that owns it. Covers opening an iteration with recorded background
  and goals, logging actions, tracking the gap to the goal, and closing with a
  review gate, a named merge commit, and a summary a later agent can look back
  on.
whenToUse: The user asks to pull a new iteration, a change must land in an
  existing iteration's worktree, or an iteration is being closed.
---

# PC Iterator

An iteration is one goal pursued on an isolated branch, with its history written
down as it happens. The worktree keeps the main checkout clean; `iteration.md`
keeps the reasoning from evaporating when the session ends.

Everything mechanical lives in `iterate.py`. This document is the protocol.

Commands below show `<skill base dir>`. That stands for the directory
holding this `SKILL.md`; resolve it from wherever your runtime reports the
skill's location.

## Vocabulary

- **Iteration** — a name, a branch `iteration/<name>`, a worktree
  `.worktree/<name>/`, and an `iteration.md` inside it.
- **Background** — why the work exists. Fixed at open.
- **Goals** — what "done" means. **Immutable while the iteration is open.**
- **Gaps** — what stands between the current state and a goal, recorded as a
  sub-item of that goal. **Mutable**; discovering a new gap is normal.
- **Actions** — what was actually done, appended as it happens.

## Opening an iteration

Do this only when the user explicitly asks for a new iteration. They must supply
a name plus a goal and background; if either is missing, ask before creating
anything.

```bash
python3 "<skill base dir>/scripts/iterate.py" new <name> \
  --goal "<goal>" --goal "<second goal>" \
  --gap "<known gap for the first goal>" \
  --background "<why this exists>"
```

`--goal` is required and repeatable; at least one goal must be given. `--gap`
attaches to the first goal — attach further gaps to the right goal afterwards:

```bash
python3 "<skill base dir>/scripts/iterate.py" gap <name> "<gap>" --goal 2
```

Then confirm to the user: the worktree path, the branch, and the document
path. Do all subsequent work for that iteration from the worktree directory —
not from the main checkout.

`.worktree/` is scratch space and stays untracked. At close the document is
archived to `.agents/iterations/<yyyymmdd>-<name>.md` on the main branch, so
closed iterations sort by date and never collide on one `iteration.md` path.

## The document

`new` renders `iteration.md` from
[`templates/iteration.md`](templates/iteration.md). The result looks like this:

```markdown
# Iteration: <name>

## Summary

<!-- Written at close. Empty while open. -->

## Background

Why this iteration exists.

## Goals

- [ ] A goal, stated as an outcome
  - [ ] What is missing between today and this goal
  - [ ] Another gap for the same goal
- [ ] A second goal
  - [ ] Its gaps

## Actions
```

Gaps live under the goal they belong to, indented one level. That nesting is
the point: "no tokenizer" is only a gap relative to *the parser goal*, and
flattening them into one list loses which goal is actually blocked. A goal with
no gaps means nothing stands between it and done.

Keep goals as top-level `- [ ]` lines and gaps as indented `- [ ]` lines: the
closing gate reads that shape.

The template is a real file, not a string inside the script. To change what new
iterations start with — extra sections, a project-specific checklist, a
required `Owner:` line — edit
[`templates/iteration.md`](templates/iteration.md). It uses three placeholders,
`{{name}}`, `{{background}}`, and `{{goals}}`; the script fills exactly those
and refuses to create an iteration if any other placeholder would survive, so a
typo fails loudly instead of shipping a half-filled document. Keep the
`## Goals` section present: the closing gate parses it.

## Working inside an iteration

Before touching files, decide which iteration the change belongs to:

```bash
python3 "<skill base dir>/scripts/iterate.py" list
```

- Exactly one open iteration and the change belongs to it: switch to its
  worktree and edit there.
- Several open iterations: match the change against each `iteration.md`, state
  which one you picked and why, then work there.
- None matches, or the need is unrelated to any iteration: say so and ask
  before editing the main checkout. Do not silently create an iteration.

Record each meaningful step as it completes, not in one burst at the end:

```bash
python3 "<skill base dir>/scripts/iterate.py" action <name> "<what changed and why>"
```

One action should be a unit a reviewer could follow: the change, the reason,
and anything that surprised you. Do not log raw file lists.

When the action count or the document length grows past what is useful, compress
the older range into one entry that keeps the shape of the work:

```bash
python3 "<skill base dir>/scripts/iterate.py" compress <name> \
  --keep 8 --summary "<the main behaviours, not a list of files>"
```

`compress` replaces entries `1~11` with a single `1~11. <summary>` line and
keeps the newest entries verbatim. Compress only what the reader no longer
needs step by step; the recent tail stays detailed.

## Goals are frozen, gaps are not

Never rewrite or remove a goal while the iteration is open. If the goal turns
out to be wrong, that is a finding for the user — report it and let them decide
whether to close and reopen the iteration.

Gaps are the live part. When you discover a missing piece, add it under the goal
it blocks, with `gap` or by editing the document:

```bash
python3 "<skill base dir>/scripts/iterate.py" gap <name> "<gap>" --goal <index>
```

`show` prints numbered goals with their gaps, which is the fastest way to find
the index. When a gap is resolved, tick it. Update gap and goal checkboxes as
soon as the work lands; an unticked item that is actually done makes the closing
gate lie.

## Closing an iteration

Closing is a gate, not a formality. Run it in this order.

### 1. No open goals or gaps

```bash
python3 "<skill base dir>/scripts/iterate.py" check <name>
```

Exit `3` lists every open goal and every open gap, naming the goal each gap
hangs under. Report that list to the user and stop; closing does not proceed
until they are resolved.

### 2. Offer a simplification pass (optional)

Ask the user whether they want the change simplified before it is reviewed, and
wait for the answer. Do not run the pass unasked, and do not skip asking because
the code looks fine — the choice belongs to whoever owns the iteration.

If the answer is no, go straight to step 3. The iteration can close on work that
was never simplified; this step exists to offer the cleanup, not to require it.

If the answer is yes, run the `pc-code-simplifier` skill over the iteration's
diff:

```bash
git diff --stat main...iteration/<name>
```

Work from the iteration worktree so the edits land on the iteration branch. Every
simplification must preserve behaviour, and the iteration's own checks must still
pass afterwards — an iteration that closes on unverified refactors is not closed.

Two outcomes need care:

- If the simplifier reports a cleanup that would change behaviour, do not apply
  it. Carry it into the review step as a finding.
- If simplification reveals that a goal was only met by accident, reopen the
  affected gap and return to development. `check` will hold the gate shut.

Log the pass so the record shows it happened:

```bash
python3 "<skill base dir>/scripts/iterate.py" action <name> \
  "Simplified the change before review: <one line on what was restructured>"
```

### 3. Review the change

Review the full diff of the iteration branch against the main branch. If the
simplification pass ran, review what it left behind rather than the original.

Use the `pc-code-review` skill when it is available:

```bash
python3 "<pc-code-review base dir>/scripts/review-context.py" --base main
```

Otherwise review by hand with:

```bash
git diff --stat main...iteration/<name>
git diff main...iteration/<name>
```

Either way, look for correctness and unintended behaviour changes, secrets or
debug leftovers in the diff, injection and path traversal and unsafe
deserialization and unbounded input, error handling that hides failures, and
missing checks for the changed behaviour.

If you find issues, hand the user a concrete list and stop, before merging:

```markdown
- `path/to/file.py:42` — <what is wrong and why it matters>
```

That list lives in the conversation, not in `iteration.md`: the document records
what the iteration is and what was done, and a transient to-do list would
quickly go stale inside it. Compare against the goal instead — if the finding
means the goal is not actually met, tick its gap back open, and `check` will hold
the gate shut.

### 4. Second close request

The first close request that produces findings stops with the list above. When
the user asks to close again, do not trust an earlier answer: re-read the diff
and re-check each finding you reported.

- **Findings resolved** — proceed to step 5.
- **Findings still present** — the work is not finished. State which ones remain
  and ask explicitly whether to close with them outstanding. Continue only on an
  unambiguous yes for *this* set of issues, and log the decision so the record
  shows it:

  ```bash
  python3 "<skill base dir>/scripts/iterate.py" action <name> \
    "Closed with review findings outstanding after explicit user confirmation: <items>"
  ```

Do not treat silence, a repeated "close it", or an earlier approval as the
confirmation for a different set of open items.

### 5. Merge under the iteration's name

```bash
python3 "<skill base dir>/scripts/iterate.py" merge <name> \
  --subject "Merge iteration '<name>': <one-line outcome>"
```

The merge commit must carry the iteration name — that is how the change is
traced back later. Resolve conflicts in the main checkout and rerun.

### 6. Write the summary at the top of the document

Fill `## Summary` with the fields a future agent needs, then archive:

```markdown
## Summary

- **Background** — why the iteration existed
- **Purpose** — the outcome it aimed at
- **Solved** — the problem actually removed
- **Approach** — the means used, including rejected alternatives
- **Effect** — the result, with any measured or observable change
- **Commit** — <merge commit sha> and the branch `iteration/<name>`
```

```bash
python3 "<skill base dir>/scripts/iterate.py" archive <name>
```

This copies the finished document to
`.agents/iterations/<yyyymmdd>-<name>.md` on the main branch and commits it, so
the reasoning survives after the worktree is gone and the archive sorts by close
date. It refuses to overwrite an existing file for the same day and name unless
you pass `--force`.

### 7. Remove the worktree

```bash
python3 "<skill base dir>/scripts/iterate.py" remove <name>
```

## Reporting

When you open, route, or close an iteration, say the iteration name, the
worktree path, and what remains open. Never claim an iteration is closed
without a passing `check` and a recorded merge commit.
