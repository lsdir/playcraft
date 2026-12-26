import {
  CheckOutlined,
  ExclamationOutlined,
  LoadingOutlined,
  RedoOutlined,
  RightOutlined,
} from "@ant-design/icons";
import type {
  AgentBuildJobDetail,
  AgentBuildStageOutput,
  AgentBuildStageStatus,
  ClarifyRoundRecord,
} from "@pc/shared";
import {
  App as AntdApp,
  Button,
  Drawer,
  Space,
  Spin,
  Tag,
  Typography,
  theme,
} from "antd";
import { useEffect, useRef, useState } from "react";
import {
  cancelAgentBuildJob,
  fetchAgentBuildJob,
  retryAgentBuildJob,
} from "../api/agentBuild.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { useI18n } from "../preferences/I18nContext.tsx";
import { SopMarkdownPreview } from "./SopMarkdownPreview.tsx";

const { Text } = Typography;

export interface AgentBuildInitialInput {
  name: string;
  code: string;
  description?: string;
}

export interface AgentBuildProgressDrawerProps {
  readonly open: boolean;
  readonly jobId: string | null;
  readonly entityName?: string;
  readonly initialInput?: AgentBuildInitialInput | null;
  readonly canWrite?: boolean;
  readonly onClose: () => void;
  readonly onJobUpdated?: (job: AgentBuildJobDetail) => void;
  readonly onRetry?: (job: AgentBuildJobDetail) => void;
  readonly onOpenEntity: (targetId: string) => void;
}

function dotVisual(
  status: AgentBuildStageStatus,
  token: ReturnType<typeof theme.useToken>["token"],
) {
  if (status === "running") {
    return {
      bg: token.colorPrimaryBg,
      border: token.colorPrimary,
      color: token.colorPrimary,
      icon: <LoadingOutlined style={{ fontSize: 10 }} />,
    };
  }
  if (status === "passed") {
    return {
      bg: token.colorSuccessBg,
      border: token.colorSuccess,
      color: token.colorSuccess,
      icon: <CheckOutlined style={{ fontSize: 10 }} />,
    };
  }
  if (status === "failed") {
    return {
      bg: token.colorErrorBg,
      border: token.colorError,
      color: token.colorError,
      icon: <ExclamationOutlined style={{ fontSize: 10 }} />,
    };
  }
  return {
    bg: token.colorFillQuaternary,
    border: token.colorBorder,
    color: token.colorTextTertiary,
    icon: null,
  };
}

function extractSchemaRows(schema: Record<string, unknown>) {
  const props = schema.properties;
  if (!props || typeof props !== "object" || Array.isArray(props)) return [];
  return Object.entries(props as Record<string, Record<string, unknown>>).map(
    ([name, def]) => ({
      name,
      type: typeof def?.type === "string" ? def.type : "any",
      description: typeof def?.description === "string" ? def.description : "",
    }),
  );
}

function SchemaFieldList({
  title,
  rows,
  marginBottom,
  token,
}: {
  title: string;
  rows: ReturnType<typeof extractSchemaRows>;
  marginBottom?: number;
  token: ReturnType<typeof theme.useToken>["token"];
}) {
  return (
    <div style={{ marginBottom }}>
      <div
        style={{
          fontSize: 11,
          fontWeight: 600,
          color: token.colorTextTertiary,
          marginBottom: 4,
        }}
      >
        {title}
      </div>
      {rows.map((row) => (
        <div
          key={row.name}
          style={{
            display: "flex",
            gap: 8,
            padding: "4px 0",
            borderBottom: `1px solid ${token.colorBorderSecondary}`,
            fontSize: 12,
          }}
        >
          <Text
            style={{
              fontFamily: "ui-monospace, monospace",
              fontSize: 12,
              color: token.colorText,
            }}
          >
            {row.name}
          </Text>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {row.type}
          </Text>
          {row.description && (
            <Text type="secondary" ellipsis style={{ fontSize: 12, flex: 1 }}>
              {row.description}
            </Text>
          )}
        </div>
      ))}
    </div>
  );
}

