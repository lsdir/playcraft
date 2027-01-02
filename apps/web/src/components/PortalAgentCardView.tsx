import { DownOutlined, RightOutlined } from "@ant-design/icons";
import type { PortalAgentCard } from "@pc/shared";
import { Button, Space, Tag, Typography, theme } from "antd";
import { useState } from "react";
import { useI18n } from "../preferences/I18nContext.tsx";

export interface PortalAgentCardViewProps {
  readonly card: PortalAgentCard;
  readonly onNavigate: (path: string) => void;
}

export interface PortalAgentStepsTimelineProps {
  readonly cards: readonly PortalAgentCard[];
  readonly onNavigate: (path: string) => void;
}

const STATUS_COLOR_MAP: Record<string, string> = {
  published: "success",
  enabled: "success",
  succeeded: "success",
  draft: "default",
  pending: "processing",
  running: "processing",
  created: "default",
  cancelling: "warning",
  cancelled: "default",
  disabled: "error",
  failed: "error",
};

function getCardStepHeader(
  card: PortalAgentCard,
  t: (key: string, params?: Record<string, string | number>) => string,
): {
  title: string;
  meta: string;
  tag?: { label: string; color: string };
} {
  switch (card.kind) {
    case "dashboard":
      return {
        title: t("portalAgent.card.dashboard"),
        meta: card.range,
      };
    case "playbooks":
      return {
        title: t("portalAgent.card.playbooks"),
        meta: `${card.items.length}`,
      };
    case "executions":
      return {
        title: t("portalAgent.card.executions"),
        meta: `${card.items.length}`,
      };
    case "connectors":
      return {
        title: t("portalAgent.card.connectors"),
        meta: `${card.items.length}`,
      };
    case "models": {
      const totalModels = card.groups.reduce(
        (sum, g) => sum + g.models.length,
        0,
      );
      return {
        title: t("portalAgent.card.models"),
        meta: `${totalModels}`,
      };
    }
    case "variables":
      return {
        title: t("portalAgent.card.variables"),
        meta: `${card.apps.length}`,
      };
    case "playbook_run":
      return {
        title: `${card.playbookName}`,
        meta: card.durationMs !== null ? `${card.durationMs}ms` : "",
        tag: {
          label:
            card.status === "succeeded"
              ? t("portalAgent.run.succeeded")
              : card.status === "failed"
                ? t("portalAgent.run.failed")
                : card.status === "cancelled"
                  ? t("portalAgent.run.cancelled")
                  : t("portalAgent.run.running"),
          color: STATUS_COLOR_MAP[card.status] ?? "default",
        },
      };
    case "build_job":
      return {
        title: card.name,
        meta:
          card.targetType === "playbook"
            ? t("portalAgent.card.buildPlaybook")
            : t("portalAgent.card.buildConnector"),
        tag: {
          label: t("portalAgent.build.started"),
          color: "processing",
        },
      };
  }
}

/**
 * Claude / ChatGPT style minimal collapsible step trace.
 * Renders as a single borderless muted summary line by default so tool activity
 * never visually competes with the assistant's final answer.
 */
