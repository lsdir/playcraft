# Third-party notice

`pc-code-review` is adapted from Anthropic's official `code-review` plugin.

- Upstream: https://github.com/anthropics/claude-plugins-official/tree/main/plugins/code-review
- Upstream file: `commands/code-review.md`
- Upstream license: Apache License 2.0 (see `LICENSE` in this directory)
- Copyright: Anthropic, PBC

## What was kept

The structure is the upstream one: several independent reviewers over the same
diff, a validation pass over each candidate finding, a confidence threshold that
removes the uncertain ones, and an explicit list of things never to flag.

## What was changed for this project

- **Rules file.** `CLAUDE.md` became `AGENTS.md`, the convention name this
  project already uses for directory-scoped rules.
- **Review target.** GitHub pull requests became local Git ranges (`base...head`),
  including uncommitted work. Reviewing no longer requires `gh` or a hosting
  service.
- **Reviewers.** Claude Code's haiku/sonnet/opus task agents became an
  unspecified parallel mechanism: any subagent or task tool, with a documented
  single-agent fallback so the skill still works without one.
- **Context gathering.** Ad-hoc `gh` calls were replaced by
  `scripts/review-context.py`, which prints the merge base, commits, changed
  files with line counts, and the `AGENTS.md` files governing each file.
- **Comment posting.** The upstream inline-comment step (`gh pr comment`,
  `mcp__github_inline_comment__create_inline_comment`) was dropped: this skill
  reports in conversation instead of writing to a pull request.
- **Reviewer lanes.** Upstream ran two redundant convention agents and two bug
  agents; this version splits into four distinct lanes (conventions, defects in
  the diff, security and data handling, behaviour and coverage) so the
  parallelism buys coverage rather than agreement.