function StageOutputPreview({
  output,
  markdownLabel,
  token,
}: {
  output: AgentBuildStageOutput;
  markdownLabel: string;
  token: ReturnType<typeof theme.useToken>["token"];
}) {
  const { t } = useI18n();
  const boxStyle = {
    borderTop: `1px solid ${token.colorBorderSecondary}`,
    paddingTop: 10,
    marginTop: 10,
    maxHeight: 260,
    overflowY: "auto" as const,
  };

  if (output.type === "markdown") {
    return (
      <div style={boxStyle}>
        <div
          style={{
            fontSize: 11,
            fontWeight: 600,
            color: token.colorTextTertiary,
            marginBottom: 6,
          }}
        >
          {markdownLabel}
        </div>
        <SopMarkdownPreview content={output.content} />
      </div>
    );
  }

  if (output.type === "spec") {
    const inputRows = extractSchemaRows(output.inputSchema);
    const outputRows = extractSchemaRows(output.outputSchema);
    return (
      <div style={boxStyle}>
        {inputRows.length > 0 && (
          <SchemaFieldList
            title={t("agentBuild.drawer.inputParams")}
            rows={inputRows}
            marginBottom={10}
            token={token}
          />
        )}
        {outputRows.length > 0 && (
          <SchemaFieldList
            title={t("agentBuild.drawer.outputParams")}
            rows={outputRows}
            marginBottom={output.testCases.length > 0 ? 10 : 0}
            token={token}
          />
        )}
        {output.testCases.length > 0 && (
          <div>
            <div
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: token.colorTextTertiary,
                marginBottom: 4,
              }}
            >
              {t("agentBuild.drawer.testCases")}
            </div>
            {output.testCases.map((tc) => (
              <div
                key={tc.id}
                style={{
                  padding: "4px 0",
                  fontSize: 12,
                  color: token.colorTextSecondary,
                }}
              >
                {tc.name}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (output.type === "code") {
    return (
      <div style={boxStyle}>
        <div
          style={{
            fontSize: 11,
            fontWeight: 600,
            color: token.colorTextTertiary,
            marginBottom: 6,
          }}
        >
          {t("agentBuild.drawer.codePreview")}
        </div>
        <pre
          style={{
            margin: 0,
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            fontSize: 11.5,
            lineHeight: 1.55,
            color: token.colorTextSecondary,
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
          }}
        >
          {output.content}
        </pre>
      </div>
    );
  }

  return (
    <div style={boxStyle}>
      <div
        style={{
          fontSize: 11,
          fontWeight: 600,
          color: token.colorTextTertiary,
          marginBottom: 6,
        }}
      >
        {t("agentBuild.drawer.connectorPreview")}
      </div>
      <Text
        style={{
          fontFamily: "ui-monospace, monospace",
          fontSize: 12,
          display: "block",
          wordBreak: "break-all",
        }}
      >
        {output.draft.config.method} {output.draft.config.url}
      </Text>
    </div>
  );
}

function ClarificationsPreview({
  initialInput,
  clarifications,
  token,
}: {
  initialInput?: AgentBuildInitialInput | null;
  clarifications: ClarifyRoundRecord[];
  token: ReturnType<typeof theme.useToken>["token"];
}) {
  const { t } = useI18n();
  const items = clarifications.flatMap((round) => round.answers);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {initialInput && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 4,
            paddingBottom: items.length > 0 ? 10 : 0,
            borderBottom:
              items.length > 0
                ? `1px solid ${token.colorBorderSecondary}`
                : "none",
          }}
        >
          <div style={{ fontSize: 12, color: token.colorText }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {t("agentBuild.drawer.nameLabel")}
            </Text>
            {initialInput.name}
          </div>
          <div style={{ fontSize: 12, color: token.colorTextSecondary }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {t("agentBuild.drawer.codeLabel")}
            </Text>
            <span style={{ fontFamily: "ui-monospace, monospace" }}>
              {initialInput.code}
            </span>
          </div>
          {initialInput.description?.trim() && (
            <div style={{ fontSize: 12, color: token.colorTextSecondary }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {t("agentBuild.drawer.descLabel")}
              </Text>
              {initialInput.description.trim()}
            </div>
          )}
        </div>
      )}
      {items.map((ans) => {
        const answerText = ans.skipped
          ? t("agentBuild.drawer.skipped")
          : [
              ...(ans.selectedOptions ?? []),
              ...(ans.text?.trim() ? [ans.text.trim()] : []),
            ].join("；") || "—";
        return (
          <div key={`${ans.questionId}-${ans.question}`}>
            <div
              style={{
                fontSize: 12.5,
                color: token.colorText,
                fontWeight: 500,
              }}
            >
              {ans.question}
            </div>
            <div
              style={{
                fontSize: 12,
                color: ans.skipped
                  ? token.colorTextTertiary
                  : token.colorTextSecondary,
                marginTop: 2,
              }}
            >
              {answerText}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function pickDefaultExpanded(next: AgentBuildJobDetail): string | null {
  const running = next.stages.find((s) => s.status === "running");
  if (running) return running.key;
  const failed = next.stages.find((s) => s.status === "failed");
  if (failed) return failed.key;
  return null;
}

export function AgentBuildProgressDrawer({
  open,
  jobId,
  entityName,
  initialInput,
  canWrite = false,
  onClose,
  onJobUpdated,
  onRetry,
  onOpenEntity,
}: AgentBuildProgressDrawerProps) {
  const { t } = useI18n();
  const { token } = theme.useToken();
  const { message } = AntdApp.useApp();
  const [job, setJob] = useState<AgentBuildJobDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [acting, setActing] = useState(false);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const onJobUpdatedRef = useRef(onJobUpdated);
  onJobUpdatedRef.current = onJobUpdated;

  const activeJobId = job?.id ?? jobId;
  const isActive = job?.status === "queued" || job?.status === "running";

  useEffect(() => {
    if (!open || !jobId) {
      setJob(null);
      setExpandedKey(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetchAgentBuildJob(jobId)
      .then((res) => {
        if (!cancelled) {
          setJob(res);
          setExpandedKey((prev) => prev ?? pickDefaultExpanded(res));
          onJobUpdatedRef.current?.(res);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          message.error(
            resolveApiErrorMessage(error, t, "playbooks.msg.saveFailed"),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, jobId, message, t]);

  useEffect(() => {
    if (!open || !activeJobId || !isActive) return;
    const timer = window.setInterval(() => {
      fetchAgentBuildJob(activeJobId)
        .then((res) => {
          setJob(res);
          onJobUpdatedRef.current?.(res);
        })
        .catch(() => {
          // ignore transient poll errors
        });
    }, 1800);
    return () => window.clearInterval(timer);
  }, [open, activeJobId, isActive]);

  const handleCancel = async () => {
    if (!activeJobId) return;
    setActing(true);
    try {
      const updated = await cancelAgentBuildJob(activeJobId);
      setJob(updated);
      onJobUpdated?.(updated);
      message.info(t("agentBuild.toast.cancelled"));
    } catch (error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.msg.saveFailed"),
      );
    } finally {
      setActing(false);
    }
  };

  const handleRetry = async () => {
    if (!job || !activeJobId) return;
    if (onRetry) {
      onRetry(job);
      return;
    }
    setActing(true);
    try {
      const next = await retryAgentBuildJob(activeJobId);
      setJob(next);
      setExpandedKey(pickDefaultExpanded(next));
      onJobUpdated?.(next);
      message.success(t("agentBuild.toast.restarted"));
    } catch (error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.msg.saveFailed"),
      );
    } finally {
      setActing(false);
    }
  };

  const statusTag = (() => {
    if (!job) return null;
    if (job.status === "queued" || job.status === "running") {
      return (
        <Tag
          color="processing"
          icon={<LoadingOutlined />}
          style={{ marginInlineEnd: 0 }}
        >
          {t("agentBuild.status.building")}
        </Tag>
      );
    }
    if (job.status === "succeeded") {
      return (
        <Tag color="success" style={{ marginInlineEnd: 0 }}>
          {t("agentBuild.status.completed")}
        </Tag>
      );
    }
    if (job.status === "cancelled") {
      return (
        <Tag style={{ marginInlineEnd: 0 }}>
          {t("agentBuild.status.cancelled")}
        </Tag>
      );
    }
    return (
      <Tag color="error" style={{ marginInlineEnd: 0 }}>
        {t("agentBuild.status.failed")}
      </Tag>
    );
  })();

  const showRequirementsStep =
    Boolean(initialInput) || (job?.clarifications.length ?? 0) > 0;
  const timelineItems = job
    ? [
        ...(showRequirementsStep
          ? [
              {
                key: "__clarifications__",
                label: t("agentBuild.drawer.requirements"),
                status: "passed" as const,
                liveText: undefined,
                events: [],
                output: undefined,
                isClarifications: true,
              },
            ]
          : []),
        ...job.stages.map((s) => ({ ...s, isClarifications: false })),
      ]
    : [];

  return (
    <Drawer
      open={open}
      width={520}
      title={
        <Space size={10}>
          <span>{entityName || t("agentBuild.drawer.title")}</span>
          {statusTag}
        </Space>
      }
      onClose={onClose}
      styles={{
        body: { padding: "22px 24px" },
        footer: { padding: "14px 24px" },
      }}
      footer={
        job && (
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              width: "100%",
            }}
          >
            <Space size={8}>
              {canWrite && isActive && (
                <Button
                  danger
                  loading={acting}
                  onClick={() => void handleCancel()}
                >
                  {t("agentBuild.action.cancelBuild")}
                </Button>
              )}
              {canWrite &&
                (job.status === "failed" || job.status === "cancelled") && (
                  <Button
                    icon={<RedoOutlined />}
                    loading={acting}
                    onClick={() => void handleRetry()}
                  >
                    {t("agentBuild.action.retry")}
                  </Button>
                )}
            </Space>
            {!isActive && (
              <Button
                type="primary"
                onClick={() => {
                  onClose();
                  onOpenEntity(job.targetId);
                }}
              >
                {t("agentBuild.action.open")}
              </Button>
            )}
          </div>
        )
      }
    >
      <Spin spinning={loading && !job}>
        {job && (
          <div style={{ display: "flex", flexDirection: "column" }}>
            {timelineItems.map((item, idx) => {
              const visual = dotVisual(item.status, token);
              const isLast = idx === timelineItems.length - 1;
              const hasBody =
                item.isClarifications ||
                (item.events?.length ?? 0) > 0 ||
                Boolean(item.output);
              const isExpanded = hasBody && expandedKey === item.key;

              return (
                <div
                  key={item.key}
                  style={{
                    position: "relative",
                    paddingBottom: isLast ? 0 : 12,
                  }}
                >
                  {!isLast && (
                    <span
                      aria-hidden="true"
                      style={{
                        position: "absolute",
                        left: 9,
                        top: 28,
                        bottom: 4,
                        width: 1.5,
                        background:
                          item.status === "passed"
                            ? token.colorSuccessBorder
                            : token.colorBorderSecondary,
                      }}
                    />
                  )}
                  <button
                    type="button"
                    disabled={!hasBody}
                    onClick={() =>
                      setExpandedKey((prev) =>
                        prev === item.key ? null : item.key,
                      )
                    }
                    style={{
                      width: "100%",
                      border: "none",
                      background: "transparent",
                      display: "flex",
                      alignItems: "center",
                      gap: 12,
                      padding: "6px 8px 6px 0",
                      borderRadius: token.borderRadius,
                      cursor: hasBody ? "pointer" : "default",
                      color: token.colorText,
                      textAlign: "left",
                      fontFamily: "inherit",
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: "50%",
                        flexShrink: 0,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        background: visual.bg,
                        border: `1.5px solid ${visual.border}`,
                        color: visual.color,
                        position: "relative",
                        zIndex: 1,
                      }}
                    >
                      {visual.icon}
                    </span>
                    <span
                      style={{
                        flex: 1,
                        fontSize: 14,
                        fontWeight: item.status === "pending" ? 400 : 500,
                        color:
                          item.status === "pending"
                            ? token.colorTextTertiary
                            : token.colorText,
                      }}
                    >
                      {item.label}
                    </span>
                    {item.liveText && (
                      <span
                        style={{
                          fontSize: 12,
                          color: token.colorPrimary,
                          marginRight: 2,
                        }}
                      >
                        {item.liveText}
                      </span>
                    )}
                    {hasBody && (
                      <RightOutlined
                        style={{
                          fontSize: 10,
                          color: isExpanded
                            ? token.colorTextSecondary
                            : token.colorTextTertiary,
                          transform: isExpanded ? "rotate(90deg)" : "none",
                          transition: "transform 0.18s ease",
                        }}
                      />
                    )}
                  </button>

                  {isExpanded && (
                    <div
                      style={{
                        margin: "4px 0 6px 32px",
                        padding: "12px 14px",
                        borderRadius: token.borderRadiusLG,
                        border: `1px solid ${token.colorBorderSecondary}`,
                        background: token.colorFillQuaternary,
                        fontSize: 12.5,
                        lineHeight: 1.6,
                        color: token.colorTextSecondary,
                      }}
                    >
                      {item.isClarifications ? (
                        <ClarificationsPreview
                          initialInput={initialInput}
                          clarifications={job.clarifications}
                          token={token}
                        />
                      ) : (
                        <>
                          {(item.events?.length ?? 0) > 0 && (
                            <div
                              style={{
                                display: "flex",
                                flexDirection: "column",
                                gap: 6,
                              }}
                            >
                              {item.events?.map((ev, evIdx) => (
                                <div
                                  key={`${evIdx}-${ev.text.slice(0, 12)}`}
                                  style={{
                                    display: "flex",
                                    alignItems: "baseline",
                                    gap: 8,
                                    color:
                                      ev.kind === "err"
                                        ? token.colorError
                                        : token.colorTextSecondary,
                                  }}
                                >
                                  <span
                                    aria-hidden="true"
                                    style={{
                                      width: 5,
                                      height: 5,
                                      borderRadius: "50%",
                                      flexShrink: 0,
                                      transform: "translateY(-1px)",
                                      background:
                                        ev.kind === "ok"
                                          ? token.colorSuccess
                                          : ev.kind === "err"
                                            ? token.colorError
                                            : token.colorTextTertiary,
                                    }}
                                  />
                                  <span>{ev.text}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          {item.output && (
                            <StageOutputPreview
                              output={item.output}
                              markdownLabel={
                                item.status === "failed"
                                  ? t("agentBuild.drawer.failureSummary")
                                  : item.key === "finalize"
                                    ? t("agentBuild.drawer.buildSummary")
                                    : t("agentBuild.drawer.sopPreview")
                              }
                              token={token}
                            />
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Spin>
    </Drawer>
  );
}