export function PortalAgentStepsTimeline({
  cards,
  onNavigate,
  activeStatus,
}: PortalAgentStepsTimelineProps & { readonly activeStatus?: string }) {
  const { token } = theme.useToken();
  const { t } = useI18n();
  const [groupOpen, setGroupOpen] = useState(false);
  const [expandedSet, setExpandedSet] = useState<ReadonlySet<number>>(
    () => new Set(),
  );

  if (cards.length === 0 && !activeStatus) return null;

  const toggleStep = (index: number) => {
    setExpandedSet((prev) => {
      const next = new Set(prev);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  };

  const summaryLabel = activeStatus
    ? activeStatus
    : t("portalAgent.steps.completed", { count: cards.length });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <button
        type="button"
        onClick={() => {
          if (cards.length > 0) setGroupOpen((prev) => !prev);
        }}
        style={{
          border: "none",
          background: "transparent",
          padding: "2px 0",
          display: "inline-flex",
          alignItems: "center",
          gap: 5,
          cursor: cards.length > 0 ? "pointer" : "default",
          color: token.colorTextTertiary,
          fontSize: 12,
          lineHeight: "18px",
          alignSelf: "flex-start",
        }}
      >
        <span>{summaryLabel}</span>
        {cards.length > 0 &&
          (groupOpen ? (
            <DownOutlined style={{ fontSize: 9 }} />
          ) : (
            <RightOutlined style={{ fontSize: 9 }} />
          ))}
      </button>

      {groupOpen && cards.length > 0 && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 2,
            paddingLeft: 10,
            borderLeft: `1.5px solid ${token.colorBorderSecondary}`,
          }}
        >
          {cards.map((card, idx) => {
            const isExpanded = expandedSet.has(idx);
            const header = getCardStepHeader(
              card,
              t as (
                key: string,
                params?: Record<string, string | number>,
              ) => string,
            );
            const dotColor =
              card.kind === "playbook_run"
                ? card.status === "succeeded"
                  ? token.colorSuccess
                  : card.status === "failed"
                    ? token.colorError
                    : token.colorPrimary
                : token.colorTextQuaternary;
            return (
              <div
                key={
                  card.kind === "playbook_run"
                    ? card.executionId
                    : `${card.kind}-${idx}`
                }
              >
                <button
                  type="button"
                  onClick={() => toggleStep(idx)}
                  style={{
                    width: "100%",
                    border: "none",
                    background: "transparent",
                    padding: "3px 4px",
                    borderRadius: 6,
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    cursor: "pointer",
                    textAlign: "left",
                    fontSize: 12,
                    color: token.colorTextSecondary,
                  }}
                >
                  <span
                    style={{
                      width: 5,
                      height: 5,
                      borderRadius: "50%",
                      background: dotColor,
                      flexShrink: 0,
                    }}
                  />
                  <span
                    style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      minWidth: 0,
                    }}
                  >
                    {header.title}
                  </span>
                  {header.meta && (
                    <span
                      style={{
                        fontSize: 11,
                        color: token.colorTextTertiary,
                        fontVariantNumeric: "tabular-nums",
                        flexShrink: 0,
                      }}
                    >
                      · {header.meta}
                    </span>
                  )}
                  {header.tag && (
                    <span
                      style={{
                        fontSize: 11,
                        color:
                          card.kind === "playbook_run" &&
                          card.status === "failed"
                            ? token.colorError
                            : card.kind === "playbook_run" &&
                                card.status === "succeeded"
                              ? token.colorSuccess
                              : token.colorTextTertiary,
                        flexShrink: 0,
                      }}
                    >
                      · {header.tag.label}
                    </span>
                  )}
                  {isExpanded ? (
                    <DownOutlined
                      style={{
                        fontSize: 9,
                        color: token.colorTextQuaternary,
                        marginLeft: "auto",
                        flexShrink: 0,
                      }}
                    />
                  ) : (
                    <RightOutlined
                      style={{
                        fontSize: 9,
                        color: token.colorTextQuaternary,
                        marginLeft: "auto",
                        flexShrink: 0,
                      }}
                    />
                  )}
                </button>
                {isExpanded && (
                  <div
                    style={{
                      margin: "4px 0 6px 11px",
                      padding: "8px 10px",
                      borderRadius: 8,
                      background: token.colorFillQuaternary,
                    }}
                  >
                    <PortalAgentCardView card={card} onNavigate={onNavigate} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function PortalAgentCardView({
  card,
  onNavigate,
}: PortalAgentCardViewProps) {
  const { token } = theme.useToken();
  const { t } = useI18n();

  const boxStyle: React.CSSProperties = {
    fontSize: 13,
  };

  if (card.kind === "dashboard") {
    const metrics = [
      { label: t("home.kpi.executions"), value: card.totalExecutions },
      {
        label: t("home.kpi.successRate"),
        value: card.successRate !== null ? `${card.successRate}%` : null,
      },
      {
        label: t("home.kpi.publishedPlaybooks"),
        value:
          card.publishedPlaybooks !== null
            ? `${card.publishedPlaybooks}/${card.totalPlaybooks ?? 0}`
            : null,
      },
      {
        label: t("home.kpi.connectorsModels"),
        value:
          card.enabledConnectors !== null || card.modelCount !== null
            ? `${card.enabledConnectors ?? "-"} / ${card.modelCount ?? "-"}`
            : null,
      },
    ].filter((m) => m.value !== null);

    return (
      <div style={boxStyle}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 8,
          }}
        >
          <Typography.Text strong style={{ fontSize: 12 }}>
            {t("portalAgent.card.dashboard")}
          </Typography.Text>
          <Button
            type="link"
            size="small"
            style={{ paddingInline: 0, height: "auto" }}
            onClick={() => onNavigate(`/?range=${card.range}`)}
          >
            {t("portalAgent.card.open")}{" "}
            <RightOutlined style={{ fontSize: 10 }} />
          </Button>
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
            gap: 8,
          }}
        >
          {metrics.map((metric) => (
            <div
              key={metric.label}
              style={{
                padding: "6px 8px",
                borderRadius: 6,
                background: token.colorFillQuaternary,
              }}
            >
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                {metric.label}
              </Typography.Text>
              <div
                style={{
                  fontSize: 16,
                  fontWeight: 600,
                  fontVariantNumeric: "tabular-nums",
                  color: token.colorTextHeading,
                }}
              >
                {metric.value}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (card.kind === "playbooks") {
    return (
      <div style={boxStyle}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 6,
          }}
        >
          <Typography.Text strong style={{ fontSize: 12 }}>
            {t("portalAgent.card.playbooks")}
          </Typography.Text>
          <Button
            type="link"
            size="small"
            style={{ paddingInline: 0, height: "auto" }}
            onClick={() => onNavigate("/workspace/playbooks")}
          >
            {t("home.list.viewAll")}
          </Button>
        </div>
        {card.items.length === 0 ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t("portalAgent.card.empty")}
          </Typography.Text>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {card.items.map((item) => {
              const target =
                item.status === "draft"
                  ? `/workspace/playbooks/edit?id=${encodeURIComponent(item.id)}`
                  : `/workspace/playbooks/detail?id=${encodeURIComponent(item.id)}`;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(target)}
                  style={{
                    border: "none",
                    background: token.colorFillQuaternary,
                    borderRadius: 6,
                    padding: "6px 8px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    cursor: "pointer",
                    textAlign: "left",
                    width: "100%",
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <Typography.Text strong ellipsis style={{ fontSize: 12 }}>
                      {item.name}
                    </Typography.Text>
                    <Typography.Text
                      type="secondary"
                      ellipsis
                      style={{
                        display: "block",
                        fontSize: 11,
                        fontFamily: token.fontFamilyCode,
                      }}
                    >
                      {item.code}
                    </Typography.Text>
                  </div>
                  <Tag
                    bordered={false}
                    color={STATUS_COLOR_MAP[item.status] ?? "default"}
                    style={{ marginInlineEnd: 0, fontSize: 11 }}
                  >
                    {item.status}
                  </Tag>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (card.kind === "executions") {
    return (
      <div style={boxStyle}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 6,
          }}
        >
          <Typography.Text strong style={{ fontSize: 12 }}>
            {t("portalAgent.card.executions")}
          </Typography.Text>
          <Button
            type="link"
            size="small"
            style={{ paddingInline: 0, height: "auto" }}
            onClick={() => onNavigate("/workspace/executions")}
          >
            {t("home.list.viewAll")}
          </Button>
        </div>
        {card.items.length === 0 ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t("portalAgent.card.empty")}
          </Typography.Text>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {card.items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() =>
                  onNavigate(
                    `/workspace/executions?traceId=${encodeURIComponent(item.traceId)}`,
                  )
                }
                style={{
                  border: "none",
                  background: token.colorFillQuaternary,
                  borderRadius: 6,
                  padding: "6px 8px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  cursor: "pointer",
                  textAlign: "left",
                  width: "100%",
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <Typography.Text strong ellipsis style={{ fontSize: 12 }}>
                    {item.playbookName}
                  </Typography.Text>
                  <Typography.Text
                    type="secondary"
                    ellipsis
                    style={{ display: "block", fontSize: 11 }}
                  >
                    {item.errorMessage || item.traceId}
                  </Typography.Text>
                </div>
                <Space size={4} style={{ flexShrink: 0 }}>
                  {item.durationMs !== null && (
                    <Typography.Text
                      type="secondary"
                      style={{
                        fontSize: 11,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {item.durationMs}ms
                    </Typography.Text>
                  )}
                  <Tag
                    bordered={false}
                    color={STATUS_COLOR_MAP[item.status] ?? "default"}
                    style={{ marginInlineEnd: 0, fontSize: 11 }}
                  >
                    {item.status}
                  </Tag>
                </Space>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (card.kind === "connectors") {
    return (
      <div style={boxStyle}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 6,
          }}
        >
          <Typography.Text strong style={{ fontSize: 12 }}>
            {t("portalAgent.card.connectors")}
          </Typography.Text>
          <Button
            type="link"
            size="small"
            style={{ paddingInline: 0, height: "auto" }}
            onClick={() => onNavigate("/integrations/connectors")}
          >
            {t("home.list.viewAll")}
          </Button>
        </div>
        {card.items.length === 0 ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t("portalAgent.card.empty")}
          </Typography.Text>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {card.items.map((item) => {
              const target =
                item.status === "draft"
                  ? `/integrations/connectors/edit?id=${encodeURIComponent(item.id)}`
                  : `/integrations/connectors/detail?id=${encodeURIComponent(item.id)}`;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(target)}
                  style={{
                    border: "none",
                    background: token.colorFillQuaternary,
                    borderRadius: 6,
                    padding: "6px 8px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    cursor: "pointer",
                    textAlign: "left",
                    width: "100%",
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <Typography.Text strong ellipsis style={{ fontSize: 12 }}>
                      {item.name}
                    </Typography.Text>
                    <Typography.Text
                      type="secondary"
                      ellipsis
                      style={{
                        display: "block",
                        fontSize: 11,
                        fontFamily: token.fontFamilyCode,
                      }}
                    >
                      {item.code}
                    </Typography.Text>
                  </div>
                  <Tag
                    bordered={false}
                    color={STATUS_COLOR_MAP[item.status] ?? "default"}
                    style={{ marginInlineEnd: 0, fontSize: 11 }}
                  >
                    {item.status}
                  </Tag>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (card.kind === "models") {
    return (
      <div style={boxStyle}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 6,
          }}
        >
          <Typography.Text strong style={{ fontSize: 12 }}>
            {t("portalAgent.card.models")}
          </Typography.Text>
          <Button
            type="link"
            size="small"
            style={{ paddingInline: 0, height: "auto" }}
            onClick={() => onNavigate("/integrations/models")}
          >
            {t("home.list.viewAll")}
          </Button>
        </div>
        {card.groups.length === 0 ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t("portalAgent.card.empty")}
          </Typography.Text>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {card.groups.map((group) => (
              <div key={group.providerCode}>
                <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                  {group.providerName}
                </Typography.Text>
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 4,
                    marginTop: 4,
                  }}
                >
                  {group.models.map((m) => (
                    <Tag key={m.modelId} bordered={false} style={{ margin: 0 }}>
                      {m.modelName}
                    </Tag>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (card.kind === "variables") {
    return (
      <div style={boxStyle}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 6,
          }}
        >
          <Typography.Text strong style={{ fontSize: 12 }}>
            {t("portalAgent.card.variables")}
          </Typography.Text>
          <Button
            type="link"
            size="small"
            style={{ paddingInline: 0, height: "auto" }}
            onClick={() => onNavigate("/integrations/variables")}
          >
            {t("home.list.viewAll")}
          </Button>
        </div>
        {card.apps.length === 0 ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t("portalAgent.card.empty")}
          </Typography.Text>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {card.apps.map((app) => (
              <div key={app.id}>
                <Typography.Text strong style={{ fontSize: 12 }}>
                  {app.name}
                </Typography.Text>{" "}
                <Typography.Text
                  type="secondary"
                  style={{ fontSize: 11, fontFamily: token.fontFamilyCode }}
                >
                  {app.code}
                </Typography.Text>
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 4,
                    marginTop: 4,
                  }}
                >
                  {app.keys.map((k) => (
                    <Tag
                      key={k.key}
                      bordered={false}
                      style={{
                        margin: 0,
                        fontFamily: token.fontFamilyCode,
                        fontSize: 11,
                      }}
                    >
                      {k.key}
                    </Tag>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (card.kind === "build_job") {
    const editPath =
      card.targetType === "playbook"
        ? `/workspace/playbooks/edit?id=${encodeURIComponent(card.targetId)}`
        : `/integrations/connectors/edit?id=${encodeURIComponent(card.targetId)}`;
    return (
      <div style={boxStyle}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
            marginBottom: 6,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <Typography.Text strong style={{ fontSize: 12 }}>
              {card.name}
            </Typography.Text>
            <Typography.Text
              type="secondary"
              style={{
                display: "block",
                fontSize: 11,
                fontFamily: token.fontFamilyCode,
              }}
            >
              {card.code}
            </Typography.Text>
          </div>
          <Tag bordered={false} color="processing" style={{ margin: 0 }}>
            {t("portalAgent.build.started")}
          </Tag>
        </div>
        <Button
          type="link"
          size="small"
          style={{ paddingInline: 0, height: "auto" }}
          onClick={() => onNavigate(editPath)}
        >
          {t("portalAgent.build.openEditor")}{" "}
          <RightOutlined style={{ fontSize: 10 }} />
        </Button>
      </div>
    );
  }

  // playbook_run
  const preStyle: React.CSSProperties = {
    margin: 0,
    padding: "6px 8px",
    borderRadius: 6,
    background: token.colorFillQuaternary,
    color: token.colorText,
    fontSize: 11,
    fontFamily: token.fontFamilyCode,
    maxHeight: 160,
    overflow: "auto",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  };

  return (
    <div style={boxStyle}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 8,
          marginBottom: 8,
        }}
      >
        <div style={{ minWidth: 0 }}>
          <Typography.Text strong style={{ fontSize: 12 }}>
            {card.playbookName}
          </Typography.Text>
          <Typography.Text
            type="secondary"
            style={{
              display: "block",
              fontSize: 11,
              fontFamily: token.fontFamilyCode,
            }}
          >
            {card.playbookCode}
          </Typography.Text>
        </div>
        <Space size={6} style={{ flexShrink: 0 }}>
          {card.durationMs !== null && (
            <Typography.Text
              type="secondary"
              style={{ fontSize: 11, fontVariantNumeric: "tabular-nums" }}
            >
              {card.durationMs}ms
            </Typography.Text>
          )}
          <Tag
            bordered={false}
            color={STATUS_COLOR_MAP[card.status] ?? "default"}
            style={{ marginInlineEnd: 0, fontSize: 11 }}
          >
            {card.status === "succeeded"
              ? t("portalAgent.run.succeeded")
              : card.status === "failed"
                ? t("portalAgent.run.failed")
                : card.status === "cancelled"
                  ? t("portalAgent.run.cancelled")
                  : t("portalAgent.run.running")}
          </Tag>
        </Space>
      </div>

      {card.status === "succeeded" ? (
        <pre style={preStyle}>
          {JSON.stringify(card.output ?? null, null, 2)}
        </pre>
      ) : (
        <Typography.Text
          type="danger"
          style={{
            fontSize: 12,
            display: "block",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
          }}
        >
          {card.errorMessage || card.errorCode || "-"}
        </Typography.Text>
      )}

      <div style={{ marginTop: 6 }}>
        <Button
          type="link"
          size="small"
          style={{ paddingInline: 0, height: "auto" }}
          onClick={() =>
            onNavigate(
              `/workspace/executions?traceId=${encodeURIComponent(card.traceId)}`,
            )
          }
        >
          {t("portalAgent.run.viewExecution")}{" "}
          <RightOutlined style={{ fontSize: 10 }} />
        </Button>
      </div>
    </div>
  );
}
