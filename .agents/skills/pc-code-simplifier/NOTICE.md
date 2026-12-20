# Third-party notice

`pc-code-simplifier` is adapted from Anthropic's `code-simplifier` plugin.

- Upstream: https://github.com/anthropics/claude-plugins-official/tree/main/plugins/code-simplifier
- Upstream file: `agents/code-simplifier.md`
- Upstream license: Apache License 2.0 (see `LICENSE` in this directory)
- Copyright: Anthropic, PBC

## What was kept

The five guiding principles survive intact: preserve functionality, apply
project standards, enhance clarity, maintain balance, and focus scope. So does
the emphasis on explicit code over clever compactness, and the warning against
nested ternaries and dense one-liners.

## What was changed for this project

- **Definition type.** An agent definition became a skill: the frontmatter now
  carries `name`, `description`, and `whenToUse` instead of `model: opus`. Which
  model runs it is the caller's decision, not the document's.
- **Standards source.** `CLAUDE.md` became the applicable `AGENTS.md` chain,
  resolved per file rather than read once from the repository root.
- **Stack-specific rules removed.** The upstream list assumed a JavaScript and
  React codebase (ES modules, `function` over arrow functions, React `Props`
  types). That list is now described as illustrative; the governing `AGENTS.md`
  decides, and the surrounding file decides where the rules are silent.
- **Autonomy narrowed.** Upstream instructs the agent to refine code
  immediately and without being asked. Here it runs on request or when a
  workflow invokes it, because silent edits are hard to review and hard to
  attribute.
- **Change set made explicit.** The scope is now a Git diff rather than "recently
  modified", so what counts as recently modified is observable instead of
  remembered.
- **Verification and reporting added.** The upstream definition had neither: it
  ended at "document only significant changes". This version requires running the
  project's checks and reporting what was left alone and why.
