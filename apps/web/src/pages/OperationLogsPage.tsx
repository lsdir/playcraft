import {
  type ActionType,
  PageContainer,
  type ProColumns,
  type ProFormInstance,
  ProTable,
} from "@ant-design/pro-components";
import {
  OPERATION_LOG_ACTIONS,
  OPERATION_LOG_OUTCOMES,
  type OperationLogItem,
  type OperationLogOutcome,
} from "@pc/shared";
import {
  App as AntdApp,
  Button,
  Descriptions,
  Drawer,
  Space,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { fetchOperationLogs } from "../api/admin.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { useI18n } from "../preferences/I18nContext.tsx";
import type { MessageKey } from "../preferences/messages.ts";
import {
  buildCleanSearchParams,
  parseEnumParam,
  parsePositiveInt,
} from "../utils/urlQuery.ts";

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 20;

const METHOD_COLOR: Record<string, string> = {
  POST: "blue",
  PUT: "cyan",
  PATCH: "purple",
  DELETE: "red",
};

const { Text } = Typography;

function parseValidDateParam(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return parsed.toISOString();
}

function toIsoString(raw: unknown): string | undefined {
  if (typeof raw === "string" && raw.trim()) {
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
  }
  if (
    raw &&
    typeof raw === "object" &&
    "toISOString" in raw &&
    typeof (raw as { toISOString: unknown }).toISOString === "function"
  ) {
    return (raw as { toISOString: () => string }).toISOString();
  }
  return undefined;
}

export function OperationLogsPage() {
  const { t } = useI18n();
  const { token } = theme.useToken();
  const { message } = AntdApp.useApp();
  const actionRef = useRef<ActionType | undefined>(undefined);
  const searchFormRef = useRef<ProFormInstance | undefined>(undefined);
  const [searchParams, setSearchParams] = useSearchParams();
  const [detailLog, setDetailLog] = useState<OperationLogItem | null>(null);

  const urlQuery = useMemo(
    () => ({
      action: searchParams.get("action")?.trim() || undefined,
      username: searchParams.get("username")?.trim() || undefined,
      outcome: parseEnumParam(
        searchParams.get("outcome"),
        OPERATION_LOG_OUTCOMES,
      ),
      from: parseValidDateParam(searchParams.get("from")),
      to: parseValidDateParam(searchParams.get("to")),
      page: parsePositiveInt(searchParams.get("page"), DEFAULT_PAGE),
      pageSize: parsePositiveInt(
        searchParams.get("pageSize"),
        DEFAULT_PAGE_SIZE,
        100,
      ),
    }),
    [searchParams],
  );

  useEffect(() => {
    searchFormRef.current?.setFieldsValue({
      action: urlQuery.action,
      username: urlQuery.username,
      outcome: urlQuery.outcome,
      dateRange:
        urlQuery.from && urlQuery.to ? [urlQuery.from, urlQuery.to] : undefined,
    });
  }, [
    urlQuery.action,
    urlQuery.username,
    urlQuery.outcome,
    urlQuery.from,
    urlQuery.to,
  ]);

  const updateUrlQuery = (patch: {
    action?: string;
    username?: string;
    outcome?: OperationLogOutcome;
    from?: string;
    to?: string;
    page?: number;
    pageSize?: number;
  }) => {
    const next = buildCleanSearchParams(
      patch,
      {
        page: DEFAULT_PAGE,
        pageSize: DEFAULT_PAGE_SIZE,
      },
      searchParams,
    );
    setSearchParams(next, { replace: true });
  };

  const actionValueEnum = useMemo(() => {
    const map: Record<string, { text: string }> = {};
    for (const action of OPERATION_LOG_ACTIONS) {
      const key: MessageKey = `opAction.${action}`;
      map[action] = { text: t(key) };
    }
    return map;
  }, [t]);

  const formatActionLabel = (action: string): string => {
    const key = `opAction.${action}` as MessageKey;
    return actionValueEnum[action]?.text ?? t(key) ?? action;
  };

  const columns: ProColumns<OperationLogItem>[] = [
    {
      title: t("opLogs.col.time"),
      dataIndex: "createdAt",
      valueType: "dateTime",
      search: false,
      width: 180,
    },
    {
      title: t("opLogs.col.time"),
      dataIndex: "dateRange",
      valueType: "dateTimeRange",
      hideInTable: true,
    },
    {
      title: t("opLogs.col.username"),
      dataIndex: "username",
      width: 140,
      render: (_, record) => record.username || <Text type="secondary">-</Text>,
    },
    {
      title: t("opLogs.col.action"),
      dataIndex: "action",
      valueType: "select",
      valueEnum: actionValueEnum,
      width: 160,
      render: (_, record) => (
        <Tooltip title={record.action}>
          <Tag color="geekblue">{formatActionLabel(record.action)}</Tag>
        </Tooltip>
      ),
    },
    {
      title: t("opLogs.col.request"),
      dataIndex: "path",
      search: false,
      ellipsis: true,
      render: (_, record) => (
        <Space size={6}>
          <Tag color={METHOD_COLOR[record.method] ?? "default"}>
            {record.method}
          </Tag>
          <Text code>{record.path}</Text>
        </Space>
      ),
    },
    {
      title: t("opLogs.col.outcome"),
      dataIndex: "outcome",
      valueType: "select",
      width: 130,
      valueEnum: {
        success: { text: t("opLogs.outcome.success"), status: "Success" },
        failure: { text: t("opLogs.outcome.failure"), status: "Error" },
      },
      render: (_, record) => (
        <Space size={4}>
          <Tag color={record.outcome === "success" ? "green" : "red"}>
            {record.outcome === "success"
              ? t("opLogs.outcome.success")
              : t("opLogs.outcome.failure")}
          </Tag>
          <Text type="secondary">{record.statusCode}</Text>
        </Space>
      ),
    },
    {
      title: t("opLogs.col.duration"),
      dataIndex: "durationMs",
      search: false,
      width: 96,
      render: (_, record) => `${record.durationMs} ms`,
    },
    {
      title: t("opLogs.col.ip"),
      dataIndex: "ip",
      search: false,
      width: 140,
      render: (_, record) => record.ip || <Text type="secondary">-</Text>,
    },
    {
      title: t("opLogs.col.actions"),
      valueType: "option",
      key: "option",
      fixed: "right",
      width: 80,
      render: (_, record) => [
        <Button
          key="detail"
          type="link"
          size="small"
          onClick={() => setDetailLog(record)}
        >
          {t("opLogs.action.detail")}
        </Button>,
      ],
    },
  ];

  const payloadBoxStyle = {
    margin: 0,
    padding: 12,
    borderRadius: token.borderRadius,
    background: token.colorFillAlter,
    border: `1px solid ${token.colorBorderSecondary}`,
    color: token.colorText,
    fontSize: 12,
    lineHeight: 1.5,
    overflowX: "auto" as const,
    maxHeight: 280,
  };

  return (
    <PageContainer title={t("opLogs.title")}>
      <ProTable<OperationLogItem>
        rowKey="id"
        actionRef={actionRef}
        formRef={searchFormRef}
        columns={columns}
        scroll={{ x: "max-content" }}
        search={{ labelWidth: "auto" }}
        params={{
          action: urlQuery.action,
          username: urlQuery.username,
          outcome: urlQuery.outcome,
          from: urlQuery.from,
          to: urlQuery.to,
          page: urlQuery.page,
          pageSize: urlQuery.pageSize,
        }}
        form={{
          initialValues: {
            action: urlQuery.action,
            username: urlQuery.username,
            outcome: urlQuery.outcome,
            dateRange:
              urlQuery.from && urlQuery.to
                ? [urlQuery.from, urlQuery.to]
                : undefined,
          },
        }}
        onSubmit={(values) => {
          const range = Array.isArray(values.dateRange)
            ? values.dateRange
            : undefined;
          updateUrlQuery({
            action:
              typeof values.action === "string" ? values.action : undefined,
            username:
              typeof values.username === "string" ? values.username : undefined,
            outcome: parseEnumParam(
              typeof values.outcome === "string" ? values.outcome : null,
              OPERATION_LOG_OUTCOMES,
            ),
            from: range ? toIsoString(range[0]) : undefined,
            to: range ? toIsoString(range[1]) : undefined,
            page: DEFAULT_PAGE,
            pageSize: urlQuery.pageSize,
          });
        }}
        onReset={() => {
          updateUrlQuery({
            page: DEFAULT_PAGE,
            pageSize: urlQuery.pageSize,
          });
        }}
        pagination={{
          current: urlQuery.page,
          pageSize: urlQuery.pageSize,
          showSizeChanger: true,
          onChange: (page, pageSize) => {
            updateUrlQuery({
              action: urlQuery.action,
              username: urlQuery.username,
              outcome: urlQuery.outcome,
              from: urlQuery.from,
              to: urlQuery.to,
              page,
              pageSize,
            });
          },
        }}
        request={async (params) => {
          try {
            const result = await fetchOperationLogs({
              action:
                typeof params.action === "string" ? params.action : undefined,
              username:
                typeof params.username === "string"
                  ? params.username
                  : undefined,
              outcome: parseEnumParam(
                typeof params.outcome === "string" ? params.outcome : null,
                OPERATION_LOG_OUTCOMES,
              ),
              from: typeof params.from === "string" ? params.from : undefined,
              to: typeof params.to === "string" ? params.to : undefined,
              page:
                typeof params.page === "number"
                  ? params.page
                  : (params.current ?? DEFAULT_PAGE),
              pageSize: params.pageSize ?? DEFAULT_PAGE_SIZE,
            });
            return {
              data: result.items,
              success: true,
              total: result.total,
            };
          } catch (error) {
            message.error(
              resolveApiErrorMessage(error, t, "opLogs.msg.loadFailed"),
            );
            return { data: [], success: false, total: 0 };
          }
        }}
      />

      <Drawer
        title={t("opLogs.drawer.title")}
        open={Boolean(detailLog)}
        onClose={() => setDetailLog(null)}
        width={620}
      >
        {detailLog && (
          <Space direction="vertical" size={20} style={{ width: "100%" }}>
            <Descriptions column={1} bordered size="small">
              <Descriptions.Item label={t("opLogs.col.time")}>
                {new Date(detailLog.createdAt).toLocaleString()}
              </Descriptions.Item>
              <Descriptions.Item label={t("opLogs.col.action")}>
                <Space size={8}>
                  <Tag color="geekblue">
                    {formatActionLabel(detailLog.action)}
                  </Tag>
                  <Text type="secondary">{detailLog.action}</Text>
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label={t("opLogs.col.username")}>
                {detailLog.username || "-"}
              </Descriptions.Item>
              <Descriptions.Item label={t("opLogs.field.userId")}>
                {detailLog.userId ? (
                  <Text code>{detailLog.userId}</Text>
                ) : (
                  <Text type="secondary">-</Text>
                )}
              </Descriptions.Item>
              <Descriptions.Item label={t("opLogs.col.request")}>
                <Space size={6}>
                  <Tag color={METHOD_COLOR[detailLog.method] ?? "default"}>
                    {detailLog.method}
                  </Tag>
                  <Text code>{detailLog.path}</Text>
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label={t("opLogs.col.outcome")}>
                <Space size={8}>
                  <Tag
                    color={detailLog.outcome === "success" ? "green" : "red"}
                  >
                    {detailLog.outcome === "success"
                      ? t("opLogs.outcome.success")
                      : t("opLogs.outcome.failure")}
                  </Tag>
                  <Text>{detailLog.statusCode}</Text>
                </Space>
              </Descriptions.Item>
              {detailLog.errorCode && (
                <Descriptions.Item label={t("opLogs.field.errorCode")}>
                  <Text code>{detailLog.errorCode}</Text>
                </Descriptions.Item>
              )}
              <Descriptions.Item label={t("opLogs.col.duration")}>
                {detailLog.durationMs} ms
              </Descriptions.Item>
              <Descriptions.Item label={t("opLogs.col.ip")}>
                {detailLog.ip || "-"}
              </Descriptions.Item>
              <Descriptions.Item label={t("opLogs.field.userAgent")}>
                {detailLog.userAgent || "-"}
              </Descriptions.Item>
            </Descriptions>

            <div>
              <Text strong style={{ display: "block", marginBottom: 8 }}>
                {t("opLogs.field.requestBody")}
              </Text>
              {detailLog.requestBody !== null ? (
                <pre style={payloadBoxStyle}>
                  {JSON.stringify(detailLog.requestBody, null, 2)}
                </pre>
              ) : (
                <Text type="secondary">{t("opLogs.emptyPayload")}</Text>
              )}
            </div>

            <div>
              <Text strong style={{ display: "block", marginBottom: 8 }}>
                {t("opLogs.field.responseBody")}
              </Text>
              {detailLog.responseBody !== null ? (
                <pre style={payloadBoxStyle}>
                  {JSON.stringify(detailLog.responseBody, null, 2)}
                </pre>
              ) : (
                <Text type="secondary">{t("opLogs.emptyPayload")}</Text>
              )}
            </div>
          </Space>
        )}
      </Drawer>
    </PageContainer>
  );
}
