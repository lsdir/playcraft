import type { DashboardExecutionTrendPoint, DashboardRange } from "@pc/shared";
import { Empty, Tooltip, theme } from "antd";
import { useState } from "react";
import { useI18n } from "../preferences/I18nContext.tsx";

export interface ExecutionTrendChartProps {
  readonly data: readonly DashboardExecutionTrendPoint[];
  readonly range: DashboardRange;
}

function formatBucketLabel(bucket: string, range: DashboardRange): string {
  if (range === "24h") {
    const date = new Date(bucket);
    if (!Number.isNaN(date.getTime())) {
      return `${String(date.getHours()).padStart(2, "0")}:00`;
    }
    return bucket.slice(11, 16);
  }
  return bucket.slice(5, 10);
}

function computeNiceMax(rawMax: number): number {
  if (rawMax <= 4) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(rawMax));
  const normalized = rawMax / magnitude;
  if (normalized <= 1.2) return Math.ceil(1.2 * magnitude);
  if (normalized <= 2) return 2 * magnitude;
  if (normalized <= 4) return 4 * magnitude;
  if (normalized <= 5) return 5 * magnitude;
  if (normalized <= 8) return 8 * magnitude;
  return 10 * magnitude;
}

export function ExecutionTrendChart({ data, range }: ExecutionTrendChartProps) {
  const { token } = theme.useToken();
  const { t } = useI18n();
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const rawMax = data.reduce(
    (max, item) => Math.max(max, item.succeeded + item.failed + item.cancelled),
    0,
  );

  if (data.length === 0 || rawMax === 0) {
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

  const niceMax = computeNiceMax(rawMax);
  const yTicks = [niceMax, Math.round(niceMax / 2), 0];
  const labelStep =
    data.length > 18 ? Math.ceil(data.length / 7) : data.length > 8 ? 4 : 1;
  const barGap = data.length > 20 ? 3 : 8;
  const chartHeight = 212;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", gap: 10 }}>
        {/* Y-axis labels */}
        <div
          style={{
            height: chartHeight,
            width: 30,
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            alignItems: "flex-end",
            fontSize: 11,
            color: token.colorTextTertiary,
            fontVariantNumeric: "tabular-nums",
            flexShrink: 0,
            paddingBottom: 0,
            transform: "translateY(-6px)",
          }}
        >
          {yTicks.map((tick) => (
            <span key={tick}>{tick}</span>
          ))}
        </div>

        {/* Chart area */}
        <div style={{ position: "relative", flex: 1, minWidth: 0 }}>
          {/* Horizontal gridlines */}
          <div
            style={{
              position: "absolute",
              inset: 0,
              height: chartHeight,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              pointerEvents: "none",
            }}
          >
            {yTicks.map((tick) => (
              <div
                key={tick}
                style={{
                  borderTop:
                    tick === 0
                      ? `1px solid ${token.colorBorderSecondary}`
                      : `1px dashed ${token.colorBorderSecondary}`,
                  width: "100%",
                }}
              />
            ))}
          </div>

          {/* Stacked bars */}
          <div
            style={{
              position: "relative",
              height: chartHeight,
              display: "flex",
              alignItems: "flex-end",
              gap: barGap,
              paddingInline: 4,
            }}
          >
            {data.map((point, index) => {
              const total = point.succeeded + point.failed + point.cancelled;
              const heightPct =
                total > 0 ? Math.max(3, (total / niceMax) * 100) : 0;
              const succeededPct =
                total > 0 ? (point.succeeded / total) * 100 : 0;
              const failedPct = total > 0 ? (point.failed / total) * 100 : 0;
              const cancelledPct =
                total > 0 ? (point.cancelled / total) * 100 : 0;
              const label = formatBucketLabel(point.bucket, range);
              const isHovered = hoveredIndex === index;
              const rate =
                total > 0
                  ? `${Math.round((point.succeeded / total) * 1000) / 10}%`
                  : "-";

              return (
                <Tooltip
                  key={point.bucket}
                  mouseEnterDelay={0.05}
                  title={
                    <div
                      style={{
                        fontSize: 12,
                        lineHeight: "20px",
                        minWidth: 112,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      <div
                        style={{
                          fontWeight: 600,
                          marginBottom: 4,
                          display: "flex",
                          justifyContent: "space-between",
                          gap: 12,
                        }}
                      >
                        <span>{label}</span>
                        <span style={{ opacity: 0.75 }}>{rate}</span>
                      </div>
                      <TooltipRow
                        color={token.colorSuccess}
                        label={t("home.chart.succeeded")}
                        value={point.succeeded}
                      />
                      <TooltipRow
                        color={token.colorError}
                        label={t("home.chart.failed")}
                        value={point.failed}
                      />
                      <TooltipRow
                        color={token.colorTextQuaternary}
                        label={t("home.chart.cancelled")}
                        value={point.cancelled}
                      />
                    </div>
                  }
                >
                  <div
                    style={{
                      flex: 1,
                      height: "100%",
                      display: "flex",
                      alignItems: "flex-end",
                      justifyContent: "center",
                      minWidth: 4,
                      borderRadius: 6,
                      background: isHovered
                        ? token.colorFillQuaternary
                        : "transparent",
                      transition: "background 0.15s ease",
                      cursor: "pointer",
                    }}
                    onMouseEnter={() => setHoveredIndex(index)}
                    onMouseLeave={() => setHoveredIndex(null)}
                  >
                    <div
                      style={{
                        width: "100%",
                        maxWidth: data.length <= 7 ? 38 : 22,
                        height: `${heightPct}%`,
                        display: "flex",
                        flexDirection: "column-reverse",
                        gap: 1.5,
                        borderRadius: "5px 5px 0 0",
                        overflow: "hidden",
                        transition: "height 0.25s ease",
                      }}
                    >
                      {point.succeeded > 0 && (
                        <div
                          style={{
                            height: `${succeededPct}%`,
                            minHeight: 2,
                            background: token.colorSuccess,
                            borderRadius:
                              point.failed === 0 && point.cancelled === 0
                                ? "5px 5px 0 0"
                                : 0,
                          }}
                        />
                      )}
                      {point.failed > 0 && (
                        <div
                          style={{
                            height: `${failedPct}%`,
                            minHeight: 2,
                            background: token.colorError,
                            borderRadius:
                              point.cancelled === 0 ? "5px 5px 0 0" : 0,
                          }}
                        />
                      )}
                      {point.cancelled > 0 && (
                        <div
                          style={{
                            height: `${cancelledPct}%`,
                            minHeight: 2,
                            background: token.colorTextQuaternary,
                            borderRadius: "5px 5px 0 0",
                          }}
                        />
                      )}
                    </div>
                  </div>
                </Tooltip>
              );
            })}
          </div>

          {/* X-axis ticks */}
          <div
            style={{
              display: "flex",
              gap: barGap,
              paddingInline: 4,
              marginTop: 8,
              fontSize: 11,
              color: token.colorTextTertiary,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {data.map((point, index) => {
              const showLabel =
                index % labelStep === 0 || index === data.length - 1;
              return (
                <div
                  key={point.bucket}
                  style={{
                    flex: 1,
                    textAlign: "center",
                    whiteSpace: "nowrap",
                    minWidth: 4,
                    overflow: "visible",
                  }}
                >
                  {showLabel ? formatBucketLabel(point.bucket, range) : ""}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function TooltipRow({
  color,
  label,
  value,
}: {
  readonly color: string;
  readonly label: string;
  readonly value: number;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 14,
      }}
    >
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        <span
          style={{
            width: 7,
            height: 7,
            borderRadius: "50%",
            background: color,
            display: "inline-block",
          }}
        />
        <span>{label}</span>
      </span>
      <span style={{ fontWeight: 500 }}>{value}</span>
    </div>
  );
}
