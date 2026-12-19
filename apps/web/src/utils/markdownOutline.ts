export interface MarkdownHeading {
  id: string;
  level: number;
  text: string;
  /** 1-based line number in the markdown document */
  line: number;
}

/**
 * Extract ATX markdown headings (# .. ####) while ignoring fenced code blocks.
 */
export function extractMarkdownOutline(markdown: string): MarkdownHeading[] {
  const lines = markdown.split("\n");
  const headings: MarkdownHeading[] = [];
  let inCodeFence = false;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();
    if (/^```/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    const match = /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(trimmed);
    if (!match) continue;
    const hashes = match[1];
    const title = match[2];
    if (!hashes || !title) continue;

    headings.push({
      id: `heading-${i + 1}-${hashes.length}`,
      level: hashes.length,
      text: title,
      line: i + 1,
    });
  }

  return headings;
}

/**
 * Find the active heading whose line is closest at or above the current cursor line.
 */
export function findActiveHeadingId(
  headings: MarkdownHeading[],
  cursorLine: number,
): string | null {
  let active: string | null = null;
  for (const h of headings) {
    if (h.line <= cursorLine) {
      active = h.id;
    } else {
      break;
    }
  }
  return active ?? headings[0]?.id ?? null;
}
