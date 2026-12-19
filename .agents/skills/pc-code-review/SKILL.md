---
name: pc-code-review
description: >
  Review a change for high-signal defects before it merges. Use when a branch,
  worktree, or uncommitted change needs review, when a pull request must be
  audited, or when an iteration is being closed. Runs four independent review
  passes over the same diff, validates every candidate finding, and reports only
  issues that survive a confidence threshold, with the project's own `AGENTS.md`
  rules and `pc-taste` documents treated as first-class review criteria.
whenToUse: A diff needs review before merge, or an iteration is at its closing gate.
---

# PC Code Review

Review the change, not the repository. The unit of work is one diff range: what
this branch adds or alters relative to where it left the trunk.

The shape is deliberately simple: several independent reviewers over the same
diff, a validation pass over each finding, then a confidence filter. Nothing in
it depends on a particular agent runtime or hosting service — the rules live in
`AGENTS.md`, the target is a plain Git range, and the reviewers are whatever
parallel mechanism your runtime provides, or you, working alone.

Two properties keep the output useful:

- **Independence.** Reviewers do not see each other's findings, so one missed
  angle does not suppress the rest.
- **Skepticism.** A finding is a claim. It is validated against the code before
  it reaches the user, and it is dropped when it cannot be substantiated.

Commands below show `<skill base dir>`. That stands for the directory
holding this `SKILL.md`; resolve it from wherever your runtime reports the
skill's location.

## 1. Fix the range and gather context

```bash
python3 "<skill base dir>/scripts/review-context.py" [--base <ref>] [--include-worktree]
```

This prints the merge base, the commits, the changed files with line counts, and
the `AGENTS.md` files that govern each changed file. Exit `4` means there is
nothing reviewable — every changed file is binary, generated, or a lockfile — so
stop and say so rather than inventing findings.

- Default base is the first of `origin/HEAD`, `origin/main`, `origin/master`,
  `main`, `master`, `develop` that exists. Pass `--base` when the trunk differs.
- Add `--include-worktree` when the work is not committed yet. Without it you
  review only committed history, which is the wrong thing to report on.
- `--conventions <path>` adds a user-level rules file to the list, for a team
  whose shared conventions live outside the repository. Repeat it for more.
- `--format json` when you need to drive the rest programmatically.

Read the conventions list. Also list project design specifications when
`.agents/skills/pc-taste/scripts/list-tastes.py` exists, and include the Taste documents
whose scope matches the changed files (`ui` for frontend/UI changes, `feature`
for backend/service/feature changes). Both `AGENTS.md` files and matching design
specs are review criteria, not background: a diff that violates a rule they
declare is a finding.

To review a pull request that is not checked out locally, fetch it into a local
ref first and review that ref — the reviewer never needs to talk to the hosting
service:

```bash
git fetch origin pull/<n>/head:pr-<n>
python3 "<skill base dir>/scripts/review-context.py" --base origin/main --head pr-<n>
```

## 2. Decide whether to review at all

Stop early, and say why, when:

- the range is empty, or only lockfiles, vendored code, or binary assets changed
- the change is a pure revert of something already reviewed
- the user asked for a review of code that does not exist in this range

Do **not** skip a change because it looks machine-generated or trivial. That
judgement belongs after reading the diff, not before.

## 3. Run four independent reviewers

Run the four lanes concurrently if your runtime can spawn agents: a subagent
tool, a task tool, a second editor window, or a second terminal are all
equivalent here. What matters is that the four prompts share no context — a
reviewer that can see another reviewer's findings inherits its blind spots.

If your runtime cannot spawn agents, run the four lanes yourself, one after
another, finishing each before starting the next. The separation matters more
than the concurrency: audit conventions against the rule text, then re-read the
diff for defects, then for security, then for behaviour. Say in the report that
the review was single-agent.

Each reviewer starts with no context, so every prompt must carry: the repository
root, the exact diff command, the change range, the applicable `AGENTS.md` and
matching `pc-taste/tastes/*.md` paths, the never-flag list, and the output
format.

Where the runtime offers a model choice, give the mechanical lanes (conventions,
self-contained defects) the cheaper model and the security and behaviour lanes
the stronger one.

Every reviewer prompt ends with this shared block:

```text
Repository root: <root>. Review ONLY this range: <diff command>.
Changed files: <list>. Read files as needed for context, but report only issues
introduced by this range — never pre-existing ones.

Output one block per finding, nothing else:
  path:line | severity blocker|major|minor | confidence 0-100 | one-sentence claim
  evidence: the two or three lines of code that prove it
If you find nothing, output exactly: NONE

Never report: pre-existing issues; code that a linter or compiler will catch;
style preferences; missing tests or docs unless a quoted AGENTS.md rule demands
them; issues you cannot substantiate from code you actually read; issues already
silenced by an explicit ignore comment.
If you are unsure whether an issue is real, drop it. A false positive costs more
than a missed nit.
```

