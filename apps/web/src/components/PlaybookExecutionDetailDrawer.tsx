import type {
  PlaybookExecutionDetail,
  PlaybookExecutionLog,
  PlaybookExecutionStatus,
} from "@pc/shared";
import { useQuery } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Empty,
  Spin,
  Tag,
  Typography,
  theme,
} from "antd";
import { fetchPlaybookExecutionDetail } from "../api/playbookExecutions.ts";
import { useI18n } from "../preferences/I18nContext.tsx";
import type { MessageKey } from "../preferences/messages.ts";

const { Text } = Typography;

const STATUS_TAG_COLOR: Record<PlaybookExecutionStatus, string> = {
  running: "processing",
  succeeded: "success",
  failed: "error",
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
}

export function PlaybookExecutionDetailDrawer({
  executionId,
  onClose,
  onFilterByTraceId,
  onSelectExecution,
}: PlaybookExecutionDetailDrawerProps) {
  const { t } = useI18n();
  const { token } = theme.useToken();

  const detailQuery = useQuery({
    queryKey: ["playbook-execution-detail", executionId],
    queryFn: () => fetchPlaybookExecutionDetail(executionId ?? ""),
    enabled: Boolean(executionId),
  });

  const detail: PlaybookExecutionDetail | undefined = detailQuery.data;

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
        {detail.status === "failed" && detail.errorMessage && (
          <Alert
            type="error"
            showIcon
            message={detail.errorCode || t("executions.status.failed")}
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
          <Descriptions.Item label={t("executions.drawer.finishedAt")}>
            {formatDateTime(detail.finishedAt)}
          </Descriptions.Item>
        </Descriptions>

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

  return (
    <Drawer
      title={t("executions.drawer.title")}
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
