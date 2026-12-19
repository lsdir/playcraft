#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Manage goal-driven Git worktree iterations.

An iteration is a branch plus a worktree under ``.worktree/<name>/`` holding an
``iteration.md`` that records its background, goals (each with the gaps that
stand between it and done), and actions. This script owns the mechanics; the
judgement work stays with the agent.

Exit codes:
  0  success
  1  bad usage or invalid state
  3  check found open goals or gaps
"""

from __future__ import annotations

import argparse
import datetime as dt
import re
import shutil
import subprocess
import sys
from pathlib import Path

WORKTREE_DIR = ".worktree"
ARCHIVE_DIR = ".agents/iterations"
DOC_NAME = "iteration.md"
BRANCH_PREFIX = "iteration/"
ACTIONS_SOFT_LIMIT = 20

SECTION_ORDER = ["summary", "background", "goals", "actions"]
SECTION_TITLES = {
    "summary": "Summary",
    "background": "Background",
    "goals": "Goals",
    "actions": "Actions",
}

ACTION_RE = re.compile(r"^(\d+)(?:~(\d+))?\.\s+(.*)$")
ITEM_RE = re.compile(r"^(\s*)- \[( |x|X)\]\s+(.*)$")
NAME_RE = re.compile(r"^[^\s/\\~^:?*\[\].][^\s/\\~^:?*\[\]]*$")

TEMPLATE_PATH = Path(__file__).resolve().parent.parent / "templates" / DOC_NAME


class Failure(Exception):
    """A condition the caller must fix, reported without a traceback."""


def run(args: list[str], cwd: Path, check: bool = True) -> subprocess.CompletedProcess:
    result = subprocess.run(args, cwd=cwd, capture_output=True, text=True)
    if check and result.returncode != 0:
        raise Failure(f"{' '.join(args)}: {result.stderr.strip() or result.stdout.strip()}")
    return result


def repo_root(start: Path) -> Path:
    """The main worktree's root, even when called from a linked worktree.

    `rev-parse --show-toplevel` reports the worktree you are standing in, which
    would nest `.worktree/<name>` under itself. Git always lists the main
    worktree first, so that is the anchor every command should use.
    """
    result = run(["git", "worktree", "list", "--porcelain"], start)
    for line in result.stdout.splitlines():
        if line.startswith("worktree "):
            return Path(line[len("worktree ") :]).resolve()
    raise Failure("cannot determine the main worktree")


def git_exclude_file(root: Path) -> Path:
    """Path of the repository's local exclude file (shared by all worktrees)."""
    result = run(["git", "rev-parse", "--git-path", "info/exclude"], root)
    path = Path(result.stdout.strip())
    return path if path.is_absolute() else (root / path)


def ensure_excluded(root: Path, patterns: list[str]) -> list[str]:
    """Add patterns to the local exclude file; return the ones actually added.

    The document file is untracked by design. Without an exclude rule a
    `git add -A` inside the worktree would commit it onto the iteration branch,
    so every closed iteration would add an `iteration.md` at the same path and
    they would all collide on merge.

    Patterns are root-anchored (`/iteration.md`) so a nested file of the same
    name elsewhere in the tree is unaffected.
    """
    exclude = git_exclude_file(root)
    exclude.parent.mkdir(parents=True, exist_ok=True)
    existing = exclude.read_text(encoding="utf8").splitlines() if exclude.is_file() else []
    added = []
    for pattern in patterns:
        if pattern not in existing:
            existing.append(pattern)
            added.append(pattern)
    if added:
        exclude.write_text("\n".join(existing) + "\n", encoding="utf8")
    return added


def is_ignored(root: Path, path: str) -> bool:
    return run(["git", "check-ignore", "-q", path], root, check=False).returncode == 0


def worktree_path(root: Path, name: str) -> Path:
    return root / WORKTREE_DIR / name


def doc_path(root: Path, name: str) -> Path:
    return worktree_path(root, name) / DOC_NAME


def branch_name(name: str) -> str:
    return f"{BRANCH_PREFIX}{name}"


def validate_name(name: str) -> None:
    if not NAME_RE.match(name) or name in (".", ".."):
        raise Failure(
            f"invalid iteration name {name!r}: use letters, digits, '-', '_', '.'; "
            "no whitespace or slashes"
        )


