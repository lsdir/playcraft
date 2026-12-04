---
name: af-git
description: >
  Write, amend, and check commits so the history stays readable and machine
  usable. Use whenever a change is about to be committed, when a commit message
  needs fixing, or when deciding how to split work into commits. Covers the
  message format, what belongs in one commit, the pre-commit read of the diff,
  and the rules for amending history that has already been shared.
whenToUse: A change is about to be committed, amended, or its history reviewed.
---

# AF Git

A commit is read far more often than it is written — in `git log`, in blame, in
a changelog, and by whoever is asking why this line changed. The convention
exists to make those reads cheap, not to satisfy a formatter.

## Message format

```
<type>[(scope)][!]: <description>

[body]

[footer(s)]
```

This is [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).
Following it means tooling can derive a changelog or a semantic version from the
history without guessing.

## Types

| Type | Use for | Version effect |
|---|---|---|
| `feat` | a new capability | MINOR |
| `fix` | a bug fix | PATCH |
| `perf` | a change made for speed, behaviour otherwise same | PATCH |
| `refactor` | restructuring with no behaviour change | none |
| `docs` | documentation only | none |
| `test` | tests only | none |
| `style` | formatting, whitespace, no behaviour change | none |
| `build` | build system or dependencies | none |
| `ci` | CI configuration | none |
| `chore` | maintenance that fits nowhere above | none |
| `revert` | undoing an earlier commit | none |

Choose the type by what the change *does*, not by which file it touched. A bug
fixed in the docs generator is still `fix`.

## Scope

Optional, and omitted rather than invented. When present it names the section of
the codebase: `fix(parser):`, `feat(api):`. Lower-case, no spaces, stable over
time — a scope that changes shape breaks every filter built on it.

## Rules for the description

- **Imperative mood.** `add retry`, not `added` or `adds`. It reads as the action
  the commit performs.
- **Lower-case first letter.** `fix: handle empty input`, not `fix: Handle ...`.
- **No trailing full stop.**
- **Whole header at or below 72 characters.** That is the width of
  `git log --oneline` on a split terminal; past it the summary is truncated.

## Body and footers

The body explains *why*. The diff already says what changed, so restating the
file names adds nothing. Leave one blank line after the header, wrap prose at 72
columns, and keep paragraphs short.

Footers use the Git trailer form — `Token: value` or `Token #value` — one blank
line after the body:

```
Refs: #142
Co-authored-by: A. Person <a@example.com>
```

## Breaking changes

Mark the break in one of two ways, or both:

- append `!` after the type or scope: `feat(api)!: drop cursor pagination`
- add a footer: `BREAKING CHANGE: cursors are replaced by offsets`

Any type may be breaking — `refactor!:` is valid. The footer must be upper-case
`BREAKING CHANGE:` (or the synonymous `BREAKING-CHANGE:`); lower-case reads as
ordinary body text and tooling will miss it.

## One commit, one change

A commit is the smallest unit that can be reverted on its own. If a change mixes
a refactor with a behaviour change, reverting the bug takes the refactor with it,
and bisecting lands on a commit that is not really one thing.

Practical consequences:

- Do not bundle unrelated fixes. Commit them separately, even in the same session.
- Put a pure rename or move in its own commit; the diff is then readable.
- A commit that only updates a dependency should not also change source.
- Never commit a half-finished state to a shared branch. Local commits can be
  whatever you like; history that others pull cannot.

## Before committing

1. Read what you are about to commit: `git diff --cached`. Not the working tree —
   the index, which is what the commit will contain.
2. Stage deliberately. Prefer `git add -p` or explicit paths over `git add -A`,
   which sweeps in editor droppings, local config, and scratch files.
3. Check for secrets, credentials, generated artifacts, and debug leftovers.
   `.env`, keys, and build output do not belong in history — a commit is not a
   place where anything can be taken back.
4. Run the project's checks for the code you touched.
5. Write the message, then check it (below).

## Amending and rewriting

- `git commit --amend` is for a commit **that has not been pushed**. Fixing the
  message or adding a forgotten file is normal there.
- Never rewrite shared history. If a pushed commit is wrong, a new commit that
  corrects it is the honest record; a force-push erases what others may already
  have built on.
- Collapse a sequence of fixups with an interactive rebase **before** pushing,
  not after.

## Check the message

The script validates the format and reports every violation with its line number:

```bash
python3 "<skill base dir>/scripts/commit-lint.py" --message "feat(api): add pagination"
python3 "<skill base dir>/scripts/commit-lint.py" --file .git/COMMIT_EDITMSG
```

Exit `0` accepts. Exit `1` rejects and lists what to fix. Merge commits and
`fixup!` / `squash!` / `amend!` subjects are skipped, because Git generates them
or they are explicitly not final. Add a project-specific type with
`--allow-type wip` when the team has one.

To make it a gate, install it as a `commit-msg` hook:

```sh
lint="$(git rev-parse --show-toplevel)/.agents/skills/af-git/scripts/commit-lint.py"
printf '#!/bin/sh\nexec python3 "%s" --file "$1"\n' "$lint" > .git/hooks/commit-msg
chmod +x .git/hooks/commit-msg
```

Hooks are local and untracked, so each clone installs its own. Say so when you
add one; do not assume a teammate has it.

## When a commit needs to be split

If the message needs "and", the commit is probably two. Stage by hunk
(`git add -p`), commit the first part, then the second. Doing this before
committing is cheap; doing it after means rewriting history.
