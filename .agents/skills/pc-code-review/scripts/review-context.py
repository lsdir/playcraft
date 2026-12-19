#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Gather everything a code review needs for one change range.

Prints the commit range, the changed files with their diff stats, and the
`AGENTS.md` files that govern each one, so a reviewer does not have to discover
that context with a dozen ad-hoc commands.

Exit codes:
  0  context gathered, there is something to review
  1  bad usage or unusable repository state
  4  the range is empty or holds nothing reviewable
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

CONVENTION_NAME = "AGENTS.md"
BASE_CANDIDATES = ["origin/HEAD", "origin/main", "origin/master", "main", "master", "develop"]
SKIP_SUFFIXES = {
    ".lock", ".min.js", ".min.css", ".map", ".snap", ".svg", ".png", ".jpg", ".jpeg",
    ".gif", ".ico", ".pdf", ".zip", ".gz", ".woff", ".woff2", ".ttf", ".eot", ".pyc",
}
SKIP_NAMES = {"package-lock.json", "pnpm-lock.yaml", "yarn.lock", "poetry.lock", "Cargo.lock"}
SKIP_SEGMENTS = {"node_modules", "dist", "build", "target", "vendor", "__pycache__", ".git"}


class Failure(Exception):
    """A condition the caller must fix, reported without a traceback."""


def git(args: list[str], cwd: Path, check: bool = True) -> subprocess.CompletedProcess:
    result = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True)
    if check and result.returncode != 0:
        raise Failure(f"git {' '.join(args)}: {result.stderr.strip() or result.stdout.strip()}")
    return result


def repo_root(start: Path) -> Path:
    return Path(git(["rev-parse", "--show-toplevel"], start).stdout.strip()).resolve()


def resolve_base(root: Path, explicit: str | None) -> tuple[str, str]:
    """Return (ref, why) for the comparison base."""
    if explicit:
        if git(["rev-parse", "--verify", f"{explicit}^{{commit}}"], root, check=False).returncode != 0:
            raise Failure(f"base ref {explicit!r} does not resolve to a commit")
        return explicit, "given on the command line"
    for candidate in BASE_CANDIDATES:
        probe = git(["rev-parse", "--verify", f"{candidate}^{{commit}}"], root, check=False)
        if probe.returncode == 0:
            return candidate, "first existing candidate"
    raise Failure(
        "cannot pick a base branch automatically; pass --base <ref> "
        f"(tried: {', '.join(BASE_CANDIDATES)})"
    )


def conventions_for(path: str, root: Path) -> list[str]:
    """AGENTS.md files governing `path`, outermost first."""
    found: list[str] = []
    current = (root / path).parent
    while True:
        candidate = current / CONVENTION_NAME
        if candidate.is_file():
            found.append(str(candidate.relative_to(root)))
        if current == root or current.parent == current:
            break
        current = current.parent
    return list(reversed(found))


def user_conventions(extra: list[str] | None = None) -> list[str]:
    """User-level instruction files the reviewer should also honour.

    Kept deliberately product-neutral: one conventional location plus whatever
    the caller passes with `--conventions`. Nothing here assumes a specific
    agent runtime.
    """
    candidates: list[Path] = []
    agents_home = os.environ.get("AGENTS_HOME")
    if agents_home:
        candidates.append(Path(agents_home).expanduser() / CONVENTION_NAME)
    candidates.append(Path.home() / ".agents" / CONVENTION_NAME)
    candidates.extend(Path(item).expanduser() for item in (extra or []))

    found: list[str] = []
    for candidate in candidates:
        if candidate.is_file() and str(candidate) not in found:
            found.append(str(candidate))
    return found


def is_skippable(path: str) -> bool:
    parts = Path(path).parts
    if any(part in SKIP_SEGMENTS for part in parts):
        return True
    if Path(path).name in SKIP_NAMES:
        return True
    return Path(path).suffix in SKIP_SUFFIXES


def changed_files(root: Path, merge_base: str, head: str, include_worktree: bool) -> list[dict]:
    """Files touched by the range, with status and line counts."""
    # With `-z`, each record is `added<TAB>removed<TAB>path<NUL>`; `--no-renames`
    # keeps a rename from appearing as an empty delete/add pair.
    files: dict[str, dict] = {}

    def ingest(diff_args: list[str], staged: bool) -> None:
        output = git(["diff", "--numstat", "-z", "--no-renames", *diff_args], root).stdout
        for record in output.split("\0"):
            if not record:
                continue
            added, removed, path = record.split("\t", 2)
            entry = files.setdefault(
                path,
                {"path": path, "added": 0, "removed": 0, "binary": added == "-", "staged": False},
            )
            entry["staged"] = entry["staged"] or staged
            if added != "-":
                entry["added"] = (entry["added"] or 0) + int(added)
                entry["removed"] = (entry["removed"] or 0) + int(removed)

    ingest([f"{merge_base}...{head}"], staged=False)
    if include_worktree:
        ingest(["HEAD"], staged=True)
        untracked = git(["ls-files", "--others", "--exclude-standard", "-z"], root).stdout
        for path in untracked.split("\0"):
            if not path:
                continue
            entry = files.setdefault(
                path,
                {"path": path, "added": 0, "removed": 0, "binary": False, "staged": True},
            )
            entry["status"] = "?"
            entry["untracked"] = True
            try:
                entry["added"] = len(
                    (root / path).read_text(encoding="utf8", errors="replace").splitlines()
                )
            except OSError:
                entry["binary"] = True

    statuses = git(["diff", "--name-status", "--no-renames", f"{merge_base}...{head}"], root).stdout
    for line in statuses.splitlines():
        parts = line.split("\t")
        if len(parts) >= 2 and parts[1] in files:
            files[parts[1]]["status"] = parts[0][:1]
    for entry in files.values():
        entry.setdefault("status", "M")
        entry["skippable"] = is_skippable(entry["path"])
    return sorted(files.values(), key=lambda item: item["path"])