def read_doc(root: Path, name: str) -> str:
    path = doc_path(root, name)
    if not path.is_file():
        raise Failure(f"no {DOC_NAME} for iteration {name!r} at {path}")
    return path.read_text(encoding="utf8")


def write_doc(root: Path, name: str, text: str) -> None:
    doc_path(root, name).write_text(text, encoding="utf8")


def split_sections(text: str) -> tuple[str, dict[str, list[str]]]:
    """Return (preamble, {lowercased heading: body lines})."""
    preamble: list[str] = []
    sections: dict[str, list[str]] = {}
    current: str | None = None
    for line in text.splitlines():
        if line.startswith("## "):
            current = line[3:].strip().lower()
            sections[current] = []
        elif current is None:
            preamble.append(line)
        else:
            sections[current].append(line)
    return "\n".join(preamble), sections


def trimmed(lines: list[str]) -> list[str]:
    """Drop blank edge lines so appended entries never float inside a section."""
    start, end = 0, len(lines)
    while start < end and not lines[start].strip():
        start += 1
    while end > start and not lines[end - 1].strip():
        end -= 1
    return lines[start:end]


def join_sections(preamble: str, sections: dict[str, list[str]]) -> str:
    """Rebuild preserving `SECTION_ORDER`, then any section the caller added."""
    parts = [preamble.rstrip("\n")]
    for key in SECTION_ORDER:
        if key in sections:
            body = "\n".join(trimmed(sections[key]))
            parts.append(f"## {SECTION_TITLES[key]}\n\n{body}".rstrip())
    for key, lines in sections.items():
        if key not in SECTION_ORDER:
            body = "\n".join(trimmed(lines))
            parts.append(f"## {key.title()}\n\n{body}".rstrip())
    return "\n\n".join(part for part in parts if part) + "\n"


def parse_goals(lines: list[str]) -> list[dict]:
    """Goals are top-level checkboxes; a gap is an indented checkbox under one.

    Returns [{"done": bool, "text": str, "gaps": [{"done": bool, "text": str}]}].
    """
    goals: list[dict] = []
    for line in lines:
        match = ITEM_RE.match(line)
        if not match:
            continue
        indent, mark, text = match.group(1), match.group(2).lower() == "x", match.group(3).strip()
        item = {"done": mark, "text": text}
        if not indent:
            goals.append({**item, "gaps": []})
        elif goals:
            goals[-1]["gaps"].append(item)
        else:
            goals.append({**item, "gaps": []})
    return goals


def render_goals(goals: list[dict]) -> list[str]:
    lines: list[str] = []
    for goal in goals:
        lines.append(f"- [{'x' if goal['done'] else ' '}] {goal['text']}")
        for gap in goal["gaps"]:
            lines.append(f"  - [{'x' if gap['done'] else ' '}] {gap['text']}")
    return lines


def action_entries(lines: list[str]) -> list[tuple[int, int, str]]:
    entries = []
    for line in lines:
        match = ACTION_RE.match(line.strip())
        if match:
            start = int(match.group(1))
            entries.append((start, int(match.group(2) or start), match.group(3).strip()))
    return entries


def counts(goals: list[dict]) -> tuple[int, int]:
    open_goals = sum(1 for goal in goals if not goal["done"])
    open_gaps = sum(1 for goal in goals for gap in goal["gaps"] if not gap["done"])
    return open_goals, open_gaps


def without_comments(lines: list[str]) -> list[str]:
    """Drop template hint comments once real content replaces them."""
    return [line for line in lines if not re.fullmatch(r"\s*<!--.*-->\s*", line)]


def render_template(values: dict[str, str]) -> str:
    """Fill the shipped template, failing loudly if it loses a placeholder."""
    try:
        template = TEMPLATE_PATH.read_text(encoding="utf8")
    except OSError as error:
        raise Failure(f"cannot read iteration template {TEMPLATE_PATH}: {error}") from error
    for key, value in values.items():
        template = template.replace("{{" + key + "}}", value)
    leftover = re.findall(r"\{\{(\w+)\}\}", template)
    if leftover:
        raise Failure(
            f"template {TEMPLATE_PATH} has unfilled placeholders: {', '.join(sorted(set(leftover)))}"
        )
    return template


