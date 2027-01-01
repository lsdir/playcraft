import { ApartmentOutlined, CodeOutlined } from "@ant-design/icons";
import type { PlaybookDiagram, PlaybookDiagramDetail } from "@pc/shared";
import { Button, Card, Empty, Space, Tooltip, Typography, theme } from "antd";
import mermaid from "mermaid";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useThemeMode } from "../preferences/ThemeContext.tsx";
import { CODE_FONT_FAMILY } from "../utils/monacoTheme.ts";
import { AiSparkleIcon } from "./AiSparkleIcon.tsx";
import { CardLoadingOverlay } from "./CardLoadingOverlay.tsx";
import { SopMarkdownPreview } from "./SopMarkdownPreview.tsx";

const { Text } = Typography;

export interface PlaybookDiagramCardProps {
  readonly diagram: PlaybookDiagram | null;
  readonly canWrite: boolean;
  readonly generating: boolean;
  readonly onRegenerate?: () => void;
}

/**
 * Matches Mermaid-generated node `<g>` elements (`data-id`, `id="flowchart-<nodeId>-<n>"`,
 * or visible label text) back to the corresponding drill-down `detail.nodeId`.
 */
function findDrillableNodeId(
  el: Element,
  details: readonly PlaybookDiagramDetail[],
): string | null {
  const dataId = (el.getAttribute("data-id") ?? "").trim();
  const domId = el.getAttribute("id") ?? "";
  const labelText = (el.textContent ?? "").replace(/\s+/g, " ").trim();

  for (const detail of details) {
    const id = detail.nodeId.trim();
    if (!id) continue;
    if (
      dataId === id ||
      domId === id ||
      domId.startsWith(`flowchart-${id}-`) ||
      domId.endsWith(`-${id}`)
    ) {
      return id;
    }
  }
  // Fallback: match by node title text when LLM emits slightly different nodeId casing/prefix
  for (const detail of details) {
    const title = detail.title.replace(/\s+/g, " ").trim();
    if (
      title &&
      labelText &&
      (labelText === title || labelText.includes(title))
    ) {
      return detail.nodeId;
    }
  }
  return null;
}