### Reviewer 1 — project conventions and design specifications

Read every applicable `AGENTS.md` file (only those whose directory contains the
changed file, or an ancestor of it) and every matching design specification
under `.agents/skills/pc-taste/tastes/`. Flag a violation only when you can
quote the exact rule (naming its file) and the exact line that breaks it — for
example, misplaced directories, parenthetical explanatory labels in UI copy,
hardcoded colors breaking dark mode, client-side fake pagination, or in-memory
server state violating multi-instance rules. A rule from `pkg2/AGENTS.md` does not
apply to `pkg1/`, and a `ui`-only spec does not apply to unrelated backend code.

### Reviewer 2 — defects visible in the diff

Read the diff only, without opening extra context. Flag only failures that follow
from the changed lines themselves: wrong conditionals, off-by-one bounds, missing
null/None guards on a value this diff introduces, broken imports, unreachable
branches, wrong variable reused.

### Reviewer 3 — security and data handling

Read enough surrounding code to judge. Look for injection (SQL, shell, template,
path), missing authorization checks on a new entry point, secrets or credentials
in the diff, unsafe deserialization, unbounded input or resource growth,
TOCTOU on files, SSRF, and error paths that leak internal state or swallow a
security-relevant failure.

### Reviewer 4 — behaviour and coverage

Ask what this diff could break for existing callers: changed signatures, changed
return shapes, altered defaults, new exceptions, reordered side effects,
concurrency assumptions. Check whether the changed behaviour is exercised by a
test, and whether an existing test now contradicts it.

## 4. Validate every candidate

Collect all findings, then validate each one before reporting it — with a second
agent where the runtime allows it, otherwise by re-opening the files yourself
after the review pass is finished. The validator's job is adversarial:

```text
A reviewer claims this problem in <root>:
  <claim + evidence>

Your job is to prove it wrong. Open the actual files and check:
- Does the flagged line exist at that revision and do what the claim says?
- Is the problematic path reachable, or guarded elsewhere?
- Does the relevant AGENTS.md rule or pc-taste document actually govern this file?
- Is this introduced by the reviewed range, or pre-existing?
Reply with one line: CONFIRMED or REFUTED, then one sentence of justification.
```

Reviewers 1's claims are checked against the rule text; reviewers 2–4's claims
are checked against the code. Drop every REFUTED finding without further
discussion — the validator read the code, the reviewer only glanced at it.

## 5. Filter by confidence

Keep only findings at confidence **80 or above** after validation. This threshold
is the point of the exercise: a review that reports six uncertain issues trains
the reader to ignore all six.

When two findings describe the same defect, keep the one with better evidence and
merge the rest into it. Never report the same issue twice at different lines.

## 6. Report

```markdown
## Code review — `<base>`...`<head>` (<n> files, <n> commits)

### Blocker
1. `path/to/file.py:42` — <claim>. <why it matters>
   ```
   <the lines that prove it>
   ```

### Major
...

### Minor
...

Checked for: defects, security, project conventions, behaviour and coverage.
Validated <n> candidate findings; <n> survived the confidence threshold.
```

Rules for the report:

- Cite `path:line` that exists at the reviewed revision. Never cite a line you
  did not read.
- Quote the rule when flagging a convention violation, naming the file it came
  from.
- Say plainly when nothing survived: `No issues found. Checked for defects,
  security, project conventions, and behaviour.`
- Report what you did not check. "Security reviewed by reading new call sites
  only" is more useful than implying full coverage.
- Report how the lanes were run. A single-agent review has weaker independence,
  so the confidence threshold matters more, not less — say so.

This skill reports; it does not fix. Do not edit files during a review unless the
user asks for fixes in the same turn — mixing the two makes it impossible to tell
whether a finding was real. Structural cleanup belongs to `pc-code-simplifier`,
run as its own pass before or after this one, never folded into it.

## Relationship to closing an iteration

When `pc-iterator` reaches its closing gate, run this skill over
`main...iteration/<name>` before merging. Findings go to the user as a list; the
iteration document itself does not store a review to-do list. If a finding means
a goal is not actually met, reopen that goal's gap — `iterate.py check` will hold
the gate shut until it is resolved.

## Attribution

The multi-reviewer and validation structure is adapted from an Apache-2.0
upstream project. Provenance, copyright, and the exact list of local changes are
recorded in [`NOTICE.md`](NOTICE.md); the license text is in
[`LICENSE`](LICENSE).

Provenance is a historical fact, not a runtime requirement. This skill assumes no
particular agent product, editor, or Git host — only Git, a POSIX shell, and
Python 3.