def cmd_new(args: argparse.Namespace) -> int:
    validate_name(args.name)
    root = repo_root(Path.cwd())
    target = worktree_path(root, args.name)
    branch = branch_name(args.name)

    if target.exists():
        raise Failure(f"{target} already exists")
    if run(["git", "rev-parse", "--verify", branch], root, check=False).returncode == 0:
        raise Failure(f"branch {branch} already exists")

    target.parent.mkdir(parents=True, exist_ok=True)
    run(["git", "worktree", "add", "-b", branch, str(target), args.base], root)

    # Initial gaps are attached to the first goal; move them with an edit when
    # they belong to a different one.
    goals = [
        {
            "done": False,
            "text": args.goal[0],
            "gaps": [{"done": False, "text": gap} for gap in args.gap],
        }
    ]
    for goal_text in args.goal[1:]:
        goals.append({"done": False, "text": goal_text, "gaps": []})

    # Do not leave a half-created iteration behind if the document cannot be
    # rendered or written.
    try:
        doc = render_template(
            {
                "name": args.name,
                "background": args.background.strip(),
                "goals": "\n".join(render_goals(goals)),
            }
        )
        doc_path(root, args.name).write_text(doc, encoding="utf8")
    except (OSError, Failure):
        run(["git", "worktree", "remove", "--force", str(target)], root, check=False)
        run(["git", "branch", "-D", branch], root, check=False)
        raise

    ensure_excluded(root, [f"/{DOC_NAME}"])

    print(f"iteration: {args.name}")
    print(f"branch:    {branch}")
    print(f"worktree:  {target}")
    print(f"doc:       {doc_path(root, args.name)}")
    if not is_ignored(root, WORKTREE_DIR):
        print(
            f"note: {WORKTREE_DIR}/ is not git-ignored. Add it to .gitignore so the "
            "worktree directory never shows up as untracked."
        )
    return 0


def open_iterations(root: Path) -> list[str]:
    base = root / WORKTREE_DIR
    if not base.is_dir():
        return []
    return sorted(
        entry.name for entry in base.iterdir() if entry.is_dir() and (entry / DOC_NAME).is_file()
    )


def status_for(root: Path, name: str) -> tuple[int, int, int]:
    _, sections = split_sections(read_doc(root, name))
    open_goals, open_gaps = counts(parse_goals(sections.get("goals", [])))
    return open_goals, open_gaps, len(action_entries(sections.get("actions", [])))


def cmd_list(args: argparse.Namespace) -> int:
    root = repo_root(Path.cwd())
    names = open_iterations(root)
    if not names:
        print("no open iterations")
        return 0
    print(f"{'iteration':<28} {'open goals':>10} {'open gaps':>10} {'actions':>8}")
    for name in names:
        goals, gaps, actions = status_for(root, name)
        print(f"{name:<28} {goals:>10} {gaps:>10} {actions:>8}")
    return 0


def cmd_show(args: argparse.Namespace) -> int:
    root = repo_root(Path.cwd())
    _, sections = split_sections(read_doc(root, args.name))
    goals = parse_goals(sections.get("goals", []))

    print("Goals:")
    if not goals:
        print("  (empty)")
    for index, goal in enumerate(goals, start=1):
        print(f"  [{'x' if goal['done'] else ' '}] {index}. {goal['text']}")
        if not goal["gaps"]:
            print("        (no gaps recorded)")
        for gap in goal["gaps"]:
            print(f"        [{'x' if gap['done'] else ' '}] {gap['text']}")

    print(f"Actions: {len(action_entries(sections.get('actions', [])))} entries")
    print(f"Doc: {doc_path(root, args.name)}")
    return 0


def cmd_gap(args: argparse.Namespace) -> int:
    root = repo_root(Path.cwd())
    preamble, sections = split_sections(read_doc(root, args.name))
    goals = parse_goals(sections.get("goals", []))
    if not goals:
        raise Failure(f"iteration {args.name!r} has no goal to attach a gap to")
    if not 1 <= args.goal <= len(goals):
        raise Failure(f"--goal {args.goal} out of range; this iteration has {len(goals)} goal(s)")
    goals[args.goal - 1]["gaps"].append({"done": False, "text": args.text.strip()})
    sections["goals"] = render_goals(goals)
    write_doc(root, args.name, join_sections(preamble, sections))
    print(f"added gap under goal {args.goal}: {args.text.strip()}")
    return 0


