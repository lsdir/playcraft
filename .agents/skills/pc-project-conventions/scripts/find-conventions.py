#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Resolve the AGENTS.md chain that governs one or more paths.

Walks from each path's directory up to the enclosing Git root (or the
filesystem root when there is no repository) and prints every AGENTS.md
it finds, outermost first.

Exit codes:
  0  at least one path resolved to a convention file; paths that found none
     are reported as warnings on stderr
  1  bad usage
  2  no AGENTS.md found for any path
"""

from __future__ import annotations

import os
import subprocess
import sys

CONVENTION_NAME = "AGENTS.md"


def git_root(start: str) -> str | None:
    """Return the enclosing Git worktree root, or None."""
    try:
        out = subprocess.run(
            ["git", "-C", start, "rev-parse", "--show-toplevel"],
            capture_output=True,
            text=True,
            timeout=10,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if out.returncode != 0:
        return None
    root = out.stdout.strip()
    return root or None


def ancestors(directory: str, stop: str | None) -> list[str]:
    """Directories from `stop` down to `directory`, inclusive.

    Both ends are resolved through symlinks. `git rev-parse --show-toplevel`
    reports the real path, so comparing it against an unresolved path would
    fail the containment check and walk past the repository boundary.
    """
    directory = os.path.realpath(directory)
    stop = os.path.realpath(stop) if stop else os.path.abspath(os.sep)

    if os.path.commonpath([directory, stop]) != stop:
        # The path sits outside the Git root; fall back to walking all the way up.
        stop = os.path.abspath(os.sep)

    chain = []
    cursor = directory
    while True:
        chain.append(cursor)
        if cursor == stop or cursor == os.path.dirname(cursor):
            break
        cursor = os.path.dirname(cursor)
    return list(reversed(chain))


def base_directory(target: str) -> str:
    """Directory that governs `target`, even when the target does not exist yet.

    A path that does not exist is treated as a file being created, so its
    parent directory owns it. Missing parents walk up to the nearest existing
    ancestor, which lets the chain be resolved before the directory is made.
    Symlinks are resolved so the result matches what Git reports.
    """
    path = os.path.realpath(target)
    if os.path.isdir(path):
        return path
    if os.path.exists(path):
        return os.path.dirname(path)

    parent = os.path.dirname(path)
    while parent != os.path.dirname(parent) and not os.path.exists(parent):
        parent = os.path.dirname(parent)
    return parent if os.path.isdir(parent) else os.path.dirname(path)


def display_path(target: str, root: str | None) -> str:
    """Path relative to the repository root, or absolute when there is none."""
    absolute = os.path.realpath(target)
    if root and os.path.commonpath([absolute, root]) == root:
        return os.path.relpath(absolute, root)
    return absolute


def resolve(target: str) -> tuple[list[tuple[str, str]], str | None, str | None]:
    """Return ([(dir, file)], git root, error message)."""
    directory = base_directory(target)

    root = git_root(directory)
    found = []
    for candidate in ancestors(directory, root):
        path = os.path.join(candidate, CONVENTION_NAME)
        if os.path.isfile(path):
            found.append((candidate, path))

    error = None
    if not found and os.path.isdir(directory):
        scope = root or os.sep
        error = f"{directory}: no {CONVENTION_NAME} between {scope} and here"
    return found, root, error


def main(argv: list[str]) -> int:
    targets = argv[1:]
    if not targets:
        print(f"usage: {os.path.basename(argv[0])} <path> [<path> ...]", file=sys.stderr)
        return 1
    if any(target in ("-h", "--help") for target in targets):
        print(f"usage: {os.path.basename(argv[0])} <path> [<path> ...]")
        print()
        print(f"Print every {CONVENTION_NAME} governing each path, outermost first.")
        print("A path that does not exist is treated as a file about to be created.")
        return 0

    seen: dict[str, list[str]] = {}
    errors: list[str] = []

    for target in targets:
        chain, root, error = resolve(target)
        if error:
            errors.append(error)
        for _, path in chain:
            seen.setdefault(path, []).append(display_path(target, root))

    if not seen:
        for message in errors:
            print(message, file=sys.stderr)
        return 2

    # Outermost first, so the reader meets ancestors before specializations.
    for path in sorted(seen, key=lambda p: (p.count(os.sep), p)):
        governed = ", ".join(sorted(set(seen[path])))
        print(f"{path}  (governs: {governed})")

    for message in errors:
        print(f"warning: {message}", file=sys.stderr)

    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
