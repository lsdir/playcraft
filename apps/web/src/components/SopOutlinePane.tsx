import { MenuFoldOutlined, UnorderedListOutlined } from "@ant-design/icons";
import { Button, Card, Space, theme } from "antd";
import { useState } from "react";
import { useI18n } from "../preferences/I18nContext.tsx";
import type { MarkdownHeading } from "../utils/markdownOutline.ts";

export interface SopOutlinePaneProps {
  headings: MarkdownHeading[];
  activeHeadingId: string | null;
  width?: number;
  onSelectHeading: (heading: MarkdownHeading) => void;
  onClose: () => void;
}

function splitHeadingNumber(text: string): {
  prefix: string | null;
  title: string;
} {
  const match = /^(\d+(?:\.\d+)*\.?)\s+(.+)$/.exec(text);
  if (!match || !match[1] || !match[2]) {
    return { prefix: null, title: text };
  }
  return { prefix: match[1], title: match[2] };
}

export function SopOutlinePane({
  headings,
  activeHeadingId,
  width = 224,
  onSelectHeading,
  onClose,
}: SopOutlinePaneProps) {
  const { t } = useI18n();
  const { token } = theme.useToken();
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const minLevel =
    headings.length > 0 ? Math.min(...headings.map((h) => h.level)) : 1;

  return (
    <Card
      title={
        <Space size={6}>
          <UnorderedListOutlined
            style={{ fontSize: 13, color: token.colorTextSecondary }}
          />
          <span>{t("playbooks.sop.outlineTitle")}</span>
        </Space>
      }
      extra={
        <Button
          type="text"
          size="small"
          icon={<MenuFoldOutlined />}
          onClick={onClose}
        />
      }
      style={{
        width,
        flexShrink: 0,
        height: "100%",
        display: "flex",
        flexDirection: "column",
        borderRadius: token.borderRadiusLG,
      }}
      styles={{
        header: { minHeight: 48, padding: "0 16px", flexShrink: 0 },
        body: {
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: "12px 12px 12px 14px",
        },
      }}
    >
      {headings.length > 0 && (
        <nav
          aria-label={t("playbooks.sop.outlineTitle")}
          style={{
            position: "relative",
            borderLeft: `1px solid ${token.colorBorderSecondary}`,
          }}
        >
          {headings.map((heading, idx) => {
            const isActive = heading.id === activeHeadingId;
            const isHovered = heading.id === hoveredId;
            const depth = Math.max(0, heading.level - minLevel);
            const isTopLevel = depth === 0;
            const { prefix, title } = splitHeadingNumber(heading.text);

            return (
              <button
                key={heading.id}
                type="button"
                onClick={() => onSelectHeading(heading)}
                onMouseEnter={() => setHoveredId(heading.id)}
                onMouseLeave={() => setHoveredId(null)}
                style={{
                  position: "relative",
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  textAlign: "left",
                  border: "none",
                  cursor: "pointer",
                  padding: `${isTopLevel ? 6 : 5}px 8px ${isTopLevel ? 6 : 5}px ${12 + depth * 14}px`,
                  marginTop: isTopLevel && idx > 0 ? 4 : 1,
                  borderRadius: `0 ${token.borderRadiusSM}px ${token.borderRadiusSM}px 0`,
                  background: isActive
                    ? token.colorPrimaryBg
                    : isHovered
                      ? token.colorFillTertiary
                      : "transparent",
                  color: isActive
                    ? token.colorPrimary
                    : isTopLevel
                      ? token.colorText
                      : token.colorTextSecondary,
                  fontWeight: isActive ? 600 : isTopLevel ? 500 : 400,
                  fontSize: isTopLevel ? 13 : 12,
                  lineHeight: "18px",
                  transition: "background 0.15s ease, color 0.15s ease",
                }}
              >
                {/* Active left rail indicator */}
                <span
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    left: -1,
                    top: 5,
                    bottom: 5,
                    width: 2,
                    borderRadius: 1,
                    background: isActive ? token.colorPrimary : "transparent",
                    transition: "background 0.18s ease",
                  }}
                />
                {prefix && (
                  <span
                    style={{
                      flexShrink: 0,
                      fontVariantNumeric: "tabular-nums",
                      color: isActive
                        ? token.colorPrimary
                        : token.colorTextTertiary,
                      fontWeight: isActive ? 600 : 400,
                      fontSize: isTopLevel ? 12 : 11,
                    }}
                  >
                    {prefix}
                  </span>
                )}
                <span
                  style={{
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {title}
                </span>
              </button>
            );
          })}
        </nav>
      )}
    </Card>
  );
}