def cmd_action(args: argparse.Namespace) -> int:
    root = repo_root(Path.cwd())
    preamble, sections = split_sections(read_doc(root, args.name))
    entries = action_entries(sections.get("actions", []))
    next_number = max((end for _, end, _ in entries), default=0) + 1
    stamp = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    line = f"{next_number}. {stamp} - {args.text.strip()}"
    sections["actions"] = without_comments(trimmed(sections.get("actions", []))) + [line]
    write_doc(root, args.name, join_sections(preamble, sections))

    total = len(action_entries(sections["actions"]))
    print(f"recorded action {next_number} ({total} entries)")
    if total > args.limit:
        print(
            f"warning: {total} actions exceeds the limit of {args.limit}; "
            "compress them: iterate.py compress <name> --keep 8 --summary '<main behaviours>'"
        )
    return 0


def cmd_compress(args: argparse.Namespace) -> int:
    root = repo_root(Path.cwd())
    preamble, sections = split_sections(read_doc(root, args.name))
    entries = action_entries(sections.get("actions", []))
    if args.keep < 1:
        raise Failure("--keep must be at least 1")
    if len(entries) <= args.keep:
        print(f"nothing to compress: {len(entries)} entries, keeping {args.keep}")
        return 0

    collapsed = entries[: len(entries) - args.keep]
    kept = entries[len(entries) - args.keep :]
    start = min(start for start, _, _ in collapsed)
    end = max(end for _, end, _ in collapsed)
    summary = args.summary.strip() or f"Actions {start}~{end} (summarised as a group)"

    lines = [f"{start}~{end}. {dt.datetime.now().strftime('%Y-%m-%d %H:%M')} - {summary}"]
    lines += [f"{s}. {t}" if s == e else f"{s}~{e}. {t}" for s, e, t in kept]
    sections["actions"] = lines
    write_doc(root, args.name, join_sections(preamble, sections))
    print(f"compressed actions {start}~{end} into one entry; {len(kept)} newer entries kept")
    return 0


def cmd_check(args: argparse.Namespace) -> int:
    root = repo_root(Path.cwd())
    _, sections = split_sections(read_doc(root, args.name))
    goals = parse_goals(sections.get("goals", []))
    problems: list[str] = []

    for index, goal in enumerate(goals, start=1):
        if not goal["done"]:
            problems.append(f"open goal {index}: {goal['text']}")
        for gap in goal["gaps"]:
            if not gap["done"]:
                problems.append(f"open gap (goal {index}): {gap['text']}")
    if problems:
        print(f"iteration {args.name!r} is not ready to close:", file=sys.stderr)
        for problem in problems:
            print(f"  - {problem}", file=sys.stderr)
        return 3

    total_gaps = sum(len(goal["gaps"]) for goal in goals)
    print(f"ready to close: {len(goals)} goals and {total_gaps} gaps all done")
    return 0


def require_commit_identity(root: Path) -> None:
    """Fail early when Git cannot name an author for the merge commit.

    Otherwise the merge fails with an opaque message the caller is likely to
    read as a content conflict.
    """
    if run(["git", "var", "GIT_AUTHOR_IDENT"], root, check=False).returncode != 0:
        raise Failure(
            "git has no commit identity; set user.name and user.email "
            "(git config user.name / git config user.email) and rerun"
        )


def cmd_merge(args: argparse.Namespace) -> int:
    root = repo_root(Path.cwd())
    require_commit_identity(root)
    branch = branch_name(args.name)
    if run(["git", "rev-parse", "--verify", branch], root, check=False).returncode != 0:
        raise Failure(f"branch {branch} does not exist")
    current = run(["git", "rev-parse", "--abbrev-ref", "HEAD"], root).stdout.strip()
    if current == branch:
        raise Failure(f"cannot merge {branch} into itself; run this from the main worktree")
    subject = args.subject.strip() or f"Merge iteration '{args.name}'"
    result = run(["git", "merge", "--no-ff", "-m", subject, branch], root, check=False)
    if result.returncode != 0:
        print(result.stdout, file=sys.stderr)
        print(result.stderr, file=sys.stderr)
        raise Failure(
            f"merge of {branch} failed; resolve the conflict in {root}, then rerun this command"
        )
    sha = run(["git", "rev-parse", "HEAD"], root).stdout.strip()
    print(f"merged {branch} into {current} as {sha[:12]}")
    print(sha)
    return 0


