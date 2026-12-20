import { Empty, Typography, theme } from "antd";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { CODE_FONT_FAMILY } from "../utils/monacoTheme.ts";

const { Text } = Typography;

export interface SopMarkdownPreviewProps {
  content: string;
  variant?: "document" | "compact";
  scrollToLine?: { line: number; seq: number } | null;
  scrollContainerRef?: RefObject<HTMLDivElement | null>;
  onScroll?: (el: HTMLDivElement) => void;
}

type TableAlign = "left" | "center" | "right";

type MdBlock =
  | { type: "heading"; level: number; text: string; line: number }
  | { type: "code"; lang: string; code: string; line: number }
  | {
      type: "table";
      headers: string[];
      alignments: TableAlign[];
      rows: string[][];
      line: number;
    }
  | { type: "ul"; items: string[]; line: number }
  | { type: "ol"; items: string[]; line: number }
  | { type: "quote"; lines: string[]; line: number }
  | { type: "hr"; line: number }
  | { type: "paragraph"; text: string; line: number };

function splitTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";
  for (let idx = 0; idx < trimmed.length; idx += 1) {
    const ch = trimmed[idx];
    if (ch === "\\" && trimmed[idx + 1] === "|") {
      current += "|";
      idx += 1;
    } else if (ch === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseTableAlignments(line: string): TableAlign[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes("|") && !/^:?-{3,}:?$/.test(trimmed)) return null;
  const cells = splitTableCells(trimmed);
  if (cells.length === 0) return null;
  const alignments: TableAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{1,}:?$/.test(cell)) return null;
    const startsColon = cell.startsWith(":");
    const endsColon = cell.endsWith(":");
    if (startsColon && endsColon) alignments.push("center");
    else if (endsColon) alignments.push("right");
    else alignments.push("left");
  }
  return alignments;
}

function isTableStart(lines: string[], idx: number): boolean {
  const head = (lines[idx] ?? "").trim();
  const sep = (lines[idx + 1] ?? "").trim();
  if (!head || !sep || !head.includes("|")) return false;
  const alignments = parseTableAlignments(sep);
  if (!alignments) return false;
  const headers = splitTableCells(head);
  return headers.length === alignments.length;
}

function parseMarkdownBlocks(markdown: string): MdBlock[] {
  const lines = markdown.split("\n");
  const blocks: MdBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = /^```(\w*)/.exec(trimmed);
    if (fenceMatch) {
      const startLine = i + 1;
      const lang = fenceMatch[1] ?? "";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[i] ?? "");
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({
        type: "code",
        lang,
        code: codeLines.join("\n"),
        line: startLine,
      });
      continue;
    }

    // Heading (# .. ####)
    const headingMatch = /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(trimmed);
    if (headingMatch?.[1] && headingMatch[2]) {
      blocks.push({
        type: "heading",
        level: headingMatch[1].length,
        text: headingMatch[2],
        line: i + 1,
      });
      i += 1;
      continue;
    }

    // GFM Table (header row + separator row + 0+ body rows)
    if (isTableStart(lines, i)) {
      const startLine = i + 1;
      const headers = splitTableCells(lines[i] ?? "");
      const alignments = parseTableAlignments(lines[i + 1] ?? "") ?? [];
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const rowLine = (lines[i] ?? "").trim();
        if (!rowLine || !rowLine.includes("|")) break;
        const cells = splitTableCells(rowLine);
        while (cells.length < headers.length) cells.push("");
        rows.push(cells.slice(0, headers.length));
        i += 1;
      }
      blocks.push({
        type: "table",
        headers,
        alignments,
        rows,
        line: startLine,
      });
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: "hr", line: i + 1 });
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const startLine = i + 1;
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith(">")) {
        quoteLines.push((lines[i] ?? "").trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "quote", lines: quoteLines, line: startLine });
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const startLine = i + 1;
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test((lines[i] ?? "").trim())) {
        items.push((lines[i] ?? "").trim().replace(/^[-*+]\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "ul", items, line: startLine });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const startLine = i + 1;
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? "").trim())) {
        items.push((lines[i] ?? "").trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "ol", items, line: startLine });
      continue;
    }

    // Paragraph (merge consecutive plain lines)
    const startLine = i + 1;
    const paraLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const next = (lines[i] ?? "").trim();
      if (
        !next ||
        /^#{1,4}\s+/.test(next) ||
        /^```/.test(next) ||
        /^[-*+]\s+/.test(next) ||
        /^\d+\.\s+/.test(next) ||
        next.startsWith(">") ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(next) ||
        isTableStart(lines, i)
      ) {
        break;
      }
      paraLines.push(next);
      i += 1;
    }
    blocks.push({
      type: "paragraph",
      text: paraLines.join(" "),
      line: startLine,
    });
  }

  return blocks;
}