export function PlaybookDiagramCard({
  diagram,
  canWrite,
  generating,
  onRegenerate,
}: PlaybookDiagramCardProps) {
  const { mode } = useThemeMode();
  const { token } = theme.useToken();
  const reactId = useId().replace(/:/g, "_");
  const renderCounterRef = useRef(0);
  const svgContainerRef = useRef<HTMLDivElement | null>(null);

  const [viewMode, setViewMode] = useState<"diagram" | "source">("diagram");
  const [hoveredView, setHoveredView] = useState<"diagram" | "source" | null>(
    null,
  );
  const [activeDetailId, setActiveDetailId] = useState<string | null>(null);
  const [renderedSvg, setRenderedSvg] = useState<string>("");
  const [renderError, setRenderError] = useState<string | null>(null);

  const details = useMemo(() => diagram?.details ?? [], [diagram]);
  const detailMap = useMemo(
    () => new Map(details.map((d) => [d.nodeId, d])),
    [details],
  );
  const detailNodeIds = useMemo(
    () => new Set(details.map((d) => d.nodeId)),
    [details],
  );

  // Reset drill-down back to overview whenever the current node disappears from diagram details.
  useEffect(() => {
    if (activeDetailId && !detailNodeIds.has(activeDetailId)) {
      setActiveDetailId(null);
    }
  }, [activeDetailId, detailNodeIds]);

  const activeDetail = activeDetailId
    ? (detailMap.get(activeDetailId) ?? null)
    : null;
  const activeMermaid = activeDetail
    ? activeDetail.mermaid
    : (diagram?.overview ?? "");
  const activeSummary = activeDetail
    ? (activeDetail.summary?.trim() ?? "")
    : (diagram?.summary?.trim() ?? "");

  // Render Mermaid text to SVG whenever active layer or theme changes.
  useEffect(() => {
    if (!activeMermaid.trim()) {
      setRenderedSvg("");
      setRenderError(null);
      return;
    }
    let cancelled = false;
    renderCounterRef.current += 1;
    const renderId = `pc_mermaid_${reactId}_${renderCounterRef.current}`;

    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      flowchart: {
        useMaxWidth: true,
        nodeSpacing: 40,
        rankSpacing: 52,
        padding: 14,
        curve: "basis",
      },
      themeVariables: {
        darkMode: mode === "dark",
        background: "transparent",
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif',
        fontSize: "13.5px",
        primaryColor: token.colorFillAlter,
        primaryBorderColor: token.colorBorder,
        primaryTextColor: token.colorText,
        secondaryColor: token.colorFillAlter,
        tertiaryColor: token.colorFillAlter,
        lineColor: token.colorBorder,
        edgeLabelBackground: token.colorBgContainer,
        textColor: token.colorText,
      },
    });

    void mermaid
      .render(renderId, activeMermaid)
      .then(({ svg }) => {
        if (cancelled) return;
        setRenderedSvg(svg);
        setRenderError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setRenderedSvg("");
        setRenderError(err instanceof Error ? err.message : "流程图语法错误");
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeMermaid,
    mode,
    reactId,
    token.colorBgContainer,
    token.colorBorder,
    token.colorFillAlter,
    token.colorText,
  ]);

  // Mark drillable overview nodes cleanly (no corner dot badges).
  useEffect(() => {
    const container = svgContainerRef.current;
    if (
      viewMode !== "diagram" ||
      !renderedSvg ||
      !container ||
      activeDetail ||
      details.length === 0
    ) {
      return;
    }

    const nodeGroups = container.querySelectorAll("g.node");
    for (const group of nodeGroups) {
      const matchedId = findDrillableNodeId(group, details);
      if (!matchedId) continue;
      group.classList.add("pc-diagram-node-drillable");
    }

    return () => {
      for (const group of nodeGroups) {
        group.classList.remove("pc-diagram-node-drillable");
      }
    };
  }, [viewMode, renderedSvg, activeDetail, details]);

  const handleSvgClick = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (activeDetail || details.length === 0) return;
    const target = ev.target;
    if (!(target instanceof Element)) return;
    const nodeGroup = target.closest("g.node");
    if (!nodeGroup) return;
    const matchedId = findDrillableNodeId(nodeGroup, details);
    if (matchedId) {
      ev.stopPropagation();
      setActiveDetailId(matchedId);
    }
  };

  return (
    <Card
      title={
        <Space size={8}>
          <Space size={6}>
            <ApartmentOutlined
              style={{ fontSize: 14, color: token.colorTextSecondary }}
            />
            <span>流程图</span>
          </Space>
          {diagram && (
            <Space size={4} style={{ fontSize: 12.5, fontWeight: 400 }}>
              <button
                type="button"
                onClick={() => setActiveDetailId(null)}
                style={{
                  border: "none",
                  background: "transparent",
                  padding: "2px 6px",
                  borderRadius: token.borderRadiusSM,
                  cursor: activeDetail ? "pointer" : "default",
                  color: activeDetail
                    ? token.colorPrimary
                    : token.colorTextSecondary,
                  fontSize: 12.5,
                  transition: "background-color 0.15s ease",
                }}
              >
                总览
              </button>
              {activeDetail && (
                <>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    /
                  </Text>
                  <Text strong style={{ fontSize: 12.5 }}>
                    {activeDetail.title}
                  </Text>
                </>
              )}
            </Space>
          )}
        </Space>
      }
      extra={
        <Space size={8}>
          {diagram && (
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 2,
                padding: 2,
                borderRadius: token.borderRadius,
                background: token.colorFillAlter,
                border: `1px solid ${token.colorBorderSecondary}`,
              }}
            >
              {(["diagram", "source"] as const).map((m) => {
                const isActive = viewMode === m;
                const isHovered = hoveredView === m;
                return (
                  <button
                    key={m}
                    type="button"
                    aria-label={m === "diagram" ? "视图" : "源码"}
                    aria-pressed={isActive}
                    onMouseEnter={() => setHoveredView(m)}
                    onMouseLeave={() => setHoveredView(null)}
                    onClick={() => setViewMode(m)}
                    style={{
                      width: 26,
                      height: 24,
                      padding: 0,
                      border: "none",
                      outline: "none",
                      borderRadius: token.borderRadiusSM,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      background: isActive
                        ? token.colorBgContainer
                        : isHovered
                          ? token.colorFillSecondary
                          : "transparent",
                      color: isActive
                        ? token.colorPrimary
                        : isHovered
                          ? token.colorText
                          : token.colorTextTertiary,
                      boxShadow: isActive ? token.boxShadowTertiary : "none",
                      transform:
                        isHovered && !isActive ? "scale(1.06)" : "scale(1)",
                      transition:
                        "background-color 0.15s ease, color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease",
                    }}
                  >
                    {m === "diagram" ? (
                      <ApartmentOutlined style={{ fontSize: 13 }} />
                    ) : (
                      <CodeOutlined style={{ fontSize: 13 }} />
                    )}
                  </button>
                );
              })}
            </div>
          )}
          {canWrite && onRegenerate && (
            <Tooltip title="重新生成">
              <Button
                type="text"
                size="small"
                loading={generating}
                icon={<AiSparkleIcon size={14} tone="gradient" />}
                onClick={onRegenerate}
              />
            </Tooltip>
          )}
        </Space>
      }
      style={{
        position: "relative",
        borderRadius: token.borderRadiusLG,
        overflow: "hidden",
      }}
      styles={{
        header: {
          height: 48,
          minHeight: 48,
          padding: "0 24px",
          marginBottom: 0,
        },
        body: { padding: diagram ? 0 : 24 },
      }}
    >
      {!diagram ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={false} />
      ) : viewMode === "source" ? (
        <pre
          style={{
            margin: 0,
            padding: "16px 24px",
            fontFamily: CODE_FONT_FAMILY,
            fontSize: 12.5,
            lineHeight: 1.65,
            overflow: "auto",
            background: token.colorFillQuaternary,
            color: token.colorText,
          }}
        >
          {activeMermaid}
        </pre>
      ) : renderError ? (
        <div
          style={{
            padding: "16px 24px",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <Text type="danger" style={{ fontSize: 12.5 }}>
            {renderError}
          </Text>
          <pre
            style={{
              margin: 0,
              padding: "12px 16px",
              fontFamily: CODE_FONT_FAMILY,
              fontSize: 12,
              lineHeight: 1.6,
              borderRadius: token.borderRadius,
              background: token.colorFillQuaternary,
              color: token.colorTextSecondary,
              overflow: "auto",
            }}
          >
            {activeMermaid}
          </pre>
        </div>
      ) : (
        <div
          style={{
            padding: "24px 28px",
            overflowX: "auto",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 16,
          }}
        >
          <style>{`
            .pc-diagram-canvas g.node > rect {
              rx: 8px;
              ry: 8px;
            }
            .pc-diagram-canvas g.node > rect,
            .pc-diagram-canvas g.node > polygon,
            .pc-diagram-canvas g.node > path {
              fill: ${token.colorFillAlter} !important;
              stroke: ${token.colorBorder} !important;
              stroke-width: 1px !important;
            }
            .pc-diagram-canvas g.node .nodeLabel,
            .pc-diagram-canvas g.node text {
              color: ${token.colorTextSecondary} !important;
              fill: ${token.colorTextSecondary} !important;
              font-weight: 400;
            }
            .pc-diagram-canvas .edgePaths .path,
            .pc-diagram-canvas .flowchart-link {
              stroke: ${token.colorTextQuaternary} !important;
              stroke-width: 1.25px !important;
            }
            .pc-diagram-canvas marker path {
              fill: ${token.colorTextQuaternary} !important;
              stroke: ${token.colorTextQuaternary} !important;
            }
            .pc-diagram-canvas g.node.pc-diagram-node-drillable {
              cursor: pointer;
            }
            .pc-diagram-canvas g.node.pc-diagram-node-drillable > rect,
            .pc-diagram-canvas g.node.pc-diagram-node-drillable > polygon,
            .pc-diagram-canvas g.node.pc-diagram-node-drillable > path {
              fill: ${token.colorPrimaryBg} !important;
              stroke: ${token.colorPrimaryBorder} !important;
              stroke-width: 1.25px !important;
              transition: fill 0.16s ease, stroke 0.16s ease, filter 0.16s ease;
            }
            .pc-diagram-canvas g.node.pc-diagram-node-drillable .nodeLabel,
            .pc-diagram-canvas g.node.pc-diagram-node-drillable text {
              color: ${token.colorText} !important;
              fill: ${token.colorText} !important;
              font-weight: 500;
            }
            .pc-diagram-canvas g.node.pc-diagram-node-drillable:hover > rect,
            .pc-diagram-canvas g.node.pc-diagram-node-drillable:hover > polygon,
            .pc-diagram-canvas g.node.pc-diagram-node-drillable:hover > path {
              stroke: ${token.colorPrimary} !important;
              stroke-width: 1.75px !important;
              filter: drop-shadow(0 2px 10px color-mix(in srgb, ${token.colorPrimary} 22%, transparent));
            }
          `}</style>
          <div
            ref={svgContainerRef}
            className="pc-diagram-canvas"
            onClick={handleSvgClick}
            onKeyDown={(ev) => {
              if (ev.key === "Enter" || ev.key === " ") {
                handleSvgClick(
                  ev as unknown as React.MouseEvent<HTMLDivElement>,
                );
              }
            }}
            style={{
              width: "100%",
              display: "flex",
              justifyContent: "center",
            }}
            // biome-ignore lint/security/noDangerouslySetInnerHtml: Mermaid renders strict-mode SVG
            dangerouslySetInnerHTML={{ __html: renderedSvg }}
          />
          {activeSummary && (
            <div
              style={{
                width: "100%",
                padding: "16px 20px",
                borderTop: `1px solid ${token.colorBorderSecondary}`,
                borderRadius: token.borderRadius,
                background: token.colorFillAlter,
                textAlign: "left",
                fontSize: 13,
                lineHeight: 1.7,
              }}
            >
              <SopMarkdownPreview content={activeSummary} />
            </div>
          )}
        </div>
      )}
      {generating && <CardLoadingOverlay />}
    </Card>
  );
}
