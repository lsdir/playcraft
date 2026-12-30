import {
  type PlaybookExecutionDetail,
  type PlaybookExecutionItem,
  type PlaybookExecutionLog,
  type PlaybookExecutionStatus,
  isPlaybookExecutionTerminal,
} from "@pc/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  App as AntdApp,
  Button,
  Descriptions,
  Drawer,
  Empty,
  Spin,
  Tag,
  Typography,
  theme,
} from "antd";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import {
  cancelPlaybookExecution,
  fetchPlaybookExecutionDetail,
  fetchPlaybookExecutions,
} from "../api/playbookExecutions.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import type { MessageKey } from "../preferences/messages.ts";

const { Text } = Typography;

const STATUS_TAG_COLOR: Record<PlaybookExecutionStatus, string> = {
  created: "default",
  pending: "gold",
  running: "processing",
  cancelling: "warning",
  succeeded: "success",
  failed: "error",
  cancelled: "default",
};

const LOG_LEVEL_COLOR: Record<PlaybookExecutionLog["level"], string> = {
  info: "blue",
  warn: "warning",
  error: "error",
};

interface PlaybookExecutionDetailDrawerProps {
  executionId: string | null;
  onClose: () => void;
  onFilterByTraceId?: (traceId: string) => void;
  onSelectExecution?: (id: string) => void;
  onExecutionMutated?: () => void;
}

