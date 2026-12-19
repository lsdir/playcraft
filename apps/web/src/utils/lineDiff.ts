export interface DiffEqualSegment {
  type: "equal";
  origStart: number;
  modStart: number;
  lines: string[];
}

export interface DiffHunk {
  type: "hunk";
  id: string;
  origStart: number;
  origEnd: number;
  modStart: number;
  modEnd: number;
  removedLines: string[];
  addedLines: string[];
}

export type DiffSegment = DiffEqualSegment | DiffHunk;

interface RawOp {
  kind: "equal" | "delete" | "insert";
  origIdx: number;
  modIdx: number;
  line: string;
}

/**
 * Compute line-level diff segments between original and modified text.
 * Trims common prefix/suffix first so LCS only runs on the changed region.
 */
export function computeLineDiff(
  original: string,
  modified: string,
): DiffSegment[] {
  const origLines = original.split("\n");
  const modLines = modified.split("\n");

  let prefix = 0;
  const minLen = Math.min(origLines.length, modLines.length);
  while (prefix < minLen && origLines[prefix] === modLines[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    origLines[origLines.length - 1 - suffix] ===
      modLines[modLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midOrig = origLines.slice(prefix, origLines.length - suffix);
  const midMod = modLines.slice(prefix, modLines.length - suffix);

  const ops: RawOp[] = [];
  for (let i = 0; i < prefix; i += 1) {
    ops.push({
      kind: "equal",
      origIdx: i,
      modIdx: i,
      line: origLines[i] ?? "",
    });
  }

  if (midOrig.length > 0 || midMod.length > 0) {
    const n = midOrig.length;
    const m = midMod.length;

    // Guard against pathological inputs; fall back to single replacement block
    if (n * m > 2_000_000) {
      for (let i = 0; i < n; i += 1) {
        ops.push({
          kind: "delete",
          origIdx: prefix + i,
          modIdx: prefix,
          line: midOrig[i] ?? "",
        });
      }
      for (let j = 0; j < m; j += 1) {
        ops.push({
          kind: "insert",
          origIdx: prefix + n,
          modIdx: prefix + j,
          line: midMod[j] ?? "",
        });
      }
    } else {
      const dp: Uint32Array[] = Array.from(
        { length: n + 1 },
        () => new Uint32Array(m + 1),
      );
      for (let i = n - 1; i >= 0; i -= 1) {
        const row = dp[i];
        const nextRow = dp[i + 1];
        if (!row || !nextRow) continue;
        for (let j = m - 1; j >= 0; j -= 1) {
          if (midOrig[i] === midMod[j]) {
            row[j] = (nextRow[j + 1] ?? 0) + 1;
          } else {
            row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
          }
        }
      }

      let i = 0;
      let j = 0;
      while (i < n && j < m) {
        if (midOrig[i] === midMod[j]) {
          ops.push({
            kind: "equal",
            origIdx: prefix + i,
            modIdx: prefix + j,
            line: midOrig[i] ?? "",
          });
          i += 1;
          j += 1;
        } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
          ops.push({
            kind: "delete",
            origIdx: prefix + i,
            modIdx: prefix + j,
            line: midOrig[i] ?? "",
          });
          i += 1;
        } else {
          ops.push({
            kind: "insert",
            origIdx: prefix + i,
            modIdx: prefix + j,
            line: midMod[j] ?? "",
          });
          j += 1;
        }
      }
      while (i < n) {
        ops.push({
          kind: "delete",
          origIdx: prefix + i,
          modIdx: prefix + j,
          line: midOrig[i] ?? "",
        });
        i += 1;
      }
      while (j < m) {
        ops.push({
          kind: "insert",
          origIdx: prefix + i,
          modIdx: prefix + j,
          line: midMod[j] ?? "",
        });
        j += 1;
      }
    }
  }

  for (let k = 0; k < suffix; k += 1) {
    const oi = origLines.length - suffix + k;
    const mi = modLines.length - suffix + k;
    ops.push({
      kind: "equal",
      origIdx: oi,
      modIdx: mi,
      line: origLines[oi] ?? "",
    });
  }

  // Group contiguous equal ops and contiguous delete/insert ops into hunks
  const segments: DiffSegment[] = [];
  let idx = 0;
  let hunkSeq = 0;

  while (idx < ops.length) {
    const current = ops[idx];
    if (!current) break;

    if (current.kind === "equal") {
      const origStart = current.origIdx;
      const modStart = current.modIdx;
      const lines: string[] = [];
      while (idx < ops.length && ops[idx]?.kind === "equal") {
        lines.push(ops[idx]?.line ?? "");
        idx += 1;
      }
      segments.push({ type: "equal", origStart, modStart, lines });
      continue;
    }

    const origStart = current.origIdx;
    const modStart = current.modIdx;
    let origEnd = origStart;
    let modEnd = modStart;
    const removedLines: string[] = [];
    const addedLines: string[] = [];

    while (idx < ops.length && ops[idx]?.kind !== "equal") {
      const op = ops[idx];
      if (!op) break;
      if (op.kind === "delete") {
        removedLines.push(op.line);
        origEnd = op.origIdx + 1;
      } else {
        addedLines.push(op.line);
        modEnd = op.modIdx + 1;
      }
      idx += 1;
    }

    hunkSeq += 1;
    segments.push({
      type: "hunk",
      id: `hunk-${hunkSeq}-${origStart}-${modStart}`,
      origStart,
      origEnd,
      modStart,
      modEnd,
      removedLines,
      addedLines,
    });
  }

  return segments;
}

export function acceptDiffHunk(original: string, hunk: DiffHunk): string {
  const lines = original.split("\n");
  lines.splice(
    hunk.origStart,
    hunk.origEnd - hunk.origStart,
    ...hunk.addedLines,
  );
  return lines.join("\n");
}

export function rejectDiffHunk(modified: string, hunk: DiffHunk): string {
  const lines = modified.split("\n");
  lines.splice(
    hunk.modStart,
    hunk.modEnd - hunk.modStart,
    ...hunk.removedLines,
  );
  return lines.join("\n");
}
