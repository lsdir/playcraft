#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Validate a commit message against this project's commit conventions.

Accepts a message file (as Git hands one to a `commit-msg` hook), a message on
the command line, or a message on stdin. Prints every violation with its line
number so the author can fix them in one pass.

Exit codes:
  0  the message is valid, or was skipped as a merge/fixup/squash commit
  1  the message violates the convention
  2  bad usage
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

TYPES = [
    "build",
    "chore",
    "ci",
    "docs",
    "feat",
    "fix",
    "perf",
    "refactor",
    "revert",
    "style",
    "test",
]

HEADER_MAX = 72
LINE_MAX = 72

#: Subjects Git generates itself, or marks as not yet final.
BYPASS_PREFIXES = ("Merge ", 'Revert "', "fixup! ", "squash! ", "amend! ")

HEADER_RE = re.compile(
    r"^(?P<type>[a-zA-Z]+)"
    r"(?:\((?P<scope>[^()\s]+)\))?"
    r"(?P<breaking>!)?"
    r": (?P<description>.+)$"
)
SCOPE_RE = re.compile(r"^[a-z0-9][a-z0-9._/-]*$")
FOOTER_RE = re.compile(r"^(?P<token>[A-Za-z][A-Za-z0-9-]*)(?:: | #)")
BREAKING_RE = re.compile(r"^BREAKING[ -]CHANGE: ")
#: Any casing, so a mis-cased breaking footer is reported instead of read as body.
BREAKING_ANY_RE = re.compile(r"^breaking[ -]change: ", re.IGNORECASE)
SCISSORS_RE = re.compile(r"^# -+ >8 -+$")


class Unusable(Exception):
    """The message could not be read at all."""


def strip_comments(lines: list[str]) -> list[str]:
    """Drop Git's comment lines and anything below the scissors line."""
    kept: list[str] = []
    for line in lines:
        if SCISSORS_RE.match(line):
            break
        if line.startswith("#"):
            continue
        kept.append(line)
    return kept


def trim_blank_edges(lines: list[str]) -> list[str]:
    start, end = 0, len(lines)
    while start < end and not lines[start].strip():
        start += 1
    while end > start and not lines[end - 1].strip():
        end -= 1
    return lines[start:end]


def is_footer_start(line: str) -> bool:
    return bool(FOOTER_RE.match(line) or BREAKING_ANY_RE.match(line))


def check_header(header: str, allowed_types: list[str]) -> list[str]:
    problems: list[str] = []
    match = HEADER_RE.match(header)
    if not match:
        return [
            "line 1: header must look like `type(scope)!: description` — a type, an "
            "optional scope in parentheses, an optional `!`, then ': '"
        ]

    commit_type = match.group("type")
    scope = match.group("scope")
    description = match.group("description")

    if commit_type.lower() not in allowed_types:
        problems.append(
            f"line 1: unknown type {commit_type!r}; use one of " + ", ".join(allowed_types)
        )
    if commit_type != commit_type.lower():
        problems.append(f"line 1: type {commit_type!r} must be lower-case")
    if scope is not None and not SCOPE_RE.match(scope):
        problems.append(
            f"line 1: scope {scope!r} must be lower-case, with no spaces or parentheses"
        )
    if description != description.strip():
        problems.append("line 1: description has leading or trailing whitespace")
    if description[:1].isupper():
        problems.append(
            "line 1: description must start lower-case and read as an imperative, "
            "as in `add retry to the client`"
        )
    if description.endswith("."):
        problems.append("line 1: description must not end with a full stop")
    return problems


def validate(text: str, allowed_types: list[str]) -> list[str]:
    """Return every violation; empty when the message conforms."""
    lines = trim_blank_edges(strip_comments(text.splitlines()))
    if not lines:
        return ["the message is empty"]

    header = lines[0]
    if header.startswith(BYPASS_PREFIXES):
        return []

    problems = check_header(header, allowed_types)
    if len(header) > HEADER_MAX:
        problems.append(
            f"line 1: header is {len(header)} characters; keep it at or below "
            f"{HEADER_MAX} so it stays readable in `git log --oneline`"
        )

    rest = lines[1:]

    # Anything after the header must be separated from it by a blank line.
    if rest and rest[0].strip():
        problems.append("line 2: leave one blank line between the header and the body")

    # The footer block starts at the first footer-shaped line; everything before
    # it is body, everything after is footer or a footer continuation.
    footer_index = next(
        (index for index, line in enumerate(rest) if is_footer_start(line)), len(rest)
    )
    body = [(index + 2, line) for index, line in enumerate(rest[:footer_index]) if line.strip()]
    footers = [
        (index + 2, line)
        for index, line in enumerate(rest[footer_index:], start=footer_index)
        if line.strip()
    ]

    for number, line in body:
        if len(line) > LINE_MAX:
            problems.append(
                f"line {number}: line is {len(line)} characters; wrap prose at {LINE_MAX}"
            )

    if body and footers and footer_index > 0 and rest[footer_index - 1].strip():
        problems.append(
            f"line {footers[0][0]}: leave one blank line between the body and the footers"
        )

    for number, line in footers:
        if BREAKING_ANY_RE.match(line) and not BREAKING_RE.match(line):
            problems.append(
                f"line {number}: the breaking-change footer must be upper case: "
                "`BREAKING CHANGE:` or `BREAKING-CHANGE:`"
            )
        if len(line) > LINE_MAX:
            problems.append(
                f"line {number}: line is {len(line)} characters; wrap prose at {LINE_MAX}"
            )

    return problems


def read_message(args: argparse.Namespace) -> str:
    if args.message is not None:
        return args.message
    if args.file is not None:
        try:
            return Path(args.file).read_text(encoding="utf8", errors="replace")
        except OSError as error:
            raise Unusable(f"cannot read {args.file}: {error}") from error
    if sys.stdin.isatty():
        raise Unusable("no message given; pass --file, --message, or pipe one on stdin")
    return sys.stdin.read()


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        prog="commit-lint.py",
        description="Validate a commit message against the project's conventions.",
    )
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--file", metavar="PATH", help="read the message from this file")
    source.add_argument("--message", metavar="TEXT", help="validate this text directly")
    parser.add_argument(
        "--allow-type",
        action="append",
        default=[],
        metavar="TYPE",
        help="extra type to accept (repeatable); defaults to " + ", ".join(TYPES),
    )
    args = parser.parse_args(argv[1:])

    try:
        text = read_message(args)
    except Unusable as error:
        print(f"error: {error}", file=sys.stderr)
        return 2

    allowed = list(dict.fromkeys(TYPES + [item.lower() for item in args.allow_type]))
    problems = validate(text, allowed)

    if problems:
        print("commit message does not follow the convention:", file=sys.stderr)
        for problem in problems:
            print(f"  - {problem}", file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