def require_history(root: Path, head: str) -> None:
    """A review range needs at least one commit to diff against."""
    if git(["rev-parse", "--verify", f"{head}^{{commit}}"], root, check=False).returncode != 0:
        raise Failure(
            f"{head} does not resolve to a commit: this repository has no history yet. "
            "Make an initial commit before reviewing; `--include-worktree` needs a "
            "commit to compare against too."
        )


def build_report(
    root: Path,
    base: str,
    base_reason: str,
    head: str,
    include_worktree: bool,
    extra_conventions: list[str],
) -> dict:
    require_history(root, head)
    merge_base = git(["merge-base", base, head], root).stdout.strip()
    commits = [
        line
        for line in git(["log", "--format=%h %s", f"{merge_base}..{head}"], root).stdout.splitlines()
        if line.strip()
    ]
    files = changed_files(root, merge_base, head, include_worktree)
    reviewable = [entry for entry in files if not entry["skippable"]]
    return {
        "repo": str(root),
        "base": base,
        "base_reason": base_reason,
        "head": head,
        "merge_base": merge_base,
        "commit_count": len(commits),
        "commits": commits,
        "files": files,
        "reviewable": [entry["path"] for entry in reviewable],
        "skipped": [entry["path"] for entry in files if entry["skippable"]],
        "conventions": {
            entry["path"]: conventions_for(entry["path"], root) for entry in reviewable
        },
        "global_conventions": user_conventions(extra_conventions),
        "include_worktree": include_worktree,
        "diff_command": f"git diff {merge_base}...{head}" + (" plus `git diff HEAD`" if include_worktree else ""),
    }


def render_text(report: dict) -> str:
    lines: list[str] = []
    lines.append(f"repo:       {report['repo']}")
    lines.append(f"base:       {report['base']} ({report['base_reason']})")
    lines.append(f"head:       {report['head']}")
    lines.append(f"merge base: {report['merge_base']}")
    lines.append(f"commits:    {report['commit_count']}")
    for commit in report["commits"]:
        lines.append(f"  {commit}")
    lines.append("")
    lines.append(f"diff: {report['diff_command']}")
    lines.append("")
    lines.append(f"changed files ({len(report['files'])}), reviewable {len(report['reviewable'])}:")
    for entry in report["files"]:
        counts = "bin" if entry["binary"] else f"+{entry['added']}/-{entry['removed']}"
        mark = "  (skipped)" if entry["skippable"] else ""
        label = "??" if entry.get("untracked") else entry["status"]
        lines.append(f"  {label} {entry['path']}  {counts}{mark}")
    if report["skipped"]:
        lines.append("")
        lines.append("skipped as generated or binary:")
        for path in report["skipped"]:
            lines.append(f"  {path}")
    lines.append("")
    lines.append("conventions per file:")
    seen: set[str] = set()
    for path, files in report["conventions"].items():
        if not files:
            lines.append(f"  {path}: none")
            continue
        for convention in files:
            if convention not in seen:
                lines.append(f"  {convention}  (governs: {path})")
                seen.add(convention)
    if report["global_conventions"]:
        lines.append("")
        lines.append("user-level instructions:")
        for path in report["global_conventions"]:
            lines.append(f"  {path}")
    return "\n".join(lines) + "\n"


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        prog="review-context.py",
        description="Gather the context a code review needs for one change range.",
    )
    parser.add_argument("--base", help="ref to compare against; auto-detected when omitted")
    parser.add_argument("--head", default="HEAD", help="ref being reviewed (default: HEAD)")
    parser.add_argument(
        "--include-worktree",
        action="store_true",
        help="also count uncommitted changes as part of the review",
    )
    parser.add_argument(
        "--conventions",
        action="append",
        default=[],
        metavar="PATH",
        help="extra user-level instruction file to list (repeatable)",
    )
    parser.add_argument("--format", choices=["text", "json"], default="text")
    args = parser.parse_args(argv[1:])

    try:
        root = repo_root(Path.cwd())
        require_history(root, args.head)
        base, reason = resolve_base(root, args.base)
        report = build_report(
            root, base, reason, args.head, args.include_worktree, args.conventions
        )
    except Failure as error:
        print(f"error: {error}", file=sys.stderr)
        return 1

    if args.format == "json":
        print(json.dumps(report, indent=2))
    else:
        print(render_text(report), end="")

    if not report["reviewable"]:
        print(
            "nothing reviewable in this range: every changed file is binary, generated, "
            "or a lockfile",
            file=sys.stderr,
        )
        return 4
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
