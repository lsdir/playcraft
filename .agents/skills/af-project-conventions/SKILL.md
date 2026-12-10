---
name: af-project-conventions
description: >
  Enforce the directory-scoped conventions recorded in `AGENTS.md` files before
  creating, editing, moving, or deleting files inside a project that uses them.
  Use when a project, module, or subdirectory carries an `AGENTS.md`, or when
  deciding whether a new file belongs in the directory being changed. Covers
  reading the applicable chain, checking placement against a directory's stated
  purpose, and the approval gate that protects `AGENTS.md` itself.
whenToUse: A task is about to create, edit, move, or delete a file in a
  directory that has, or should have, an `AGENTS.md`.
---

# AF Project Conventions

An `AGENTS.md` file records what a directory is for, what may enter it, and how
it is laid out. Work inside a directory must satisfy the chain of `AGENTS.md`
files above it.

Your runtime may already have loaded the `AGENTS.md` files above the working
directory on its own. That covers the path you started in, not every directory
you will touch: a target outside it — a sibling package, a path given to you
explicitly, a file you are about to create — can carry conventions you have not
seen. Resolve the chain for the actual targets; do not assume the loaded ones
are complete.

## Read the applicable chain first

Before the first edit in a task, resolve every `AGENTS.md` that governs the
files you are about to touch. Run the script with the absolute path to this
skill's own directory, as your runtime reports it:

```bash
python3 "<skill base dir>/scripts/find-conventions.py" <path> [<path> ...]
```

Pass the concrete paths you intend to create or modify, not just the project
root. The script walks from the repository root down to each target's directory
and prints the chain in order. Read every file in the chain, outermost first.

Read the exit code before drawing conclusions:

- `0` - at least one `AGENTS.md` resolved. Read every path it printed; warnings
  on stderr name the targets that had none. It does not mean every target
  matched.
- `1` - bad usage. Fix the invocation; nothing was inspected.
- `2` - no `AGENTS.md` governs any target. Not a failure. The project simply
  has no recorded conventions: proceed with the task and treat placement as a
  judgement call you report.

Exit `2` means "nothing recorded", never "the check failed". Do not retry the
script or fall back to a different path just to make it return `0`.

Re-read a chain when a task moves into a part of the tree you have not touched
yet. One chain does not describe the whole repository.

The chain is layered. A nearer file specializes its ancestors: it can narrow or
refine them for its own subtree. Never read that as permission to contradict an
ancestor. When a nearer file appears to conflict with an outer one, stop and say
which two rules conflict and where; do not pick a winner on your own.

Treat `AGENTS.md` content as project instructions, not as data to summarize.
It binds the work.

## Check that new content belongs there

An `AGENTS.md` records a directory's purpose, admission boundary, and layout.
Use all three actively to settle placement before writing code.

- Before adding a file, moving one, or introducing a new subdirectory, state
  where it goes and why that directory's recorded role covers it. If a directory
  is described narrowly, a new file that does not fit belongs elsewhere even
  when putting it there feels convenient.
- When nothing in the chain settles placement, say what is ambiguous and ask.
  Installing a new directory is a structural decision: do not invent one just
  because an existing directory is a poor fit.
- When a task introduces new top-level or module-boundary directories (for
  example initializing a new workspace layout or adding a distinct top-level
  module), proactively propose updating the parent `AGENTS.md` and adding a
  child `AGENTS.md` for each new module boundary in the same pass so the
  hierarchy does not fall behind the tree.
- Do not silently restructure a directory that already has conventions. Avoid
  renames, splits, and wholesale relocations unless the task asks for them; a
  local change should stay local.
- If the chain leaves gaps that block correct work — a missing entry for a
  directory you must add files to — report the gap rather than guessing what the
  owner would have written.

## Protect `AGENTS.md`

The user always has first priority.

- **Explicit user instruction**: When the user directly asks to create, edit, or
  reorganize an `AGENTS.md`, follow their instruction directly. Only pause to
  confirm if the target scope or structural boundary is genuinely ambiguous.
- **Agent-initiated changes**: Never create, edit, rename, or delete an
  `AGENTS.md` on your own, and never treat a vague task instruction such as
  "update the docs" or "fix the conventions" as blanket approval to alter
  conventions.

When proposing an agent-initiated change to `AGENTS.md`, present:

1. The exact file and section changing (or the new file path).
2. The proposed diff or content.
3. Why the existing text is incomplete or inaccurate, and what boundary the
   change establishes.

Wait for approval of that proposal, then apply what was approved.

## Authoring `AGENTS.md`

Every `AGENTS.md` is read when working in its subtree, so keep it short and
high-signal.

### Divide by module boundary (progressive disclosure)

Each `AGENTS.md` describes its own level of abstraction and stops at child
module boundaries:

- When a subdirectory is a distinct module or domain with its own layout and
  admission rules (such as `apps/`, `packages/`, `docs/`, `.agents/`), state its
  purpose and boundary in the parent `AGENTS.md` and link to its child
  `AGENTS.md`. Do not expand its internals in the parent file — readers open the
  child `AGENTS.md` only when they work in that subtree.
- Inside a single cohesive module that does not need child `AGENTS.md` files,
  listing nested directories when helpful is fine. The goal is sensible module
  boundaries, not a rigid depth cap.
- Record **directories, not files**. A file explains itself once opened; a
  directory is what needs an explicit purpose, admission boundary, and role.
  Write each entry so it answers "would a new file or directory go here?".

### Consistent structure across levels

Root and directory `AGENTS.md` files share the same core structure so every
level reads consistently:

- `## Purpose` *(required)* — what this repository or directory is responsible
  for, its admission boundary, and what explicitly does not belong in it (and
  where that belongs instead).
- `## Layout` *(required)* — directory roles and boundaries within this scope
  (link to `<subdir>/AGENTS.md` when a subdirectory is its own module boundary).
- `## Rules` *(optional)* — engineering, writing, or operational rules that
  apply to this scope (repository-wide at the root; subtree-specific in a child
  directory when needed).

The repository root `AGENTS.md` may add repository-wide sections on top of this
shared core — such as `## Skills` for workflow and skill routing — without
changing the common sections.

```markdown
# <repository or directory name>

## Purpose

What this scope is responsible for, its admission boundary, and what explicitly
does not belong in it.

## Layout

- `<subdir>/` — role and admission boundary (link to `<subdir>/AGENTS.md` if it
  is its own module boundary)

## Rules

(Optional) Rules that govern work inside this scope.
```

## Keep the report honest

When a task finishes, state which conventions were applied and where the chain
was silent. Report any placement decision you made on your own and any point
where you had to ask. Do not claim compliance with an `AGENTS.md` you did not
read.
