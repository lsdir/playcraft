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

An `AGENTS.md` file records what a directory is for and how it is laid out. It
is a contract between the people who own that directory and any agent working
in it. Two things follow: work inside the directory must satisfy it, and the
file itself is not yours to edit.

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

The two things an `AGENTS.md` records are the module's purpose and its directory
layout, with each directory's role. Both answer placement questions, so use them
actively rather than as background.

Before adding a file, moving one, or introducing a new subdirectory, state where
it goes and why that directory's recorded role covers it. If a directory is
described narrowly, a new file that does not fit that description belongs
somewhere else even when it is convenient to put it there.

When nothing in the chain settles placement, say what is ambiguous and ask.
Installing a new directory is a structural decision, not a formatting one: it
changes the layout the file documents, so it needs the same care as a rule
change. Do not invent a directory because an existing one is a poor fit.

Do not silently restructure a directory that already has one. Avoid renames,
splits, and wholesale relocations unless the task asks for them; a local change
should stay local.

If the chain leaves gaps that block correct work - a missing entry for a
directory you must add files to - report the gap rather than guessing what the
owner would have written.

## Protect `AGENTS.md`

Only a human engineer may approve a change to `AGENTS.md`. The agent never edits
it, creates it, renames it, or deletes it on its own, and never treats a task
instruction such as "update the docs" or "fix the conventions" as blanket
approval.

When a convention change is genuinely needed, prepare it as a proposal:

1. Name the exact file and the exact lines that change.
2. Show the diff.
3. Give the reason the existing text is wrong or incomplete.
4. State what the change would allow or forbid that it does not today.

Then stop and wait for explicit approval of that specific diff. Approval for one
file or one edit does not extend to the rest of the tree, to later edits, or to
related files. After approval, apply exactly what was approved.

Creating an `AGENTS.md` where none exists follows the same gate: propose the
file, the sections it will contain, and why that directory needs one.

## Keep the report honest

When a task finishes, state which conventions were applied and where the chain
was silent. Report a placement decision you made on your own. Report any point
where you had to ask, and what the answer was.

Do not claim compliance you did not check. Reading a chain costs little;
asserting that a change satisfies one you never opened is the failure this
skill exists to prevent.

## Sections an `AGENTS.md` should contain

This file is read at the start of every task, so its length is a cost every agent
pays. Keep it short enough to be worth reading. Two sections are required; add
others only when they change a decision.

```markdown
# <directory or module name>

## Purpose

What this module or directory is responsible for, where its boundary lies, and
what explicitly does not belong in it.

## Layout

- `src/` - what lives here
- `src/parser/` - what lives here
- `tests/` - what lives here, and whether tests sit here or beside their sources
```

Record **directories, not files**. A file explains itself: its name, its header,
and its contents are one read away, and listing it charges every future reader for
information that was already available. A directory is the level that is genuinely
not self-evident — why it exists, what belongs in it, and what must not.

Write each entry so it answers "would a new file go here?". A bare list of
directory names does not.
