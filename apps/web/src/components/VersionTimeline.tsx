import { ConfigProvider, Empty, Timeline, Typography, theme } from "antd";
import type { TimelineItemProps } from "antd";
import { type ReactNode, useEffect, useState } from "react";
import { CODE_FONT_FAMILY } from "../utils/monacoTheme.ts";

const { Text } = Typography;

const VERSION_TIMELINE_CSS = `
.pc-version-timeline.ant-timeline.ant-timeline-label .ant-timeline-item-label {
  inset-block-start: -5px;
  width: 56px;
}
.pc-version-timeline.ant-timeline.ant-timeline-label .ant-timeline-item-head {
  inset-inline-start: 72px;
  margin-inline-start: -5px;
}
.pc-version-timeline.ant-timeline.ant-timeline-label .ant-timeline-item-tail {
  inset-inline-start: 72px;
  transform: translateX(-50%);
}
.pc-version-timeline.ant-timeline.ant-timeline-label .ant-timeline-item-left .ant-timeline-item-content {
  inset-block-start: -5px;
  inset-inline-start: 88px;
  margin-inline-start: 0;
  width: calc(100% - 88px);
}
`;

function ensureVersionTimelineStyle(): void {
  if (typeof document === "undefined") return;
  let style = document.querySelector<HTMLStyleElement>(
    "style[data-pc-version-timeline]",
  );
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("data-pc-version-timeline", "true");
    document.head.appendChild(style);
  }
  style.textContent = VERSION_TIMELINE_CSS;
}

export interface VersionTimelineEntry {
  readonly id: string;
  readonly versionNumber: number;
  readonly changelog: string;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly isCurrent?: boolean;
}

export interface VersionTimelineProps {
  readonly items: VersionTimelineEntry[];
  readonly selectedId?: string | null;
  readonly emptyDescription: string;
  readonly onSelect?: (item: VersionTimelineEntry) => void;
  readonly renderActions?: (item: VersionTimelineEntry) => ReactNode;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatAxisTimestamp(iso: string): { time: string; date: string } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return { time: "--:--", date: "" };
  }
  const now = new Date();
  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  const monthDay = `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  if (date.getFullYear() === now.getFullYear()) {
    return { time, date: monthDay };
  }
  return {
    time,
    date: `${String(date.getFullYear()).slice(-2)}-${monthDay}`,
  };
}

export function VersionTimeline({
  items,
  selectedId,
  emptyDescription,
  onSelect,
  renderActions,
}: VersionTimelineProps) {
  const { token } = theme.useToken();
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  useEffect(() => {
    ensureVersionTimelineStyle();
  }, []);

  if (items.length === 0) {
    return (
      <div style={{ padding: "48px 0" }}>
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={emptyDescription}
        />
      </div>
    );
  }

  const timelineItems: TimelineItemProps[] = items.map((item) => {
    const isSelected = Boolean(selectedId && selectedId === item.id);
    const isHovered = hoveredId === item.id;
    const isCurrent = Boolean(item.isCurrent);
    const selectable = Boolean(onSelect);
    const actions = renderActions?.(item);
    const { time, date } = formatAxisTimestamp(item.createdAt);

    return {
      key: item.id,
      color: isCurrent ? "green" : isSelected ? "blue" : "gray",
      label: (
        <div
          style={{
            fontVariantNumeric: "tabular-nums",
            userSelect: "none",
          }}
        >
          <div
            style={{
              fontSize: 12.5,
              lineHeight: "20px",
              fontWeight: isCurrent || isSelected ? 500 : 400,
              color:
                isCurrent || isSelected
                  ? token.colorText
                  : token.colorTextSecondary,
            }}
          >
            {time}
          </div>
          {date && (
            <div
              style={{
                marginTop: 2,
                fontSize: 11.5,
                lineHeight: "18px",
                color: token.colorTextTertiary,
              }}
            >
              {date}
            </div>
          )}
        </div>
      ),
      children: (
        <div
          role={selectable ? "button" : undefined}
          tabIndex={selectable ? 0 : undefined}
          onMouseEnter={() => setHoveredId(item.id)}
          onMouseLeave={() =>
            setHoveredId((prev) => (prev === item.id ? null : prev))
          }
          onClick={() => onSelect?.(item)}
          onKeyDown={(e) => {
            if (!selectable) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onSelect?.(item);
            }
          }}
          style={{
            margin: "-4px -8px 0 -8px",
            padding: "4px 8px 6px 8px",
            borderRadius: token.borderRadius,
            background: isHovered ? token.colorFillTertiary : "transparent",
            cursor: selectable ? "pointer" : "default",
            transition: "background-color 0.15s ease",
            outline: "none",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              flexWrap: "wrap",
              lineHeight: "20px",
            }}
          >
            <Text
              strong
              style={{
                fontFamily: CODE_FONT_FAMILY,
                fontSize: 13.5,
                lineHeight: "20px",
                color:
                  isSelected && !isCurrent
                    ? token.colorPrimary
                    : token.colorText,
              }}
            >
              v{item.versionNumber}
            </Text>
            <Text
              type="secondary"
              style={{
                fontSize: 12,
                lineHeight: "20px",
                color: token.colorTextTertiary,
              }}
            >
              · {item.createdBy}
            </Text>
          </div>

          {item.changelog && (
            <div
              style={{
                marginTop: 2,
                fontSize: 12.5,
                lineHeight: "18px",
                color: token.colorTextSecondary,
                wordBreak: "break-word",
              }}
            >
              {item.changelog}
            </div>
          )}

          {actions && (
            <div
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
              style={{
                marginTop: 8,
                paddingTop: 6,
                borderTop: `1px solid ${token.colorBorderSecondary}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              {actions}
            </div>
          )}
        </div>
      ),
    };
  });

  return (
    <ConfigProvider
      theme={{
        components: {
          Timeline: {
            tailWidth: 1,
          },
        },
      }}
    >
      <Timeline
        className="pc-version-timeline"
        mode="left"
        items={timelineItems}
        style={{ paddingTop: 6 }}
      />
    </ConfigProvider>
  );
}
