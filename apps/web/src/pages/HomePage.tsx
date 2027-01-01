import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  FunctionOutlined,
  HistoryOutlined,
  KeyOutlined,
  RightOutlined,
} from "@ant-design/icons";
import { PageContainer } from "@ant-design/pro-components";
import {
  DASHBOARD_RANGES,
  type DashboardExecutionTrendPoint,
  type DashboardRange,
  type PlaybookExecutionSource,
  type PlaybookStatus,
} from "@pc/shared";
import { useQuery } from "@tanstack/react-query";
import {
  Button,
  Card,
  Col,
  Empty,
  Result,
  Row,
  Segmented,
  Skeleton,
  Space,
  Tag,
  Typography,
  theme,
} from "antd";
import type { ReactNode } from "react";
import { useState } from "react";
import {
  Navigate,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router";
import { getDashboardOverview } from "../api/dashboard.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { ExecutionSourceDonut } from "../components/ExecutionSourceDonut.tsx";
import { ExecutionTrendChart } from "../components/ExecutionTrendChart.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import type { MessageKey } from "../preferences/messages.ts";
import { withTenantQuery } from "../utils/urlQuery.ts";

export interface HomePageProps {
  readonly scope?: "all" | "workspace" | "integrations" | "access" | "system";
}

function parseDashboardRange(raw: string | null): DashboardRange {
  if (raw && (DASHBOARD_RANGES as readonly string[]).includes(raw)) {
    return raw as DashboardRange;
  }
  return "7d";
}

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${month}-${day} ${hour}:${minute}`;
}

function computeDeltaPercent(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  const pct = Math.round(((current - previous) / previous) * 100);
  return pct === 0 ? null : pct;
}

const SOURCE_LABEL_KEYS: Record<PlaybookExecutionSource, MessageKey> = {
  api: "home.source.api",
  test_run: "home.source.test_run",
  schedule: "home.source.schedule",
};

const PLAYBOOK_STATUS_META: Record<
  PlaybookStatus,
  { color: string; labelKey: MessageKey }
> = {
  published: { color: "success", labelKey: "home.status.published" },
  draft: { color: "default", labelKey: "home.status.draft" },
  disabled: { color: "error", labelKey: "home.status.disabled" },
};

const CARD_STYLE = { borderRadius: 12 } as const;
const KPI_BODY_STYLE = { padding: "18px 20px" } as const;

function MiniSparkline({
  trend,
  color,
  emptyColor,
}: {
  readonly trend: readonly DashboardExecutionTrendPoint[];
  readonly color: string;
  readonly emptyColor: string;
}) {
  const slice = trend.slice(-14);
  if (slice.length === 0) return null;
  const max = slice.reduce(
    (m, p) => Math.max(m, p.succeeded + p.failed + p.cancelled),
    0,
  );
  return (
    <div
      style={{
        display: "flex",
        alignItems: "flex-end",
        gap: 2.5,
        height: 28,
        width: 78,
        flexShrink: 0,
      }}
    >
      {slice.map((point) => {
        const total = point.succeeded + point.failed + point.cancelled;
        const pct =
          max > 0 && total > 0 ? Math.max(16, (total / max) * 100) : 12;
        return (
          <span
            key={point.bucket}
            style={{
              flex: 1,
              height: `${pct}%`,
              borderRadius: 2,
              background: total > 0 ? color : emptyColor,
              opacity: total > 0 ? 0.85 : 0.45,
            }}
          />
        );
      })}
    </div>
  );
}

function SegmentedBar({
  segments,
  bg,
}: {
  readonly segments: readonly {
    readonly value: number;
    readonly color: string;
  }[];
  readonly bg: string;
}) {
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  return (
    <div
      style={{
        height: 5,
        width: "100%",
        borderRadius: 999,
        overflow: "hidden",
        background: bg,
        display: "flex",
        gap: 1.5,
      }}
    >
      {total > 0 &&
        segments
          .filter((s) => s.value > 0)
          .map((seg, i) => (
            <span
              key={`${seg.color}-${i}`}
              style={{
                width: `${(seg.value / total) * 100}%`,
                height: "100%",
                background: seg.color,
              }}
            />
          ))}
    </div>
  );
}

function LegendStat({
  color,
  label,
  value,
}: {
  readonly color: string;
  readonly label: string;
  readonly value: number;
}) {
  const { token } = theme.useToken();
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        fontSize: 12,
        color: token.colorTextSecondary,
        fontVariantNumeric: "tabular-nums",
      }}
    >
      <span
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: color,
        }}
      />
      <span>{label}</span>
      <span style={{ color: token.colorText, fontWeight: 500 }}>{value}</span>
    </span>
  );
}

function InteractiveListRow({
  children,
  onClick,
  showDivider,
}: {
  readonly children: ReactNode;
  readonly onClick: () => void;
  readonly showDivider: boolean;
}) {
  const { token } = theme.useToken();
  const [hovered, setHovered] = useState(false);

  return (
    <div
      style={{
        borderBottom: showDivider
          ? `1px solid ${token.colorBorderSecondary}`
          : "none",
      }}
    >
      <button
        type="button"
        onClick={onClick}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
          width: "100%",
          border: "none",
          background: hovered ? token.colorFillTertiary : "transparent",
          borderRadius: 10,
          padding: "11px 10px",
          marginBlock: 2,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          cursor: "pointer",
          textAlign: "left",
          transition: "background 0.15s ease",
        }}
      >
        {children}
        <RightOutlined
          style={{
            fontSize: 11,
            color: token.colorTextTertiary,
            opacity: hovered ? 1 : 0.4,
            transform: hovered ? "translateX(2px)" : "none",
            transition: "opacity 0.15s ease, transform 0.15s ease",
            flexShrink: 0,
          }}
        />
      </button>
    </div>
  );
}

export function HomePage({ scope = "all" }: HomePageProps) {
  const { user, hasPermission } = useAuth();
  const { t } = useI18n();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const suffix = location.search;
  const activeTenantCode = user?.currentTenant?.code ?? "";

  const allow = (target: NonNullable<HomePageProps["scope"]>) =>
    scope === target;

  if (allow("workspace")) {
    if (hasPermission("playbook:read")) {
      return <Navigate to={`/workspace/playbooks${suffix}`} replace />;
    }
    if (hasPermission("playbook_execution:read")) {
      return <Navigate to={`/workspace/executions${suffix}`} replace />;
    }
  }

  if (allow("integrations")) {
    if (hasPermission("connector:read")) {
      return <Navigate to={`/integrations/connectors${suffix}`} replace />;
    }
    if (hasPermission("model:read")) {
      return <Navigate to={`/integrations/models${suffix}`} replace />;
    }
    if (hasPermission("variable:read")) {
      return <Navigate to={`/integrations/variables${suffix}`} replace />;
    }
  }

  if (allow("access")) {
    if (hasPermission("member:read")) {
      return <Navigate to={`/access/members${suffix}`} replace />;
    }
    if (hasPermission("role:read")) {
      return <Navigate to={`/access/roles${suffix}`} replace />;
    }
    if (hasPermission("user:read")) {
      return <Navigate to={`/access/users${suffix}`} replace />;
    }
    if (hasPermission("tenant:read")) {
      return <Navigate to={`/access/tenants${suffix}`} replace />;
    }
    if (hasPermission("app_credential:read")) {
      return <Navigate to={`/access/app-credentials${suffix}`} replace />;
    }
  }

  if (allow("system")) {
    if (hasPermission("job:read")) {
      return <Navigate to={`/system/jobs${suffix}`} replace />;
    }
    if (hasPermission("operation_log:read")) {
      return <Navigate to={`/system/operation-logs${suffix}`} replace />;
    }
  }

  const canExec = hasPermission("playbook_execution:read");
  const canPlaybook = hasPermission("playbook:read");
  const canConnector = hasPermission("connector:read");
  const canModel = hasPermission("model:read");
  const canVariable = hasPermission("variable:read");
  const hasDashboardAccess = canExec || canPlaybook || canConnector || canModel;

  const range = parseDashboardRange(searchParams.get("range"));
  const overviewQuery = useQuery({
    queryKey: ["dashboard-overview", user?.tenantId ?? "", range],
    queryFn: () => getDashboardOverview(range),
    enabled: scope === "all" && hasDashboardAccess && Boolean(user?.tenantId),
  });

  if (scope !== "all" || !hasDashboardAccess) {
    return (
      <PageContainer title={false}>
        <Card style={CARD_STYLE}>
          <Result
            status="info"
            title={t("home.welcome", {
              name: user?.nickName || user?.username || "",
            })}
            subTitle={t("home.noRoleSubtitle")}
            extra={
              <Button type="primary" onClick={() => navigate("/profile")}>
                {t("userMenu.profile")}
              </Button>
            }
          />
        </Card>
      </PageContainer>
    );
  }

  const data = overviewQuery.data;
  const exec = data?.executions ?? null;
  const pb = data?.playbooks ?? null;
  const conn = data?.connectors ?? null;
  const model = data?.models ?? null;
  const execDelta = exec
    ? computeDeltaPercent(exec.total, exec.previousTotal)
    : null;

  const handleRangeChange = (nextRange: DashboardRange) => {
    const next = new URLSearchParams(searchParams);
    if (nextRange === "7d") {
      next.delete("range");
    } else {
      next.set("range", nextRange);
    }
    setSearchParams(next, { replace: true });
  };

  const toScopedPath = (path: string) =>
    withTenantQuery(path, activeTenantCode);

  const kpiNumberStyle = {
    fontSize: 30,
    fontWeight: 600,
    lineHeight: 1.15,
    letterSpacing: "-0.02em",
    color: token.colorTextHeading,
    fontVariantNumeric: "tabular-nums" as const,
  };

  return (
    <PageContainer title={false}>
      <div
        style={{
          maxWidth: 1440,
          margin: "0 auto",
          display: "flex",
          flexDirection: "column",
          gap: 16,
          paddingTop: 4,
          paddingBottom: 16,
        }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            marginBottom: 2,
          }}
        >
          <Space size={10} align="center" wrap>
            <Typography.Title
              level={4}
              style={{ margin: 0, letterSpacing: "-0.01em" }}
            >
              {t("home.welcome", {
                name: user?.nickName || user?.username || "",
              })}
            </Typography.Title>
            {user?.currentTenant?.name && (
              <Tag
                bordered={false}
                style={{
                  marginInlineEnd: 0,
                  background: token.colorFillSecondary,
                  color: token.colorTextSecondary,
                }}
              >
                {user.currentTenant.name}
              </Tag>
            )}
          </Space>

          <Space wrap size={10}>
            {canExec && (
              <Segmented<DashboardRange>
                value={range}
                onChange={handleRangeChange}
                options={DASHBOARD_RANGES.map((value) => ({
                  value,
                  label: t(`home.range.${value}`),
                }))}
              />
            )}
            <Space size={8} wrap>
              {canVariable && (
                <Button
                  icon={<KeyOutlined />}
                  onClick={() =>
                    navigate(toScopedPath("/integrations/variables"))
                  }
                >
                  {t("home.action.variables")}
                </Button>
              )}
              {canExec && (
                <Button
                  icon={<HistoryOutlined />}
                  onClick={() =>
                    navigate(toScopedPath("/workspace/executions"))
                  }
                >
                  {t("home.action.executions")}
                </Button>
              )}
              {canPlaybook && (
                <Button
                  type="primary"
                  icon={<FunctionOutlined />}
                  onClick={() => navigate(toScopedPath("/workspace/playbooks"))}
                >
                  {t("home.action.playbooks")}
                </Button>
              )}
            </Space>
          </Space>
        </div>

        {overviewQuery.isError ? (
          <Card style={CARD_STYLE}>
            <Result
              status="error"
              title={t("home.loadError")}
              extra={
                <Button type="primary" onClick={() => overviewQuery.refetch()}>
                  {t("home.retry")}
                </Button>
              }
            />
          </Card>
        ) : overviewQuery.isLoading ? (
          <>
            <Row gutter={[16, 16]}>
              {[1, 2, 3, 4].map((key) => (
                <Col key={key} xs={24} sm={12} xl={6}>
                  <Card style={CARD_STYLE} styles={{ body: KPI_BODY_STYLE }}>
                    <Skeleton active paragraph={{ rows: 2 }} />
                  </Card>
                </Col>
              ))}
            </Row>
            <Row gutter={[16, 16]}>
              <Col xs={24} lg={16}>
                <Card style={CARD_STYLE}>
                  <Skeleton active paragraph={{ rows: 6 }} />
                </Card>
              </Col>
              <Col xs={24} lg={8}>
                <Card style={CARD_STYLE}>
                  <Skeleton active paragraph={{ rows: 6 }} />
                </Card>
              </Col>
            </Row>
          </>
        ) : (
          <>
            {/* KPI Row */}
            <Row gutter={[16, 16]}>
              {exec && (
                <Col xs={24} sm={12} xl={6}>
                  <Card
                    style={{ ...CARD_STYLE, height: "100%" }}
                    styles={{ body: KPI_BODY_STYLE }}
                  >
                    <Typography.Text
                      type="secondary"
                      style={{
                        fontSize: 13,
                        fontWeight: 500,
                        display: "block",
                        marginBottom: 12,
                      }}
                    >
                      {t("home.kpi.executions")}
                    </Typography.Text>

                    <div
                      style={{
                        display: "flex",
                        alignItems: "flex-end",
                        justifyContent: "space-between",
                        gap: 12,
                        marginBottom: 14,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "baseline",
                          gap: 8,
                        }}
                      >
                        <span style={kpiNumberStyle}>{exec.total}</span>
                        {execDelta !== null && (
                          <Tag
                            bordered={false}
                            color={execDelta > 0 ? "success" : "default"}
                            style={{ marginInlineEnd: 0, fontSize: 11 }}
                          >
                            {execDelta > 0 ? (
                              <ArrowUpOutlined />
                            ) : (
                              <ArrowDownOutlined />
                            )}{" "}
                            {Math.abs(execDelta)}%
                          </Tag>
                        )}
                      </div>
                      <MiniSparkline
                        trend={exec.trend}
                        color={token.colorPrimary}
                        emptyColor={token.colorFillSecondary}
                      />
                    </div>

                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 12,
                        color: token.colorTextSecondary,
                      }}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: "50%",
                          background:
                            exec.active > 0
                              ? token.colorPrimary
                              : token.colorTextQuaternary,
                        }}
                      />
                      <span>
                        {t("home.kpi.executionsActive", { count: exec.active })}
                      </span>
                    </div>
                  </Card>
                </Col>
              )}

              {exec && (
                <Col xs={24} sm={12} xl={6}>
                  <Card
                    style={{ ...CARD_STYLE, height: "100%" }}
                    styles={{ body: KPI_BODY_STYLE }}
                  >
                    <Typography.Text
                      type="secondary"
                      style={{
                        fontSize: 13,
                        fontWeight: 500,
                        display: "block",
                        marginBottom: 12,
                      }}
                    >
                      {t("home.kpi.successRate")}
                    </Typography.Text>

                    <div style={{ marginBottom: 12 }}>
                      <span
                        style={{
                          ...kpiNumberStyle,
                          color:
                            exec.successRate !== null && exec.successRate < 90
                              ? token.colorError
                              : token.colorTextHeading,
                        }}
                      >
                        {exec.successRate !== null
                          ? `${exec.successRate}%`
                          : "-"}
                      </span>
                    </div>

                    <div style={{ marginBottom: 10 }}>
                      <SegmentedBar
                        bg={token.colorFillSecondary}
                        segments={[
                          { value: exec.succeeded, color: token.colorSuccess },
                          { value: exec.failed, color: token.colorError },
                          {
                            value: exec.cancelled,
                            color: token.colorTextQuaternary,
                          },
                        ]}
                      />
                    </div>

                    <Typography.Text
                      type="secondary"
                      style={{
                        fontSize: 12,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {t("home.kpi.failedCount", { count: exec.failed })}
                      {exec.avgDurationMs !== null
                        ? ` · ${t("home.kpi.avgDuration", { ms: exec.avgDurationMs })}`
                        : ""}
                    </Typography.Text>
                  </Card>
                </Col>
              )}

              {pb && (
                <Col xs={24} sm={12} xl={6}>
                  <Card
                    style={{ ...CARD_STYLE, height: "100%" }}
                    styles={{ body: KPI_BODY_STYLE }}
                  >
                    <Typography.Text
                      type="secondary"
                      style={{
                        fontSize: 13,
                        fontWeight: 500,
                        display: "block",
                        marginBottom: 12,
                      }}
                    >
                      {t("home.kpi.publishedPlaybooks")}
                    </Typography.Text>

                    <div style={{ marginBottom: 12 }}>
                      <span style={kpiNumberStyle}>{pb.published}</span>
                    </div>

                    <div style={{ marginBottom: 10 }}>
                      <SegmentedBar
                        bg={token.colorFillSecondary}
                        segments={[
                          { value: pb.published, color: token.colorSuccess },
                          {
                            value: pb.draft,
                            color: token.colorTextQuaternary,
                          },
                          { value: pb.disabled, color: token.colorError },
                        ]}
                      />
                    </div>

                    <Typography.Text
                      type="secondary"
                      style={{
                        fontSize: 12,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {t("home.kpi.playbookBreakdown", {
                        total: pb.total,
                        draft: pb.draft,
                      })}
                    </Typography.Text>
                  </Card>
                </Col>
              )}

              {(conn || model) && (
                <Col xs={24} sm={12} xl={6}>
                  <Card
                    style={{ ...CARD_STYLE, height: "100%" }}
                    styles={{ body: KPI_BODY_STYLE }}
                  >
                    <Typography.Text
                      type="secondary"
                      style={{
                        fontSize: 13,
                        fontWeight: 500,
                        display: "block",
                        marginBottom: 12,
                      }}
                    >
                      {conn && model
                        ? t("home.kpi.connectorsModels")
                        : conn
                          ? t("home.kpi.connectorsOnly")
                          : t("home.kpi.modelsOnly")}
                    </Typography.Text>

                    {conn && model ? (
                      <div
                        style={{
                          display: "flex",
                          alignItems: "stretch",
                          gap: 16,
                        }}
                      >
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={kpiNumberStyle}>{conn.enabled}</div>
                          <Typography.Text
                            type="secondary"
                            style={{
                              fontSize: 12,
                              display: "block",
                              marginTop: 8,
                              fontVariantNumeric: "tabular-nums",
                            }}
                          >
                            {t("home.kpi.connectorsSummary", {
                              enabled: conn.enabled,
                              total: conn.total,
                            })}
                          </Typography.Text>
                        </div>
                        <div
                          style={{
                            width: 1,
                            background: token.colorBorderSecondary,
                          }}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={kpiNumberStyle}>{model.modelCount}</div>
                          <Typography.Text
                            type="secondary"
                            style={{
                              fontSize: 12,
                              display: "block",
                              marginTop: 8,
                              fontVariantNumeric: "tabular-nums",
                            }}
                          >
                            {t("home.kpi.modelsSummary", {
                              count: model.modelCount,
                            })}
                          </Typography.Text>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div style={{ ...kpiNumberStyle, marginBottom: 12 }}>
                          {conn ? conn.enabled : (model?.modelCount ?? 0)}
                        </div>
                        <Typography.Text
                          type="secondary"
                          style={{
                            fontSize: 12,
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {conn
                            ? t("home.kpi.connectorsSummary", {
                                enabled: conn.enabled,
                                total: conn.total,
                              })
                            : t("home.kpi.modelsSummary", {
                                count: model?.modelCount ?? 0,
                              })}
                        </Typography.Text>
                      </>
                    )}
                  </Card>
                </Col>
              )}
            </Row>

            {/* Analytics Row */}
            {exec && (
              <Row gutter={[16, 16]}>
                <Col xs={24} lg={16}>
                  <Card
                    style={{ ...CARD_STYLE, height: "100%" }}
                    title={t("home.chart.trend")}
                    extra={
                      <Space size={14} wrap>
                        <LegendStat
                          color={token.colorSuccess}
                          label={t("home.chart.succeeded")}
                          value={exec.succeeded}
                        />
                        <LegendStat
                          color={token.colorError}
                          label={t("home.chart.failed")}
                          value={exec.failed}
                        />
                        <LegendStat
                          color={token.colorTextQuaternary}
                          label={t("home.chart.cancelled")}
                          value={exec.cancelled}
                        />
                      </Space>
                    }
                  >
                    <ExecutionTrendChart data={exec.trend} range={range} />
                  </Card>
                </Col>

                <Col xs={24} lg={8}>
                  <Card
                    style={{ ...CARD_STYLE, height: "100%" }}
                    title={t("home.chart.sources")}
                  >
                    <ExecutionSourceDonut sources={exec.sources} />
                  </Card>
                </Col>
              </Row>
            )}

            {/* Operational Lists Row */}
            {(exec || pb) && (
              <Row gutter={[16, 16]}>
                {exec && (
                  <Col xs={24} lg={pb ? 12 : 24}>
                    <Card
                      style={{ ...CARD_STYLE, height: "100%" }}
                      styles={{ body: { padding: "8px 14px 12px" } }}
                      title={
                        <Space size={8}>
                          <span>{t("home.list.recentFailures")}</span>
                          {exec.recentFailures.length > 0 && (
                            <Tag
                              bordered={false}
                              color="error"
                              style={{ marginInlineEnd: 0 }}
                            >
                              {exec.recentFailures.length}
                            </Tag>
                          )}
                        </Space>
                      }
                      extra={
                        <Button
                          type="link"
                          size="small"
                          style={{ paddingInline: 0 }}
                          onClick={() =>
                            navigate(
                              toScopedPath(
                                "/workspace/executions?status=failed",
                              ),
                            )
                          }
                        >
                          {t("home.list.viewAll")}
                        </Button>
                      }
                    >
                      {exec.recentFailures.length === 0 ? (
                        <div style={{ paddingBlock: 28 }}>
                          <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description={t("home.list.emptyFailures")}
                          />
                        </div>
                      ) : (
                        <div>
                          {exec.recentFailures.map((item, idx) => (
                            <InteractiveListRow
                              key={item.id}
                              showDivider={idx < exec.recentFailures.length - 1}
                              onClick={() =>
                                navigate(
                                  toScopedPath(
                                    `/workspace/executions?status=failed&traceId=${encodeURIComponent(item.traceId)}`,
                                  ),
                                )
                              }
                            >
                              <div
                                style={{
                                  minWidth: 0,
                                  flex: 1,
                                }}
                              >
                                <div
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 8,
                                    minWidth: 0,
                                  }}
                                >
                                  <Typography.Text
                                    strong
                                    ellipsis
                                    style={{ fontSize: 13 }}
                                  >
                                    {item.playbookName}
                                  </Typography.Text>
                                  <Tag
                                    bordered={false}
                                    style={{
                                      marginInlineEnd: 0,
                                      fontSize: 11,
                                      lineHeight: "18px",
                                    }}
                                  >
                                    {t(SOURCE_LABEL_KEYS[item.source])}
                                  </Tag>
                                </div>
                                <Typography.Text
                                  type="secondary"
                                  ellipsis
                                  style={{
                                    fontSize: 12,
                                    display: "block",
                                    marginTop: 2,
                                  }}
                                >
                                  {item.errorMessage ||
                                    item.errorCode ||
                                    item.traceId}
                                </Typography.Text>
                              </div>
                              <div
                                style={{
                                  textAlign: "right",
                                  flexShrink: 0,
                                  fontVariantNumeric: "tabular-nums",
                                }}
                              >
                                <div
                                  style={{
                                    fontSize: 12,
                                    color: token.colorTextSecondary,
                                  }}
                                >
                                  {formatShortTime(item.createdAt)}
                                </div>
                                {item.durationMs !== null && (
                                  <div
                                    style={{
                                      fontSize: 11,
                                      color: token.colorTextTertiary,
                                      marginTop: 2,
                                    }}
                                  >
                                    {item.durationMs} ms
                                  </div>
                                )}
                              </div>
                            </InteractiveListRow>
                          ))}
                        </div>
                      )}
                    </Card>
                  </Col>
                )}

                {pb && (
                  <Col xs={24} lg={exec ? 12 : 24}>
                    <Card
                      style={{ ...CARD_STYLE, height: "100%" }}
                      styles={{ body: { padding: "8px 14px 12px" } }}
                      title={t("home.list.recentPlaybooks")}
                      extra={
                        <Button
                          type="link"
                          size="small"
                          style={{ paddingInline: 0 }}
                          onClick={() =>
                            navigate(toScopedPath("/workspace/playbooks"))
                          }
                        >
                          {t("home.list.viewAll")}
                        </Button>
                      }
                    >
                      {pb.recentUpdated.length === 0 ? (
                        <div style={{ paddingBlock: 28 }}>
                          <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description={t("home.list.emptyPlaybooks")}
                          />
                        </div>
                      ) : (
                        <div>
                          {pb.recentUpdated.map((item, idx) => {
                            const statusMeta =
                              PLAYBOOK_STATUS_META[item.status];
                            const target =
                              item.status === "draft"
                                ? `/workspace/playbooks/edit?id=${encodeURIComponent(item.id)}`
                                : `/workspace/playbooks/detail?id=${encodeURIComponent(item.id)}`;
                            return (
                              <InteractiveListRow
                                key={item.id}
                                showDivider={idx < pb.recentUpdated.length - 1}
                                onClick={() => navigate(toScopedPath(target))}
                              >
                                <div style={{ minWidth: 0, flex: 1 }}>
                                  <div
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: 8,
                                      minWidth: 0,
                                    }}
                                  >
                                    <Typography.Text
                                      strong
                                      ellipsis
                                      style={{ fontSize: 13 }}
                                    >
                                      {item.name}
                                    </Typography.Text>
                                    <Tag
                                      color={statusMeta.color}
                                      bordered={false}
                                      style={{
                                        marginInlineEnd: 0,
                                        fontSize: 11,
                                        lineHeight: "18px",
                                      }}
                                    >
                                      {t(statusMeta.labelKey)}
                                    </Tag>
                                  </div>
                                  <Typography.Text
                                    type="secondary"
                                    ellipsis
                                    style={{
                                      fontSize: 12,
                                      display: "block",
                                      marginTop: 2,
                                      fontFamily: token.fontFamilyCode,
                                    }}
                                  >
                                    {item.code}
                                  </Typography.Text>
                                </div>
                                <Typography.Text
                                  type="secondary"
                                  style={{
                                    fontSize: 12,
                                    flexShrink: 0,
                                    fontVariantNumeric: "tabular-nums",
                                  }}
                                >
                                  {formatShortTime(item.updatedAt)}
                                </Typography.Text>
                              </InteractiveListRow>
                            );
                          })}
                        </div>
                      )}
                    </Card>
                  </Col>
                )}
              </Row>
            )}
          </>
        )}
      </div>
    </PageContainer>
  );
}