def archive_name(name: str, stamp: dt.date | None = None) -> str:
    """Archive file name: `yyyymmdd-<name>.md`, sorting by when it was closed."""
    day = (stamp or dt.date.today()).strftime("%Y%m%d")
    return f"{day}-{name}.md"


def cmd_archive(args: argparse.Namespace) -> int:
    root = repo_root(Path.cwd())
    source = doc_path(root, args.name)
    if not source.is_file():
        raise Failure(f"no {DOC_NAME} at {source}")
    target_dir = root / ARCHIVE_DIR
    target_dir.mkdir(parents=True, exist_ok=True)
    target = target_dir / archive_name(args.name)
    if target.exists() and not args.force:
        raise Failure(f"{target.relative_to(root)} already exists; pass --force to overwrite")
    shutil.copyfile(source, target)

    rel = target.relative_to(root)
    if args.commit:
        run(["git", "add", str(rel)], root)
        message = args.message or f"docs(iteration/{args.name}): record iteration summary"
        run(["git", "commit", "-m", message], root)
        print(f"archived to {rel} and committed")
    else:
        print(f"archived to {rel} (not committed)")
    return 0


def cmd_remove(args: argparse.Namespace) -> int:
    root = repo_root(Path.cwd())
    target = worktree_path(root, args.name)
    if target.exists():
        run(["git", "worktree", "remove", "--force", str(target)], root)
    if not args.keep_branch:
        run(["git", "branch", "-d", branch_name(args.name)], root, check=False)
    print(f"removed worktree {target}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="iterate.py",
        description="Manage goal-driven Git worktree iterations.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    new = sub.add_parser("new", help="create a worktree, a branch, and iteration.md")
    new.add_argument("name")
    new.add_argument("--goal", action="append", required=True, help="repeatable goal line")
    new.add_argument("--gap", action="append", default=[], help="gap, attached to the first goal")
    new.add_argument("--background", required=True)
    new.add_argument("--base", default="HEAD", help="branch or commit to start from")
    new.set_defaults(func=cmd_new)

    listing = sub.add_parser("list", help="list open iterations with open-item counts")
    listing.set_defaults(func=cmd_list)

    show = sub.add_parser("show", help="print goals with their gaps")
    show.add_argument("name")
    show.set_defaults(func=cmd_show)

    gap = sub.add_parser("gap", help="append a gap under an existing goal")
    gap.add_argument("name")
    gap.add_argument("text")
    gap.add_argument("--goal", type=int, default=1, help="1-based goal index")
    gap.set_defaults(func=cmd_gap)

    action = sub.add_parser("action", help="append one development action")
    action.add_argument("name")
    action.add_argument("text")
    action.add_argument("--limit", type=int, default=ACTIONS_SOFT_LIMIT)
    action.set_defaults(func=cmd_action)

    compress = sub.add_parser("compress", help="collapse older actions into one range entry")
    compress.add_argument("name")
    compress.add_argument("--keep", type=int, default=8)
    compress.add_argument("--summary", default="")
    compress.set_defaults(func=cmd_compress)

    check = sub.add_parser("check", help="exit 3 while goals or gaps remain open")
    check.add_argument("name")
    check.set_defaults(func=cmd_check)

    merge = sub.add_parser("merge", help="merge the iteration branch with a named commit")
    merge.add_argument("name")
    merge.add_argument("--subject", default="")
    merge.set_defaults(func=cmd_merge)

    archive = sub.add_parser(
        "archive",
        help=f"copy the doc to {ARCHIVE_DIR}/yyyymmdd-<name>.md and commit it",
    )
    archive.add_argument("name")
    archive.add_argument("--message", default="")
    archive.add_argument("--force", action="store_true", help="overwrite an existing archive file")
    archive.add_argument("--no-commit", dest="commit", action="store_false")
    archive.set_defaults(func=cmd_archive, commit=True)

    remove = sub.add_parser("remove", help="remove the worktree and the branch")
    remove.add_argument("name")
    remove.add_argument("--keep-branch", action="store_true")
    remove.set_defaults(func=cmd_remove)

    return parser


def main(argv: list[str]) -> int:
    args = build_parser().parse_args(argv[1:])
    try:
        return args.func(args)
    except Failure as error:
        print(f"error: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
