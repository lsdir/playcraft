---
name: af-code-simplifier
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

# AF Code Simplifier

Simplification is a refactor with a hard constraint: the observable behaviour
stays identical. Every edit either makes the code easier to read or it does not
belong here.

## Two rules that override everything else

1. **Preserve functionality.** Same inputs, same outputs, same side effects, same
   errors, same ordering. If a simplification would change any of that, stop and
   report it instead of applying it.
2. **Stay inside the change.** Refine what this task touched. A file may contain
   pre-existing ugliness that has nothing to do with the current work; leave it
   alone unless the user asks for a broader pass.

## Where the standards come from

The applicable `AGENTS.md` files are the source of truth for style, naming, and
structure — the ones governing each file in the change, not a generic opinion
about how code should look. Read that chain before editing; where it is silent,
match the surrounding file exactly.

Upstream guidance in this area tends to encode one stack's preferences (module
system, arrow functions versus `function`, React component patterns). Treat that
kind of list as illustrative only. In this project, an `AGENTS.md` rule wins; a
rule you remember from somewhere else does not apply.

## Find the change set first

Work from a diff, not from memory. The scope is what actually changed:

```bash
git status --short
git diff --stat                     # unstaged
git diff --cached --stat            # staged
git diff --stat <trunk>...HEAD      # a branch, e.g. main...HEAD
```

If the project ships a change-set tool, use it instead of assembling these by
hand. If the change is not committed and not staged, list the files that were
written in this session and confirm the list before starting.

## What to improve

Read for the things a reviewer would stumble over:

- nesting that hides the main path — invert early returns to flatten it
- names that describe mechanism instead of meaning
- dead branches, unused parameters, redundant intermediate variables
- duplicated logic that has diverged only cosmetically
- comments that restate the code where the reader needed to know *why*
- multi-condition conditionals that read better as a switch or a table
- needless abstraction with a single caller and no second use in sight

Prefer explicit over clever. A dense one-liner that saves three lines and costs a
minute of reading is not a simplification.

## What not to do

- Do not restructure beyond the change's footprint.
- Do not rename public API, change signatures, or reorder exports.
- Do not reformat untouched lines; unrelated diff noise hides the real change.
- Do not delete a comment unless you are sure it says nothing useful, and never
  delete one recording a constraint, a workaround, or a reason.
- Do not merge unrelated concerns into one function to reduce the function count.
- Do not trade clarity for fewer lines: nested ternaries, chained one-liners,
  and implicit control flow are all regressions.

## Process

1. Establish the change set and read the governing `AGENTS.md` chain.
2. Read each changed file end to end, not only the changed lines — a
   simplification that ignores its callers is how behaviour changes slip in.
3. Apply one coherent simplification at a time.
4. After each, confirm the behaviour is unchanged by reasoning about the
   branches, then verify as described below.
5. Stop when the remaining problems are pre-existing or would need a behaviour
   change.

## Verify

Run the project's checks for the touched code: its tests, its type checker, its
linter. If the project has none, say so and describe what you inspected by hand
instead of claiming the work is verified.

A refactor that passes no tests is unverified, not correct.

## Report

State, briefly:

- the files touched and the shape of each simplification
- the check you ran and its result
- anything you deliberately left alone, and why
- any place where a real simplification would change behaviour — that is a
  finding for the user, not an edit

Do not describe every renamed variable. Report the changes that alter how a
reader understands the code.

## When this runs inside an iteration

`af-iterator` offers this pass while closing an iteration, before the review
step. It is optional: the pass runs only when the user asks for it, and an
iteration may close without one.

When it does run, the order matters — reviewing code that is about to be
restructured wastes the review, and restructuring code that was just reviewed
invalidates its findings. That is why the offer comes first and the pass is
recorded as an action on the iteration's document, so the record shows whether
the structure was cleaned before the merge.

## Attribution

Adapted from an Apache-2.0 upstream agent definition. Provenance, copyright, and
the list of local changes are recorded in [`NOTICE.md`](NOTICE.md); the license
text is in [`LICENSE`](LICENSE).

Provenance is a historical fact, not a runtime requirement. This skill assumes no
particular agent product, editor, or model — only Git and a POSIX shell.