export function PlaybookExecutionDetailDrawer({
  executionId,
  onClose,
  onFilterByTraceId,
  onSelectExecution,
  onExecutionMutated,
}: PlaybookExecutionDetailDrawerProps) {
  const { t } = useI18n();
  const { hasPermission } = useAuth();
  const { message, modal } = AntdApp.useApp();
  const { token } = theme.useToken();
  const queryClient = useQueryClient();
  const canCancelPermission = hasPermission("playbook:write");

  const detailQuery = useQuery({
    queryKey: ["playbook-execution-detail", executionId],
    queryFn: () => fetchPlaybookExecutionDetail(executionId ?? ""),
    enabled: Boolean(executionId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (!status || isPlaybookExecutionTerminal(status)) return false;
      return 1_000;
    },
  });

  const detail: PlaybookExecutionDetail | undefined = detailQuery.data;

  const cancelMutation = useMutation({
    mutationFn: () => cancelPlaybookExecution(executionId ?? ""),
    onSuccess(updated) {
      queryClient.setQueryData(
        ["playbook-execution-detail", updated.id],
        updated,
      );
      message.success(t("executions.msg.cancelSuccess"));
      onExecutionMutated?.();
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "executions.msg.cancelFailed"),
      );
    },
  });

  const traceQuery = useQuery({
    queryKey: ["playbook-execution-trace", detail?.traceId],
    queryFn: () =>
      fetchPlaybookExecutions({
        traceId: detail?.traceId,
        page: 1,
        pageSize: 100,
      }),
    enabled: Boolean(executionId && detail?.traceId),
  });

  const callChain = buildCallChain(traceQuery.data?.items ?? []);

  const formatDateTime = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString() : "—";

  const formatExecutor = (exec: PlaybookExecutionDetail["executor"]) => {
    if (!exec) return "—";
    return exec.ip ? `${exec.hostname} (${exec.ip})` : exec.hostname;
  };

  const renderContent = () => {
    if (detailQuery.isLoading) {
      return (
        <div
          style={{
            display: "flex",
            justifyContent: "center",
            padding: "48px 0",
          }}
        >
          <Spin />
        </div>
      );
    }
    if (!executionId) return null;
    if (detailQuery.isError) {
      return (
        <Alert
          type="error"
          showIcon
          message={t("executions.msg.loadDetailFailed")}
        />
      );
    }
    if (!detail) return null;

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        {(detail.status === "failed" || detail.status === "cancelled") &&
          detail.errorMessage && (
            <Alert
              type={detail.status === "cancelled" ? "warning" : "error"}
              showIcon
              message={
                detail.errorCode ||
                t(`executions.status.${detail.status}` as MessageKey)
              }
              description={detail.errorMessage}
            />
          )}

        <Descriptions column={2} size="small" bordered>
          <Descriptions.Item label={t("executions.col.playbook")} span={2}>
            <Text strong>{detail.playbookName}</Text>{" "}
            <Text type="secondary" code>
              {detail.playbookCode}
            </Text>
            {detail.versionNumber !== null && (
              <Tag style={{ marginLeft: 8 }}>v{detail.versionNumber}</Tag>
            )}
          </Descriptions.Item>
          <Descriptions.Item label={t("executions.col.status")}>
            <Tag color={STATUS_TAG_COLOR[detail.status]}>
              {t(`executions.status.${detail.status}` as MessageKey)}
            </Tag>
          </Descriptions.Item>
          <Descriptions.Item label={t("executions.col.source")}>
            {t(`executions.source.${detail.source}` as MessageKey)}
          </Descriptions.Item>
          <Descriptions.Item label={t("executions.col.duration")}>
            {detail.durationMs !== null ? `${detail.durationMs} ms` : "—"}
          </Descriptions.Item>
          <Descriptions.Item label={t("executions.col.createdBy")}>
            {detail.createdBy || "—"}
          </Descriptions.Item>
          <Descriptions.Item label={t("executions.col.executor")} span={2}>
            <Text code>{formatExecutor(detail.executor)}</Text>
          </Descriptions.Item>
          <Descriptions.Item label={t("executions.drawer.traceId")} span={2}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <Text code copyable>
                {detail.traceId}
              </Text>
              {onFilterByTraceId && (
                <Button
                  type="link"
                  size="small"
                  style={{ paddingInline: 0 }}
                  onClick={() => onFilterByTraceId(detail.traceId)}
                >
                  {t("executions.drawer.viewTrace")}
                </Button>
              )}
            </div>
          </Descriptions.Item>
          {detail.parentExecutionId && (
            <Descriptions.Item
              label={t("executions.drawer.parentExecutionId")}
              span={2}
            >
              {onSelectExecution ? (
                <Button
                  type="link"
                  size="small"
                  style={{ paddingInline: 0 }}
                  onClick={() =>
                    onSelectExecution(detail.parentExecutionId ?? "")
                  }
                >
                  <Text code>{detail.parentExecutionId}</Text>
                </Button>
              ) : (
                <Text code copyable>
                  {detail.parentExecutionId}
                </Text>
              )}
            </Descriptions.Item>
          )}
          <Descriptions.Item label={t("executions.col.createdAt")}>
            {formatDateTime(detail.createdAt)}
          </Descriptions.Item>
          <Descriptions.Item label={t("executions.drawer.startedAt")}>
            {formatDateTime(detail.startedAt)}
          </Descriptions.Item>
          <Descriptions.Item label={t("executions.drawer.finishedAt")} span={2}>
            {formatDateTime(detail.finishedAt)}
          </Descriptions.Item>
        </Descriptions>

        {callChain.length > 1 && (
          <div>
            <Text strong style={{ display: "block", marginBottom: 8 }}>
              {t("executions.drawer.callChain")}
            </Text>
            <div
              style={{
                background: token.colorFillQuaternary,
                border: `1px solid ${token.colorBorderSecondary}`,
                borderRadius: token.borderRadius,
                padding: 10,
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              {callChain.map(({ item, depth }) => {
                const isCurrent = item.id === detail.id;
                return (
                  <div
                    key={item.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      paddingLeft: depth * 18,
                      paddingBlock: 4,
                      paddingRight: 8,
                      borderRadius: token.borderRadiusSM,
                      background: isCurrent
                        ? token.colorPrimaryBg
                        : "transparent",
                    }}
                  >
                    <Tag
                      color={STATUS_TAG_COLOR[item.status]}
                      style={{ marginInlineEnd: 0 }}
                    >
                      {t(`executions.status.${item.status}` as MessageKey)}
                    </Tag>
                    {onSelectExecution && !isCurrent ? (
                      <Button
                        type="link"
                        size="small"
                        style={{ paddingInline: 0 }}
                        onClick={() => onSelectExecution(item.id)}
                      >
                        {item.playbookName}
                      </Button>
                    ) : (
                      <Text strong={isCurrent}>{item.playbookName}</Text>
                    )}
                    {item.versionNumber !== null && (
                      <Tag style={{ marginInlineEnd: 0 }}>
                        v{item.versionNumber}
                      </Tag>
                    )}
                    <Text
                      type="secondary"
                      style={{ marginLeft: "auto", fontSize: 12 }}
                    >
                      {item.durationMs !== null ? `${item.durationMs} ms` : "—"}
                    </Text>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <JsonSection
          title={t("executions.drawer.input")}
          value={detail.input}
          emptyText={t("executions.drawer.emptyJson")}
          background={token.colorFillQuaternary}
          borderColor={token.colorBorderSecondary}
        />

        <JsonSection
          title={t("executions.drawer.output")}
          value={detail.output}
          emptyText={t("executions.drawer.emptyJson")}
          background={token.colorFillQuaternary}
          borderColor={token.colorBorderSecondary}
        />

        <div>
          <Text strong style={{ display: "block", marginBottom: 8 }}>
            {t("executions.drawer.logs")}
          </Text>
          {detail.logs.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("executions.drawer.emptyLogs")}
            />
          ) : (
            <div
              style={{
                background: token.colorFillQuaternary,
                border: `1px solid ${token.colorBorderSecondary}`,
                borderRadius: token.borderRadius,
                padding: 12,
                maxHeight: 360,
                overflowY: "auto",
                fontFamily: "monospace",
                fontSize: 12,
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              {detail.logs.map((entry, idx) => (
                <div
                  key={`${entry.timestamp}-${idx}`}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                    borderBottom:
                      idx < detail.logs.length - 1
                        ? `1px solid ${token.colorBorderSecondary}`
                        : undefined,
                    paddingBottom: idx < detail.logs.length - 1 ? 8 : 0,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      flexWrap: "wrap",
                    }}
                  >
                    <Text type="secondary" style={{ fontSize: 11 }}>
                      {new Date(entry.timestamp).toLocaleTimeString()}
                    </Text>
                    <Tag
                      color={LOG_LEVEL_COLOR[entry.level]}
                      style={{ marginInlineEnd: 0 }}
                    >
                      {entry.level.toUpperCase()}
                    </Tag>
                    <span style={{ wordBreak: "break-word" }}>
                      {entry.message}
                    </span>
                  </div>
                  {entry.data !== undefined && entry.data !== null && (
                    <pre
                      style={{
                        margin: 0,
                        padding: "6px 8px",
                        background: token.colorBgContainer,
                        borderRadius: token.borderRadiusSM,
                        overflowX: "auto",
                        fontSize: 11,
                      }}
                    >
                      {JSON.stringify(entry.data, null, 2)}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  const canCancel =
    canCancelPermission &&
    detail !== undefined &&
    !isPlaybookExecutionTerminal(detail.status) &&
    detail.status !== "cancelling";

  return (
    <Drawer
      title={t("executions.drawer.title")}
      extra={
        canCancel ? (
          <Button
            danger
            size="small"
            loading={cancelMutation.isPending}
            onClick={() => {
              modal.confirm({
                title: t("executions.confirm.cancel"),
                okButtonProps: { danger: true },
                onOk: () => cancelMutation.mutateAsync(),
              });
            }}
          >
            {t("executions.action.cancel")}
          </Button>
        ) : null
      }
      open={Boolean(executionId)}
      onClose={onClose}
      width={720}
      destroyOnClose
    >
      {renderContent()}
    </Drawer>
  );
}

function JsonSection({
  title,
  value,
  emptyText,
  background,
  borderColor,
}: {
  title: string;
  value: Record<string, unknown> | null;
  emptyText: string;
  background: string;
  borderColor: string;
}) {
  return (
    <div>
      <Text strong style={{ display: "block", marginBottom: 8 }}>
        {title}
      </Text>
      {value === null ? (
        <Text type="secondary">{emptyText}</Text>
      ) : (
        <pre
          style={{
            margin: 0,
            padding: 12,
            background,
            border: `1px solid ${borderColor}`,
            borderRadius: 6,
            maxHeight: 240,
            overflow: "auto",
            fontSize: 12,
          }}
        >
          {JSON.stringify(value, null, 2)}
        </pre>
      )}
    </div>
  );
}

interface CallChainNode {
  item: PlaybookExecutionItem;
  depth: number;
}

function buildCallChain(
  items: readonly PlaybookExecutionItem[],
): CallChainNode[] {
  if (items.length <= 1) return [];
  const byId = new Set(items.map((item) => item.id));
  const childrenMap = new Map<string | null, PlaybookExecutionItem[]>();

  const sorted = [...items].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  for (const item of sorted) {
    const parentKey =
      item.parentExecutionId && byId.has(item.parentExecutionId)
        ? item.parentExecutionId
        : null;
    const list = childrenMap.get(parentKey) ?? [];
    list.push(item);
    childrenMap.set(parentKey, list);
  }

  const ordered: CallChainNode[] = [];
  const visited = new Set<string>();
  const walk = (parentId: string | null, depth: number) => {
    for (const child of childrenMap.get(parentId) ?? []) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      ordered.push({ item: child, depth });
      walk(child.id, depth + 1);
    }
  };
  walk(null, 0);
  return ordered;
}
