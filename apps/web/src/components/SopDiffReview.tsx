import { CheckOutlined, CloseOutlined } from "@ant-design/icons";
import { Button, Space, Typography, theme } from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../preferences/I18nContext.tsx";
import { useThemeMode } from "../preferences/ThemeContext.tsx";
import { type DiffHunk, computeLineDiff } from "../utils/lineDiff.ts";
import { EDITOR_SURFACE } from "../utils/monacoTheme.ts";

const { Text } = Typography;

export interface SopDiffReviewProps {
  original: string;
  modified: string;
  height?: number | string;
  fontFamily?: string;
  scrollToLine?: { line: number; seq: number } | null;
  onAcceptHunk: (hunk: DiffHunk) => void;
  onRejectHunk: (hunk: DiffHunk) => void;
}

export function SopDiffReview({
  original,
  modified,
  height = 540,
  fontFamily,
  scrollToLine,
  onAcceptHunk,
  onRejectHunk,
}: SopDiffReviewProps) {
  const { t } = useI18n();
  const { mode } = useThemeMode();
  const { token } = theme.useToken();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hoveredHunkId, setHoveredHunkId] = useState<string | null>(null);

  useEffect(() => {
    if (!scrollToLine || !containerRef.current) return;
    const target = containerRef.current.querySelector<HTMLElement>(
      `[data-orig-line="${scrollToLine.line}"]`,
    );
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [scrollToLine]);

  const segments = useMemo(
    () => computeLineDiff(original, modified),
    [original, modified],
  );

  const isDark = mode === "dark";
  const surface = isDark ? EDITOR_SURFACE.dark : EDITOR_SURFACE.light;
  const removedBg = isDark
    ? "rgba(255, 77, 79, 0.16)"
    : "rgba(255, 77, 79, 0.08)";
  const addedBg = isDark
    ? "rgba(82, 196, 26, 0.16)"
    : "rgba(82, 196, 26, 0.10)";

  let hunkIndex = 0;

  return (
    <div
      ref={containerRef}
      style={{
        height,
        overflowY: "auto",
        background: surface.canvas,
        padding: "12px 0",
        fontFamily,
        fontSize: 13,
        lineHeight: "22px",
        color: token.colorText,
      }}
    >
      {segments.map((segment) => {
        if (segment.type === "equal") {
          return (
            <div key={`eq-${segment.origStart}-${segment.modStart}`}>
              {segment.lines.map((line, i) => (
                <div
                  key={`eq-line-${segment.origStart + i}`}
                  data-orig-line={segment.origStart + i + 1}
                  style={{
                    display: "flex",
                    padding: "0 20px 0 0",
                    minHeight: 22,
                  }}
                >
                  <span
                    style={{
                      width: 48,
                      flexShrink: 0,
                      textAlign: "right",
                      paddingRight: 12,
                      color: surface.lineNumber,
                      fontSize: 12,
                      userSelect: "none",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {segment.origStart + i + 1}
                  </span>
                  <span
                    style={{
                      flex: 1,
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                    }}
                  >
                    {line || " "}
                  </span>
                </div>
              ))}
            </div>
          );
        }

        hunkIndex += 1;
        const currentHunkNumber = hunkIndex;

        const isHovered = segment.id === hoveredHunkId;

        return (
          <div
            key={segment.id}
            data-orig-line={segment.origStart + 1}
            onMouseEnter={() => setHoveredHunkId(segment.id)}
            onMouseLeave={() => setHoveredHunkId(null)}
            style={{
              margin: "8px 16px",
              borderRadius: token.borderRadius,
              border: `1px solid ${
                isHovered ? token.colorBorder : token.colorBorderSecondary
              }`,
              boxShadow: isHovered ? token.boxShadowTertiary : "none",
              overflow: "hidden",
              background: token.colorBgContainer,
              transition: "border-color 0.18s ease, box-shadow 0.18s ease",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "4px 12px",
                background: token.colorFillAlter,
                borderBottom: `1px solid ${token.colorBorderSecondary}`,
              }}
            >
              <Space size={8}>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  #{currentHunkNumber}
                </Text>
                {segment.removedLines.length > 0 && (
                  <Text
                    style={{
                      fontSize: 12,
                      color: token.colorError,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    -{segment.removedLines.length}
                  </Text>
                )}
                {segment.addedLines.length > 0 && (
                  <Text
                    style={{
                      fontSize: 12,
                      color: token.colorSuccess,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    +{segment.addedLines.length}
                  </Text>
                )}
              </Space>

              <Space size={6}>
                <Button
                  size="small"
                  type="text"
                  icon={<CloseOutlined />}
                  onClick={() => onRejectHunk(segment)}
                >
                  {t("playbooks.sop.hunkReject")}
                </Button>
                <Button
                  size="small"
                  color="primary"
                  variant="filled"
                  icon={<CheckOutlined />}
                  onClick={() => onAcceptHunk(segment)}
                >
                  {t("playbooks.sop.hunkAccept")}
                </Button>
              </Space>
            </div>

            {segment.removedLines.map((line, i) => (
              <div
                key={`${segment.id}-del-${i}`}
                style={{
                  display: "flex",
                  background: removedBg,
                  padding: "0 16px 0 0",
                  minHeight: 24,
                }}
              >
                <span
                  style={{
                    width: 28,
                    flexShrink: 0,
                    textAlign: "center",
                    color: token.colorError,
                    userSelect: "none",
                    fontWeight: 600,
                  }}
                >
                  -
                </span>
                <span
                  style={{
                    flex: 1,
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                    color: token.colorTextSecondary,
                    textDecoration: "line-through",
                    textDecorationColor: isDark
                      ? "rgba(255, 120, 117, 0.45)"
                      : "rgba(255, 77, 79, 0.35)",
                  }}
                >
                  {line || " "}
                </span>
              </div>
            ))}

            {segment.addedLines.map((line, i) => (
              <div
                key={`${segment.id}-add-${i}`}
                style={{
                  display: "flex",
                  background: addedBg,
                  padding: "0 16px 0 0",
                  minHeight: 24,
                }}
              >
                <span
                  style={{
                    width: 28,
                    flexShrink: 0,
                    textAlign: "center",
                    color: token.colorSuccess,
                    userSelect: "none",
                    fontWeight: 600,
                  }}
                >
                  +
                </span>
                <span
                  style={{
                    flex: 1,
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                >
                  {line || " "}
                </span>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
