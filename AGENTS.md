# agentic-function

## Purpose

Portable agent skills that encode how work is done here: reading directory
conventions, running a development iteration, reviewing a change, simplifying
code before it merges.

A skill is a procedure an agent follows, not a library it calls. This repository
holds no runtime, no importable package, and no product code — a change that
needs a dependency, a build step, or a published package belongs elsewhere.

## Layout

- `.agents/skills/` — skills, one directory per skill. The only place they live.
- Root holds repository furniture only: this file, ignore rules, scratch notes.
  Nothing that a directory below could own belongs there.

## Skill conventions

- Skills are discovered one level below `.agents/skills`; a nested `SKILL.md` is
  invisible to the loader.
- The directory name is the skill name: kebab-case, `af-` prefix for project
  skills.
- Frontmatter: `name`, `description` (the trigger), `whenToUse`.
- Body in English, imperative, addressed to the agent that follows it.
- No vendor coupling: never name an agent product, editor, model, or Git host as
  a requirement. Describe the capability and provide a fallback.

## Scripts

Python 3 standard library only, or POSIX `sh`. Fail with an actionable message
and distinct exit codes. Do not write a script for what a two-line shell command
already does.

## Adapted third-party work

Keep the upstream license verbatim as `<name>/LICENSE`, and record upstream
location, copyright, and local changes in `<name>/NOTICE.md`. Provenance is
history, never a runtime requirement.

## Verification

There is no test suite: exercise the change. Run the script against a scratch
repository, cover at least one failure path, and report what you ran.
