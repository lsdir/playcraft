#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""List YAML frontmatter metadata from taste documents under tastes/.

Reads only the leading YAML frontmatter of each `tastes/*.md` file so callers
can choose which full taste documents to load without reading every document.

Exit codes:
  0  at least one matching taste document was listed
  1  bad usage
  2  no taste documents exist or none matched the requested scope
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

SKILL_DIR = Path(__file__).resolve().parent.parent
TASTES_DIR = SKILL_DIR / "tastes"
VALID_SCOPES = ("ui", "feature", "both")
REQUIRED_FIELDS = ("name", "scope", "appliesTo", "summary")


def strip_quotes(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
        return value[1:-1]
    return value


def parse_frontmatter(path: Path) -> dict[str, str] | None:
    """Read only the leading YAML frontmatter block from a Markdown file."""
    lines: list[str] = []
    with path.open("r", encoding="utf8") as fh:
        first = fh.readline()
        if first.strip() != "---":
            return None
        for line in fh:
            if line.strip() == "---":
                break
            lines.append(line.rstrip("\r\n"))
        else:
            return None

    data: dict[str, str] = {}
    current_key: str | None = None
    multiline_parts: list[str] = []
    multiline_style: str | None = None

    def flush() -> None:
        nonlocal current_key, multiline_parts, multiline_style
        if current_key is not None and multiline_style is not None:
            joiner = "\n" if multiline_style == "|" else " "
            data[current_key] = joiner.join(
                part.strip() for part in multiline_parts if part.strip()
            )
        current_key = None
        multiline_parts = []
        multiline_style = None

    for raw in lines:
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        if (raw.startswith(" ") or raw.startswith("\t")) and current_key is not None:
            if multiline_style is None:
                multiline_style = ">"
                existing = data.get(current_key, "")
                if existing:
                    multiline_parts.append(existing)
            multiline_parts.append(raw)
            continue

        flush()
        if ":" not in raw:
            continue
        key, _, rest = raw.partition(":")
        key = key.strip()
        rest = rest.strip()
        if not key:
            continue
        if rest in (">", ">-", "|", "|-"):
            current_key = key
            multiline_style = "|" if rest.startswith("|") else ">"
            multiline_parts = []
        else:
            current_key = key
            data[key] = strip_quotes(rest)

    flush()
    return data


def matches_scope(spec_scope: str, requested: str | None) -> bool:
    if requested is None or requested == "both":
        return True
    return spec_scope == requested or spec_scope == "both"


def collect_tastes(scope_filter: str | None) -> tuple[list[dict[str, str]], list[str]]:
    if not TASTES_DIR.is_dir():
        return [], []

    items: list[dict[str, str]] = []
    warnings: list[str] = []

    for path in sorted(TASTES_DIR.glob("*.md")):
        meta = parse_frontmatter(path)
        if meta is None:
            warnings.append(f"{path.name}: missing YAML frontmatter")
            continue

        missing = [field for field in REQUIRED_FIELDS if not meta.get(field)]
        if missing:
            warnings.append(
                f"{path.name}: missing frontmatter field(s): {', '.join(missing)}"
            )

        spec_scope = meta.get("scope", "").lower()
        if spec_scope and spec_scope not in VALID_SCOPES:
            warnings.append(
                f"{path.name}: invalid scope {spec_scope!r} (expected one of {', '.join(VALID_SCOPES)})"
            )

        if not matches_scope(spec_scope or "both", scope_filter):
            continue

        items.append(
            {
                "name": meta.get("name", path.stem),
                "title": meta.get("title", ""),
                "scope": spec_scope or "unspecified",
                "appliesTo": meta.get("appliesTo", ""),
                "summary": meta.get("summary", ""),
                "path": str(path),
            }
        )

    return items, warnings


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description="List taste document metadata from tastes/*.md."
    )
    parser.add_argument(
        "--scope",
        choices=VALID_SCOPES,
        default=None,
        help="Filter taste documents by scope (ui, feature, or both).",
    )
    parser.add_argument(
        "--format",
        choices=("text", "json"),
        default="text",
        help="Output format (default: text).",
    )
    args = parser.parse_args(argv[1:])

    items, warnings = collect_tastes(args.scope)

    for warning in warnings:
        print(f"warning: {warning}", file=sys.stderr)

    if not items:
        if args.format == "json":
            print("[]")
        else:
            scope_note = f" for scope '{args.scope}'" if args.scope else ""
            print(f"No taste documents found in {TASTES_DIR}{scope_note}.")
        return 2

    if args.format == "json":
        print(json.dumps(items, ensure_ascii=False, indent=2))
        return 0

    for item in items:
        heading = f"{item['name']} [{item['scope']}]"
        if item["title"]:
            heading += f" — {item['title']}"
        print(heading)
        if item["appliesTo"]:
            print(f"  appliesTo: {item['appliesTo']}")
        if item["summary"]:
            print(f"  summary:   {item['summary']}")
        print(f"  path:      {item['path']}")

    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
