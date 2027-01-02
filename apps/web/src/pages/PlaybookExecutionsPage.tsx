import { DownOutlined, StopOutlined } from "@ant-design/icons";
import {
  type ActionType,
  PageContainer,
  type ProColumns,
  type ProFormInstance,
  ProTable,
} from "@ant-design/pro-components";
import {
  PLAYBOOK_EXECUTION_SOURCES,
  PLAYBOOK_EXECUTION_STATUSES,
  PLAYBOOK_TRIGGER_TYPES,
  type PlaybookExecutionItem,
  type PlaybookExecutionSource,
  type PlaybookExecutionStatus,
  type PlaybookTriggerType,
  isPlaybookExecutionTerminal,
} from "@pc/shared";
import {
  App as AntdApp,
  Button,
  Dropdown,
  type MenuProps,
  Space,
  Tag,
  Typography,
} from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import {
  cancelPlaybookExecution,
  fetchPlaybookExecutions,
} from "../api/playbookExecutions.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { PlaybookExecutionDetailDrawer } from "../components/PlaybookExecutionDetailDrawer.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import type { MessageKey } from "../preferences/messages.ts";
import {
  buildCleanSearchParams,
  parseEnumParam,
  parsePositiveInt,
} from "../utils/urlQuery.ts";

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 20;

