import type {
  DashboardExecutionSourceStat,
  PlaybookExecutionSource,
} from "@pc/shared";
import { Empty, Typography, theme } from "antd";
import { useState } from "react";
import { useI18n } from "../preferences/I18nContext.tsx";
import type { MessageKey } from "../preferences/messages.ts";

export interface ExecutionSourceDonutProps {
  readonly sources: readonly DashboardExecutionSourceStat[];
}

const SOURCE_LABEL_KEYS: Record<PlaybookExecutionSource, MessageKey> = {
  api: "home.source.api",
  test_run: "home.source.test_run",
  schedule: "home.source.schedule",
};

const RING_SIZE = 152;
const STROKE_WIDTH = 18;
const RADIUS = (RING_SIZE - STROKE_WIDTH) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function ExecutionSourceDonut({ sources }: ExecutionSourceDonutProps) {
  const { token } = theme.useToken();
  const { t } = useI18n();
  const [hoveredSource, setHoveredSource] =
    useState<PlaybookExecutionSource | null>(null);

  const total = sources.reduce((sum, item) => sum + item.count, 0);

  const getColor = (source: PlaybookExecutionSource): string => {
    if (source === "api") return token.colorPrimary;
    if (source === "schedule") return token.colorInfo;
    return token.colorTextQuaternary;
  };

  if (total === 0) {
    return (
      <div
        style={{
          height: 248,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
      </div>
    );
  }

  let cumulativeOffset = 0;
  const segments = sources
    .filter((item) => item.count > 0)
    .map((item) => {
      const fraction = item.count / total;
      const gap = sources.filter((s) => s.count > 0).length > 1 ? 3 : 0;
      const dashLength = Math.max(0, fraction * CIRCUMFERENCE - gap);
      const offset = -cumulativeOffset;
      cumulativeOffset += fraction * CIRCUMFERENCE;
      return {
        ...item,
        fraction,
        dashArray: `${dashLength} ${CIRCUMFERENCE - dashLength}`,
        dashOffset: offset,
      };
    });

  const activeItem = hoveredSource
    ? (sources.find((item) => item.source === hoveredSource) ?? null)
    : null;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "space-between",
        height: "100%",
        gap: 20,
      }}
    >
      <div
        style={{
          position: "relative",
          width: RING_SIZE,
          height: RING_SIZE,
          marginTop: 4,
          flexShrink: 0,
        }}
      >
        <svg
          width={RING_SIZE}
          height={RING_SIZE}
          viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
          role="img"
          aria-label={t("home.chart.sources")}
        >
          <circle
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={RADIUS}
            fill="none"
            stroke={token.colorFillSecondary}
            strokeWidth={STROKE_WIDTH}
          />
          <g transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}>
            {segments.map((seg) => {
              const isHovered = hoveredSource === seg.source;
              const isDimmed = hoveredSource !== null && !isHovered;
              return (
                <circle
                  key={seg.source}
                  cx={RING_SIZE / 2}
                  cy={RING_SIZE / 2}
                  r={RADIUS}
                  fill="none"
                  stroke={getColor(seg.source)}
                  strokeWidth={isHovered ? STROKE_WIDTH + 3 : STROKE_WIDTH}
                  strokeDasharray={seg.dashArray}
                  strokeDashoffset={seg.dashOffset}
                  strokeLinecap="butt"
                  style={{
                    opacity: isDimmed ? 0.35 : 1,
                    transition: "opacity 0.18s ease, stroke-width 0.18s ease",
                    cursor: "pointer",
                  }}
                  onMouseEnter={() => setHoveredSource(seg.source)}
                  onMouseLeave={() => setHoveredSource(null)}
                />
              );
            })}
          </g>
        </svg>

        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
          }}
        >
          <span
            style={{
              fontSize: 26,
              fontWeight: 600,
              lineHeight: 1.15,
              color: token.colorTextHeading,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {activeItem ? activeItem.count : total}
          </span>
          <span
            style={{
              fontSize: 12,
              color: token.colorTextSecondary,
              marginTop: 2,
            }}
          >
            {activeItem
              ? t(SOURCE_LABEL_KEYS[activeItem.source])
              : t("home.chart.total")}
          </span>
        </div>
      </div>

      <div
        style={{
          width: "100%",
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        {sources.map((item) => {
          const percent = Math.round((item.count / total) * 100);
          const isHovered = hoveredSource === item.source;
          return (
            <div
              key={item.source}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "7px 10px",
                borderRadius: 8,
                background: isHovered ? token.colorFillTertiary : "transparent",
                transition: "background 0.15s ease",
                cursor: "default",
              }}
              onMouseEnter={() => setHoveredSource(item.source)}
              onMouseLeave={() => setHoveredSource(null)}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: "50%",
                    background: getColor(item.source),
                    flexShrink: 0,
                  }}
                />
                <span style={{ fontSize: 13, color: token.colorText }}>
                  {t(SOURCE_LABEL_KEYS[item.source])}
                </span>
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <Typography.Text strong style={{ fontSize: 13 }}>
                  {item.count}
                </Typography.Text>
                <Typography.Text
                  type="secondary"
                  style={{ fontSize: 12, width: 34, textAlign: "right" }}
                >
                  {percent}%
                </Typography.Text>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