function renderInlineMarkdown(
  text: string,
  codeBg: string,
  codeBorder: string,
): ReactNode[] {
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  const parts = text.split(pattern);
  let offset = 0;
  return parts.map((part) => {
    const key = `${offset}-${part.length}`;
    offset += part.length;
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={key}
          style={{
            fontFamily: CODE_FONT_FAMILY,
            fontSize: "0.9em",
            padding: "1px 5px",
            borderRadius: 4,
            background: codeBg,
            border: `1px solid ${codeBorder}`,
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <em key={key}>{part.slice(1, -1)}</em>;
    }
    return <span key={key}>{part}</span>;
  });
}

export function SopMarkdownPreview({
  content,
  variant = "document",
  scrollToLine,
  scrollContainerRef,
  onScroll,
}: SopMarkdownPreviewProps) {
  const { token } = theme.useToken();
  const isCompact = variant === "compact";
  const internalRef = useRef<HTMLDivElement | null>(null);
  const containerRef = scrollContainerRef ?? internalRef;

  const blocks = useMemo(() => parseMarkdownBlocks(content), [content]);

  useEffect(() => {
    const el = scrollContainerRef?.current ?? internalRef.current;
    if (!scrollToLine || !el) return;
    const target = el.querySelector<HTMLElement>(
      `[data-md-line="${scrollToLine.line}"]`,
    );
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [scrollToLine, scrollContainerRef]);

  if (!content.trim()) {
    if (isCompact) return null;
    return (
      <div
        style={{
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
      </div>
    );
  }

  const contentNodes = blocks.map((block, blockIdx) => {
    const key = `${block.type}-${block.line}`;
    const isFirst = blockIdx === 0;
    const isLast = blockIdx === blocks.length - 1;
    if (block.type === "heading") {
      const sizeMap: Record<number, number> = isCompact
        ? { 1: 15, 2: 14, 3: 13.5, 4: 13 }
        : { 1: 22, 2: 17, 3: 15, 4: 14 };
      const topGap = isCompact ? 10 : block.level <= 2 ? 22 : 14;
      return (
        <div
          key={key}
          data-md-line={block.line}
          style={{
            fontSize: sizeMap[block.level] ?? (isCompact ? 13 : 14),
            fontWeight: 600,
            lineHeight: 1.4,
            marginTop: isFirst ? 0 : topGap,
            marginBottom: isCompact ? 4 : 10,
            paddingBottom: !isCompact && block.level <= 2 ? 6 : 0,
            borderBottom:
              !isCompact && block.level <= 2
                ? `1px solid ${token.colorBorderSecondary}`
                : undefined,
            color: token.colorText,
            scrollMarginTop: 16,
          }}
        >
          {renderInlineMarkdown(
            block.text,
            token.colorFillTertiary,
            token.colorBorderSecondary,
          )}
        </div>
      );
    }

    if (block.type === "table") {
      return (
        <div
          key={key}
          style={{
            margin: isCompact
              ? isLast
                ? "6px 0 0"
                : "6px 0 8px"
              : "12px 0 16px",
            overflowX: "auto",
            borderRadius: token.borderRadiusSM,
            border: `1px solid ${token.colorBorderSecondary}`,
          }}
        >
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              fontSize: isCompact ? 12 : 13,
              lineHeight: 1.5,
            }}
          >
            <thead>
              <tr style={{ background: token.colorFillAlter }}>
                {block.headers.map((header, colIdx) => (
                  <th
                    key={`${block.line}-th-${colIdx}-${header.slice(0, 10)}`}
                    style={{
                      padding: isCompact ? "5px 8px" : "8px 12px",
                      fontWeight: 600,
                      textAlign: block.alignments[colIdx] ?? "left",
                      color: token.colorText,
                      borderBottom: `1px solid ${token.colorBorderSecondary}`,
                      borderRight:
                        colIdx < block.headers.length - 1
                          ? `1px solid ${token.colorBorderSecondary}`
                          : undefined,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {renderInlineMarkdown(
                      header,
                      token.colorFillTertiary,
                      token.colorBorderSecondary,
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIdx) => (
                <tr key={`${block.line}-tr-${rowIdx}`}>
                  {row.map((cell, colIdx) => (
                    <td
                      key={`${block.line}-td-${rowIdx}-${colIdx}`}
                      style={{
                        padding: isCompact ? "5px 8px" : "7px 12px",
                        textAlign: block.alignments[colIdx] ?? "left",
                        color: token.colorText,
                        borderBottom:
                          rowIdx < block.rows.length - 1
                            ? `1px solid ${token.colorBorderSecondary}`
                            : undefined,
                        borderRight:
                          colIdx < row.length - 1
                            ? `1px solid ${token.colorBorderSecondary}`
                            : undefined,
                        verticalAlign: "top",
                      }}
                    >
                      {renderInlineMarkdown(
                        cell,
                        token.colorFillTertiary,
                        token.colorBorderSecondary,
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    if (block.type === "code") {
      return (
        <pre
          key={key}
          style={{
            margin: isCompact ? (isLast ? "6px 0 0" : "6px 0 8px") : "12px 0",
            padding: isCompact ? "8px 10px" : "12px 16px",
            borderRadius: token.borderRadius,
            background: isCompact
              ? token.colorBgContainer
              : token.colorFillAlter,
            border: `1px solid ${token.colorBorderSecondary}`,
            fontFamily: CODE_FONT_FAMILY,
            fontSize: isCompact ? 12 : 12.5,
            lineHeight: 1.55,
            overflowX: "auto",
          }}
        >
          <code>{block.code}</code>
        </pre>
      );
    }

    if (block.type === "ul") {
      return (
        <ul
          key={key}
          style={{
            margin: isCompact
              ? isLast
                ? "4px 0 0"
                : "4px 0 8px"
              : "8px 0 12px",
            paddingLeft: isCompact ? 18 : 20,
            display: "flex",
            flexDirection: "column",
            gap: isCompact ? 3 : 4,
          }}
        >
          {block.items.map((item, idx) => (
            <li key={`${block.line}-ul-${idx}-${item.slice(0, 12)}`}>
              {renderInlineMarkdown(
                item,
                token.colorFillTertiary,
                token.colorBorderSecondary,
              )}
            </li>
          ))}
        </ul>
      );
    }

    if (block.type === "ol") {
      return (
        <ol
          key={key}
          style={{
            margin: isCompact
              ? isLast
                ? "4px 0 0"
                : "4px 0 8px"
              : "8px 0 12px",
            paddingLeft: isCompact ? 18 : 20,
            display: "flex",
            flexDirection: "column",
            gap: isCompact ? 3 : 4,
          }}
        >
          {block.items.map((item, idx) => (
            <li key={`${block.line}-ol-${idx}-${item.slice(0, 12)}`}>
              {renderInlineMarkdown(
                item,
                token.colorFillTertiary,
                token.colorBorderSecondary,
              )}
            </li>
          ))}
        </ol>
      );
    }

    if (block.type === "quote") {
      return (
        <blockquote
          key={key}
          style={{
            margin: isCompact ? (isLast ? "6px 0 0" : "6px 0 8px") : "12px 0",
            padding: isCompact ? "5px 10px" : "8px 14px",
            borderLeft: `3px solid ${token.colorPrimaryBorder}`,
            background: isCompact
              ? token.colorBgContainer
              : token.colorFillAlter,
            borderRadius: `0 ${token.borderRadiusSM}px ${token.borderRadiusSM}px 0`,
            color: token.colorTextSecondary,
          }}
        >
          {block.lines.map((line, idx) => (
            <div key={`${block.line}-q-${idx}-${line.slice(0, 10)}`}>
              {renderInlineMarkdown(
                line,
                token.colorFillTertiary,
                token.colorBorderSecondary,
              )}
            </div>
          ))}
        </blockquote>
      );
    }

    if (block.type === "hr") {
      return (
        <hr
          key={key}
          style={{
            border: "none",
            borderTop: `1px solid ${token.colorBorderSecondary}`,
            margin: isCompact ? "10px 0" : "16px 0",
          }}
        />
      );
    }

    return (
      <p
        key={key}
        style={{
          margin: isCompact
            ? isFirst && isLast
              ? 0
              : isFirst
                ? "0 0 6px"
                : isLast
                  ? "4px 0 0"
                  : "4px 0 6px"
            : "6px 0 10px",
        }}
      >
        <Text style={isCompact ? { fontSize: 13, lineHeight: 1.6 } : undefined}>
          {renderInlineMarkdown(
            block.text,
            token.colorFillTertiary,
            token.colorBorderSecondary,
          )}
        </Text>
      </p>
    );
  });

  if (isCompact) {
    return (
      <div
        style={{
          color: token.colorText,
          fontSize: 13,
          lineHeight: 1.6,
          whiteSpace: "normal",
          wordBreak: "break-word",
        }}
      >
        {contentNodes}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onScroll={(e) => onScroll?.(e.currentTarget)}
      style={{
        height: "100%",
        overflowY: "auto",
        padding: "24px 32px",
        background: token.colorBgContainer,
        color: token.colorText,
        fontSize: 14,
        lineHeight: 1.75,
      }}
    >
      <div style={{ maxWidth: 820 }}>{contentNodes}</div>
    </div>
  );
}