const STATUS_TAG_COLOR: Record<PlaybookExecutionStatus, string> = {
  created: "default",
  pending: "gold",
  running: "processing",
  cancelling: "warning",
  succeeded: "success",
  failed: "error",
  cancelled: "default",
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

function startOfDay(date: Date): Date {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function endOfDay(date: Date): Date {
  const next = new Date(date);
  next.setHours(23, 59, 59, 999);
  return next;
}

function trimOptionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

const DATE_PRESET_OFFSET_DAYS = {
  today: 0,
  last3Days: 2,
  last7Days: 6,
  last30Days: 29,
} as const;

type DatePresetKey = keyof typeof DATE_PRESET_OFFSET_DAYS | "yesterday";

function buildDatePresetRange(preset: DatePresetKey): [string, string] {
  const now = new Date();
  if (preset === "yesterday") {
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    return [
      startOfDay(yesterday).toISOString(),
      endOfDay(yesterday).toISOString(),
    ];
  }
  const start = new Date(now);
  start.setDate(start.getDate() - DATE_PRESET_OFFSET_DAYS[preset]);
  return [startOfDay(start).toISOString(), endOfDay(now).toISOString()];
}

export function PlaybookExecutionsPage() {
  const { t } = useI18n();
  const { hasPermission } = useAuth();
  const { message, modal } = AntdApp.useApp();
  const canCancel = hasPermission("playbook:write");
  const actionRef = useRef<ActionType | undefined>(undefined);
  const searchFormRef = useRef<ProFormInstance | undefined>(undefined);
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const urlQuery = useMemo(
    () => ({
      playbookId: searchParams.get("playbookId")?.trim() || undefined,
      traceId: searchParams.get("traceId")?.trim() || undefined,
      status: parseEnumParam(
        searchParams.get("status"),
        PLAYBOOK_EXECUTION_STATUSES,
      ),
      source: parseEnumParam(
        searchParams.get("source"),
        PLAYBOOK_EXECUTION_SOURCES,
      ),
      triggerType: parseEnumParam(
        searchParams.get("triggerType"),
        PLAYBOOK_TRIGGER_TYPES,
      ),
      triggerId: searchParams.get("triggerId")?.trim() || undefined,
      keyword: searchParams.get("keyword")?.trim() || undefined,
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

  const hasCollapsedFilters = Boolean(
    urlQuery.playbookId || urlQuery.traceId || urlQuery.from || urlQuery.to,
  );
  const [searchCollapsed, setSearchCollapsed] = useState(!hasCollapsedFilters);

  useEffect(() => {
    if (hasCollapsedFilters) {
      setSearchCollapsed(false);
    }
  }, [hasCollapsedFilters]);

  useEffect(() => {
    searchFormRef.current?.setFieldsValue({
      keyword: urlQuery.keyword,
      status: urlQuery.status,
      source: urlQuery.source,
      playbookId: urlQuery.playbookId,
      traceId: urlQuery.traceId,
      dateRange:
        urlQuery.from && urlQuery.to ? [urlQuery.from, urlQuery.to] : undefined,
    });
  }, [
    urlQuery.keyword,
    urlQuery.status,
    urlQuery.source,
    urlQuery.playbookId,
    urlQuery.traceId,
    urlQuery.from,
    urlQuery.to,
  ]);

  const updateUrlQuery = (patch: {
    playbookId?: string;
    traceId?: string;
    status?: PlaybookExecutionStatus;
    source?: PlaybookExecutionSource;
    triggerType?: PlaybookTriggerType;
    triggerId?: string;
    keyword?: string;
    from?: string;
    to?: string;
    page?: number;
    pageSize?: number;
  }) => {
    const next = buildCleanSearchParams(
      patch,
      {
        page: String(DEFAULT_PAGE),
        pageSize: String(DEFAULT_PAGE_SIZE),
      },
      searchParams,
    );
    setSearchParams(next, { replace: true });
  };

  const handleCancelExecution = async (executionId: string) => {
    try {
      await cancelPlaybookExecution(executionId);
      message.success(t("executions.msg.cancelSuccess"));
      void actionRef.current?.reload();
    } catch (error) {
      message.error(
        resolveApiErrorMessage(error, t, "executions.msg.cancelFailed"),
      );
    }
  };

  const columns: ProColumns<PlaybookExecutionItem>[] = [
    {
      title: t("executions.col.keyword"),
      dataIndex: "keyword",
      hideInTable: true,
      fieldProps: {
        placeholder: t("executions.filter.keywordPlaceholder"),
        allowClear: true,
      },
    },
    {
      title: t("executions.col.playbook"),
      dataIndex: "playbookName",
      search: false,
      ellipsis: true,
      width: 240,
      render: (_, record) => (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Text strong>{record.playbookName}</Text>
          {record.versionNumber !== null && (
            <Tag style={{ marginInlineEnd: 0 }}>v{record.versionNumber}</Tag>
          )}
        </div>
      ),
    },
    {
      title: t("executions.col.status"),
      dataIndex: "status",
      valueType: "select",
      width: 110,
      valueEnum: Object.fromEntries(
        PLAYBOOK_EXECUTION_STATUSES.map((status) => [
          status,
          { text: t(`executions.status.${status}` as MessageKey) },
        ]),
      ),
      render: (_, record) => (
        <Tag color={STATUS_TAG_COLOR[record.status]}>
          {t(`executions.status.${record.status}` as MessageKey)}
        </Tag>
      ),
    },
    {
      title: t("executions.col.source"),
      dataIndex: "source",
      valueType: "select",
      width: 120,
      valueEnum: Object.fromEntries(
        PLAYBOOK_EXECUTION_SOURCES.map((source) => [
          source,
          { text: t(`executions.source.${source}` as MessageKey) },
        ]),
      ),
      render: (_, record) =>
        t(`executions.source.${record.source}` as MessageKey),
    },
    {
      title: t("executions.col.duration"),
      dataIndex: "durationMs",
      search: false,
      width: 100,
      render: (_, record) =>
        record.durationMs !== null ? `${record.durationMs} ms` : "—",
    },
    {
      title: t("executions.col.executor"),
      dataIndex: "executor",
      search: false,
      width: 180,
      ellipsis: true,
      render: (_, record) => {
        if (!record.executor) return "—";
        const label = record.executor.ip
          ? `${record.executor.hostname} (${record.executor.ip})`
          : record.executor.hostname;
        return <Text code>{label}</Text>;
      },
    },
    {
      title: t("executions.col.createdBy"),
      dataIndex: "createdBy",
      search: false,
      width: 120,
      render: (_, record) => record.createdBy || "—",
    },
    {
      title: t("executions.col.createdAt"),
      dataIndex: "createdAt",
      search: false,
      width: 180,
      render: (_, record) => new Date(record.createdAt).toLocaleString(),
    },
    {
      title: t("executions.col.createdAt"),
      dataIndex: "dateRange",
      valueType: "dateTimeRange",
      hideInTable: true,
      fieldProps: {
        renderExtraFooter: () => {
          const presets = [
            { key: "today", label: t("executions.datePreset.today") },
            { key: "yesterday", label: t("executions.datePreset.yesterday") },
            { key: "last3Days", label: t("executions.datePreset.last3Days") },
            { key: "last7Days", label: t("executions.datePreset.last7Days") },
            { key: "last30Days", label: t("executions.datePreset.last30Days") },
          ] as const;
          return (
            <Space size={4} wrap>
              {presets.map((preset) => (
                <Button
                  key={preset.key}
                  type="link"
                  size="small"
                  style={{ paddingInline: 6 }}
                  onClick={() => {
                    const [from, to] = buildDatePresetRange(preset.key);
                    searchFormRef.current?.setFieldsValue({
                      dateRange: [from, to],
                    });
                    updateUrlQuery({
                      ...urlQuery,
                      from,
                      to,
                      page: DEFAULT_PAGE,
                    });
                  }}
                >
                  {preset.label}
                </Button>
              ))}
            </Space>
          );
        },
      },
    },
    {
      title: t("executions.filter.playbookId"),
      dataIndex: "playbookId",
      hideInTable: true,
      fieldProps: {
        placeholder: t("executions.filter.playbookIdPlaceholder"),
        allowClear: true,
      },
    },
    {
      title: t("executions.drawer.traceId"),
      dataIndex: "traceId",
      hideInTable: true,
      fieldProps: {
        placeholder: t("executions.filter.traceIdPlaceholder"),
        allowClear: true,
      },
    },
    {
      title: t("executions.col.actions"),
      valueType: "option",
      fixed: "right",
      width: 140,
      render: (_, record) => {
        const viewButton = (
          <Button
            key="view"
            type="link"
            size="small"
            style={{ paddingInline: 0 }}
            onClick={() => setSelectedId(record.id)}
          >
            {t("executions.action.view")}
          </Button>
        );
        const canCancelRow =
          canCancel &&
          !isPlaybookExecutionTerminal(record.status) &&
          record.status !== "cancelling";
        if (!canCancelRow) return [viewButton];

        const moreItems: MenuProps["items"] = [
          {
            key: "cancel",
            icon: <StopOutlined />,
            label: t("executions.action.cancel"),
            danger: true,
            onClick: () => {
              modal.confirm({
                title: t("executions.confirm.cancel"),
                okButtonProps: { danger: true },
                onOk: () => handleCancelExecution(record.id),
              });
            },
          },
        ];

        return [
          viewButton,
          <Dropdown key="more" menu={{ items: moreItems }} trigger={["click"]}>
            <Button type="link" size="small">
              <Space size={4}>
                <span>{t("common.more")}</span>
                <DownOutlined />
              </Space>
            </Button>
          </Dropdown>,
        ];
      },
    },
  ];

  return (
    <PageContainer title={false}>
      <ProTable<PlaybookExecutionItem>
        rowKey="id"
        actionRef={actionRef}
        formRef={searchFormRef}
        columns={columns}
        scroll={{ x: 1100 }}
        params={urlQuery}
        pagination={{
          current: urlQuery.page,
          pageSize: urlQuery.pageSize,
          showSizeChanger: true,
        }}
        search={{
          labelWidth: "auto",
          collapsed: searchCollapsed,
          onCollapse: setSearchCollapsed,
        }}
        onSubmit={(values) => {
          const range = Array.isArray(values.dateRange)
            ? values.dateRange
            : undefined;
          updateUrlQuery({
            keyword: trimOptionalString(values.keyword),
            status: parseEnumParam(
              typeof values.status === "string" ? values.status : null,
              PLAYBOOK_EXECUTION_STATUSES,
            ),
            source: parseEnumParam(
              typeof values.source === "string" ? values.source : null,
              PLAYBOOK_EXECUTION_SOURCES,
            ),
            triggerType: urlQuery.triggerType,
            triggerId: urlQuery.triggerId,
            playbookId: trimOptionalString(values.playbookId),
            traceId: trimOptionalString(values.traceId),
            from: range ? toIsoString(range[0]) : undefined,
            to: range ? toIsoString(range[1]) : undefined,
            page: DEFAULT_PAGE,
            pageSize: urlQuery.pageSize,
          });
        }}
        onReset={() => {
          updateUrlQuery({
            page: DEFAULT_PAGE,
            pageSize: DEFAULT_PAGE_SIZE,
          });
        }}
        onChange={(pagination) => {
          updateUrlQuery({
            ...urlQuery,
            page: pagination.current ?? DEFAULT_PAGE,
            pageSize: pagination.pageSize ?? DEFAULT_PAGE_SIZE,
          });
        }}
        request={async (params) => {
          try {
            const data = await fetchPlaybookExecutions({
              page: params.current ?? urlQuery.page,
              pageSize: params.pageSize ?? urlQuery.pageSize,
              playbookId: urlQuery.playbookId,
              traceId: urlQuery.traceId,
              status: urlQuery.status,
              source: urlQuery.source,
              triggerType: urlQuery.triggerType,
              triggerId: urlQuery.triggerId,
              keyword: urlQuery.keyword,
              from: urlQuery.from,
              to: urlQuery.to,
            });
            return {
              data: data.items,
              total: data.total,
              success: true,
            };
          } catch (error) {
            message.error(
              resolveApiErrorMessage(error, t, "executions.msg.loadFailed"),
            );
            return { data: [], total: 0, success: false };
          }
        }}
      />

      <PlaybookExecutionDetailDrawer
        executionId={selectedId}
        onClose={() => setSelectedId(null)}
        onSelectExecution={(id) => setSelectedId(id)}
        onExecutionMutated={() => void actionRef.current?.reload()}
        onFilterByTraceId={(traceId) => {
          setSelectedId(null);
          updateUrlQuery({
            traceId,
            page: DEFAULT_PAGE,
            pageSize: urlQuery.pageSize,
          });
        }}
      />
    </PageContainer>
  );
}
