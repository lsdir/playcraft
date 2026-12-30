import {
  CheckCircleOutlined,
  DownOutlined,
  EditOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
} from "@ant-design/icons";
import {
  type ActionType,
  PageContainer,
  type ProColumns,
  type ProFormInstance,
  ProTable,
} from "@ant-design/pro-components";
import {
  type CronScheduleConfig,
  type IntervalScheduleConfig,
  JOB_RUN_STATUSES,
  JOB_TRIGGER_TYPES,
  type JobRunStatus,
  type JobTriggerType,
  type OnceScheduleConfig,
  SCHEDULE_TYPES,
  type ScheduleConfig,
  type ScheduleType,
  type ScheduledJobItem,
  type ScheduledJobLogItem,
  type UpdateScheduledJobRequest,
} from "@pc/shared";
import { useMutation } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Drawer,
  Dropdown,
  Form,
  Input,
  InputNumber,
  type MenuProps,
  Modal,
  Select,
  Space,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import {
  fetchScheduledJobLogs,
  fetchScheduledJobs,
  triggerScheduledJob,
  updateScheduledJob,
} from "../api/admin.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import {
  buildCleanSearchParams,
  parseEnumParam,
  parsePositiveInt,
} from "../utils/urlQuery.ts";

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 20;
const ENABLED_VALUES = ["true", "false"] as const;

const STATUS_TAG_CONFIG = {
  success: { color: "green", labelKey: "jobs.status.success" },
  failure: { color: "red", labelKey: "jobs.status.failure" },
  running: { color: "processing", labelKey: "jobs.status.running" },
} as const;

const SCHEDULE_TYPE_LABEL_KEY = {
  cron: "jobs.type.cron",
  interval: "jobs.type.interval",
  once: "jobs.type.once",
} as const;

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

const { Text } = Typography;

interface EditJobFormValues {
  name: string;
  description: string;
  scheduleType: ScheduleType;
  pattern?: string;
  timezone?: string;
  everyMs?: number;
  runAt?: string;
}

function renderScheduleConfig(job: ScheduledJobItem) {
  if (job.scheduleType === "cron") {
    const cfg = job.scheduleConfig as CronScheduleConfig;
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <Text code style={{ whiteSpace: "nowrap", width: "fit-content" }}>
          {cfg.pattern}
        </Text>
        <Text type="secondary" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
          {cfg.timezone}
        </Text>
      </div>
    );
  }
  if (job.scheduleType === "interval") {
    const cfg = job.scheduleConfig as IntervalScheduleConfig;
    return (
      <Text code style={{ whiteSpace: "nowrap" }}>
        {`${cfg.everyMs} ms`}
      </Text>
    );
  }
  const cfg = job.scheduleConfig as OnceScheduleConfig;
  return (
    <Text code style={{ whiteSpace: "nowrap" }}>
      {new Date(cfg.runAt).toLocaleString()}
    </Text>
  );
}

export function JobsPage() {
  const { hasPermission } = useAuth();
  const { t } = useI18n();
  const { token } = theme.useToken();
  const { message, modal } = AntdApp.useApp();
  const actionRef = useRef<ActionType | undefined>(undefined);
  const searchFormRef = useRef<ProFormInstance | undefined>(undefined);
  const logsActionRef = useRef<ActionType | undefined>(undefined);
  const [searchParams, setSearchParams] = useSearchParams();

  const canWrite = hasPermission("job:write");

  const [editingJob, setEditingJob] = useState<ScheduledJobItem | null>(null);
  const [logsJob, setLogsJob] = useState<ScheduledJobItem | null>(null);
  const [editForm] = Form.useForm<EditJobFormValues>();
  const watchedScheduleType = Form.useWatch("scheduleType", editForm);

  const urlQuery = useMemo(
    () => ({
      code: searchParams.get("code")?.trim() || undefined,
      name: searchParams.get("name")?.trim() || undefined,
      scheduleType: parseEnumParam(
        searchParams.get("scheduleType"),
        SCHEDULE_TYPES,
      ),
      enabled: parseEnumParam(searchParams.get("enabled"), ENABLED_VALUES),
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
      code: urlQuery.code,
      name: urlQuery.name,
      scheduleType: urlQuery.scheduleType,
      enabled: urlQuery.enabled,
    });
  }, [urlQuery.code, urlQuery.name, urlQuery.scheduleType, urlQuery.enabled]);

  const updateUrlQuery = (patch: {
    code?: string;
    name?: string;
    scheduleType?: ScheduleType;
    enabled?: "true" | "false";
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

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: UpdateScheduledJobRequest;
    }) => updateScheduledJob(id, payload),
    onSuccess() {
      message.success(t("jobs.msg.updateSuccess"));
      setEditingJob(null);
      void actionRef.current?.reload();
    },
    onError(error) {
      message.error(resolveApiErrorMessage(error, t, "jobs.msg.updateFailed"));
    },
  });

  const triggerMutation = useMutation({
    mutationFn: triggerScheduledJob,
    onSuccess() {
      message.success(t("jobs.msg.triggerSuccess"));
      void actionRef.current?.reload();
      void logsActionRef.current?.reload();
    },
    onError(error) {
      message.error(resolveApiErrorMessage(error, t, "jobs.msg.triggerFailed"));
    },
  });

  const openEditModal = (job: ScheduledJobItem) => {
    setEditingJob(job);
    const values: EditJobFormValues = {
      name: job.name,
      description: job.description,
      scheduleType: job.scheduleType,
      pattern:
        job.scheduleType === "cron"
          ? (job.scheduleConfig as CronScheduleConfig).pattern
          : "0 * * * *",
      timezone:
        job.scheduleType === "cron"
          ? (job.scheduleConfig as CronScheduleConfig).timezone
          : "Asia/Shanghai",
      everyMs:
        job.scheduleType === "interval"
          ? (job.scheduleConfig as IntervalScheduleConfig).everyMs
          : 60_000,
      runAt:
        job.scheduleType === "once"
          ? (job.scheduleConfig as OnceScheduleConfig).runAt
          : new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    };
    editForm.setFieldsValue(values);
  };

  const handleEditFinish = (values: EditJobFormValues) => {
    if (!editingJob) return;
    let scheduleConfig: ScheduleConfig;
    if (values.scheduleType === "cron") {
      scheduleConfig = {
        pattern: values.pattern ?? "",
        timezone: values.timezone?.trim() || "Asia/Shanghai",
      };
    } else if (values.scheduleType === "interval") {
      scheduleConfig = {
        everyMs: Number(values.everyMs ?? 60_000),
      };
    } else {
      scheduleConfig = {
        runAt: values.runAt ?? "",
      };
    }

    updateMutation.mutate({
      id: editingJob.id,
      payload: {
        name: values.name,
        description: values.description,
        scheduleType: values.scheduleType,
        scheduleConfig,
      },
    });
  };

  const renderStatusTag = (status: JobRunStatus | "") => {
    if (!status) {
      return <Tag>{t("jobs.status.idle")}</Tag>;
    }
    const { color, labelKey } = STATUS_TAG_CONFIG[status];
    return <Tag color={color}>{t(labelKey)}</Tag>;
  };

  const columns: ProColumns<ScheduledJobItem>[] = [
    {
      title: t("jobs.col.code"),
      dataIndex: "code",
      render: (_, record) => (
        <Text code style={{ whiteSpace: "nowrap" }}>
          {record.code}
        </Text>
      ),
    },
    {
      title: t("jobs.col.name"),
      dataIndex: "name",
      render: (_, record) =>
        record.description ? (
          <Tooltip title={record.description}>
            <span>{record.name}</span>
          </Tooltip>
        ) : (
          record.name
        ),
    },
    {
      title: t("jobs.col.scheduleType"),
      dataIndex: "scheduleType",
      valueType: "select",
      width: 120,
      valueEnum: {
        cron: { text: t("jobs.type.cron") },
        interval: { text: t("jobs.type.interval") },
        once: { text: t("jobs.type.once") },
      },
      render: (_, record) => (
        <Tag color="geekblue">
          {t(SCHEDULE_TYPE_LABEL_KEY[record.scheduleType])}
        </Tag>
      ),
    },
    {
      title: t("jobs.col.schedule"),
      dataIndex: "scheduleConfig",
      search: false,
      render: (_, record) => renderScheduleConfig(record),
    },
    {
      title: t("jobs.col.enabled"),
      dataIndex: "enabled",
      valueType: "select",
      width: 110,
      valueEnum: {
        true: { text: t("jobs.enabled.true"), status: "Success" },
        false: { text: t("jobs.enabled.false"), status: "Default" },
      },
      render: (_, record) => (
        <Tag color={record.enabled ? "green" : "default"}>
          {record.enabled ? t("jobs.enabled.true") : t("jobs.enabled.false")}
        </Tag>
      ),
    },
    {
      title: t("jobs.col.lastStatus"),
      dataIndex: "lastStatus",
      search: false,
      width: 110,
      render: (_, record) => renderStatusTag(record.lastStatus),
    },
    {
      title: t("jobs.col.lastRunAt"),
      dataIndex: "lastRunAt",
      valueType: "dateTime",
      search: false,
      width: 180,
    },
    {
      title: t("jobs.col.nextRunAt"),
      dataIndex: "nextRunAt",
      valueType: "dateTime",
      search: false,
      width: 180,
    },
    {
      title: t("jobs.col.actions"),
      valueType: "option",
      key: "option",
      fixed: "right",
      width: canWrite ? 150 : 100,
      render: (_, record) => {
        const logsButton = (
          <Button
            key="logs"
            type="link"
            size="small"
            onClick={() => setLogsJob(record)}
          >
            {t("jobs.action.logs")}
          </Button>
        );

        if (!canWrite) {
          return [logsButton];
        }

        const moreItems: MenuProps["items"] = [
          {
            key: "trigger",
            icon: <PlayCircleOutlined />,
            label: t("jobs.action.trigger"),
            onClick: () => {
              modal.confirm({
                title: t("jobs.confirm.trigger", { name: record.name }),
                onOk: () => triggerMutation.mutateAsync(record.id),
              });
            },
          },
          {
            key: "edit",
            icon: <EditOutlined />,
            label: t("jobs.action.edit"),
            onClick: () => openEditModal(record),
          },
          { type: "divider" },
          {
            key: "toggle",
            icon: record.enabled ? (
              <PauseCircleOutlined />
            ) : (
              <CheckCircleOutlined />
            ),
            label: record.enabled
              ? t("jobs.action.pause")
              : t("jobs.action.enable"),
            danger: record.enabled,
            onClick: () => {
              modal.confirm({
                title: record.enabled
                  ? t("jobs.confirm.pause", { name: record.name })
                  : t("jobs.confirm.enable", { name: record.name }),
                okButtonProps: { danger: record.enabled },
                onOk: () =>
                  updateMutation.mutateAsync({
                    id: record.id,
                    payload: { enabled: !record.enabled },
                  }),
              });
            },
          },
        ];

        return [
          logsButton,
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

  const logColumns: ProColumns<ScheduledJobLogItem>[] = [
    {
      title: t("jobs.logs.col.startedAt"),
      dataIndex: "startedAt",
      valueType: "dateTime",
      search: false,
      width: 175,
    },
    {
      title: t("jobs.logs.col.triggerType"),
      dataIndex: "triggerType",
      valueType: "select",
      width: 110,
      valueEnum: {
        scheduled: { text: t("jobs.logs.trigger.scheduled") },
        manual: { text: t("jobs.logs.trigger.manual") },
      },
      render: (_, record) => (
        <Tag color={record.triggerType === "manual" ? "blue" : "default"}>
          {record.triggerType === "manual"
            ? t("jobs.logs.trigger.manual")
            : t("jobs.logs.trigger.scheduled")}
        </Tag>
      ),
    },
    {
      title: t("jobs.logs.col.status"),
      dataIndex: "status",
      valueType: "select",
      width: 100,
      valueEnum: {
        running: { text: t("jobs.status.running"), status: "Processing" },
        success: { text: t("jobs.status.success"), status: "Success" },
        failure: { text: t("jobs.status.failure"), status: "Error" },
      },
      render: (_, record) => renderStatusTag(record.status),
    },
    {
      title: t("jobs.logs.col.duration"),
      dataIndex: "durationMs",
      search: false,
      width: 90,
      render: (_, record) =>
        record.durationMs !== null ? `${record.durationMs} ms` : "-",
    },
    {
      title: t("jobs.logs.col.workerId"),
      dataIndex: "workerId",
      search: false,
      ellipsis: true,
      render: (_, record) =>
        record.workerId ? <Text code>{record.workerId}</Text> : "-",
    },
  ];

  return (
    <PageContainer title={false}>
      <ProTable<ScheduledJobItem>
        rowKey="id"
        actionRef={actionRef}
        formRef={searchFormRef}
        columns={columns}
        scroll={{ x: "max-content" }}
        search={{ labelWidth: "auto" }}
        params={{
          code: urlQuery.code,
          name: urlQuery.name,
          scheduleType: urlQuery.scheduleType,
          enabled: urlQuery.enabled,
          page: urlQuery.page,
          pageSize: urlQuery.pageSize,
        }}
        form={{
          initialValues: {
            code: urlQuery.code,
            name: urlQuery.name,
            scheduleType: urlQuery.scheduleType,
            enabled: urlQuery.enabled,
          },
        }}
        onSubmit={(values) => {
          updateUrlQuery({
            code: asString(values.code),
            name: asString(values.name),
            scheduleType: parseEnumParam(
              asString(values.scheduleType) ?? null,
              SCHEDULE_TYPES,
            ),
            enabled: parseEnumParam(
              asString(values.enabled) ?? null,
              ENABLED_VALUES,
            ),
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
              code: urlQuery.code,
              name: urlQuery.name,
              scheduleType: urlQuery.scheduleType,
              enabled: urlQuery.enabled,
              page,
              pageSize,
            });
          },
        }}
        request={async (params) => {
          try {
            const enabledParam = parseEnumParam(
              asString(params.enabled) ?? null,
              ENABLED_VALUES,
            );
            const result = await fetchScheduledJobs({
              code: asString(params.code),
              name: asString(params.name),
              scheduleType: parseEnumParam(
                asString(params.scheduleType) ?? null,
                SCHEDULE_TYPES,
              ),
              enabled:
                enabledParam === undefined
                  ? undefined
                  : enabledParam === "true",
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
              resolveApiErrorMessage(error, t, "jobs.msg.loadFailed"),
            );
            return { data: [], success: false, total: 0 };
          }
        }}
      />

      <Modal
        title={t("jobs.modal.editTitle", { code: editingJob?.code ?? "" })}
        open={Boolean(editingJob)}
        onCancel={() => setEditingJob(null)}
        onOk={() => editForm.submit()}
        confirmLoading={updateMutation.isPending}
      >
        <Form<EditJobFormValues>
          form={editForm}
          layout="vertical"
          autoComplete="off"
          onFinish={handleEditFinish}
        >
          <Form.Item
            label={t("jobs.col.name")}
            name="name"
            rules={[{ required: true, message: t("jobs.field.nameRequired") }]}
          >
            <Input maxLength={128} autoComplete="off" />
          </Form.Item>
          <Form.Item label={t("jobs.field.description")} name="description">
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item label={t("jobs.col.scheduleType")} name="scheduleType">
            <Select
              options={[
                { value: "cron", label: t("jobs.type.cron") },
                { value: "interval", label: t("jobs.type.interval") },
                { value: "once", label: t("jobs.type.once") },
              ]}
            />
          </Form.Item>

          {watchedScheduleType === "cron" && (
            <>
              <Form.Item
                label={t("jobs.field.cronPattern")}
                name="pattern"
                rules={[
                  { required: true, message: t("jobs.field.cronRequired") },
                ]}
              >
                <Input
                  placeholder={t("jobs.field.cronPlaceholder")}
                  autoComplete="off"
                />
              </Form.Item>
              <Form.Item label={t("jobs.field.timezone")} name="timezone">
                <Input
                  placeholder={t("jobs.field.timezonePlaceholder")}
                  autoComplete="off"
                />
              </Form.Item>
            </>
          )}

          {watchedScheduleType === "interval" && (
            <Form.Item
              label={t("jobs.field.everyMs")}
              name="everyMs"
              rules={[
                { required: true, message: t("jobs.field.everyMsRequired") },
              ]}
            >
              <InputNumber
                min={1000}
                step={1000}
                addonAfter="ms"
                style={{ width: "100%" }}
              />
            </Form.Item>
          )}

          {watchedScheduleType === "once" && (
            <Form.Item
              label={t("jobs.field.runAt")}
              name="runAt"
              rules={[
                { required: true, message: t("jobs.field.runAtRequired") },
              ]}
            >
              <Input
                placeholder={t("jobs.field.runAtPlaceholder")}
                autoComplete="off"
              />
            </Form.Item>
          )}
        </Form>
      </Modal>

      <Drawer
        title={t("jobs.logs.title", { name: logsJob?.name ?? "" })}
        open={Boolean(logsJob)}
        onClose={() => setLogsJob(null)}
        width={900}
        destroyOnClose
      >
        {logsJob && (
          <ProTable<ScheduledJobLogItem>
            rowKey="id"
            actionRef={logsActionRef}
            columns={logColumns}
            search={{ labelWidth: "auto" }}
            options={{ density: false, setting: false }}
            pagination={{ defaultPageSize: 10, showSizeChanger: true }}
            onRow={(record) => ({
              style:
                record.errorMessage || record.summary !== null
                  ? { cursor: "pointer" }
                  : undefined,
            })}
            expandable={{
              expandRowByClick: true,
              rowExpandable: (record) =>
                Boolean(record.errorMessage) || record.summary !== null,
              expandedRowRender: (record) => (
                <Space direction="vertical" size={8} style={{ width: "100%" }}>
                  {record.errorMessage && (
                    <pre
                      style={{
                        margin: 0,
                        padding: 12,
                        borderRadius: token.borderRadius,
                        background: token.colorErrorBg,
                        border: `1px solid ${token.colorErrorBorder}`,
                        color: token.colorErrorText,
                        fontSize: 12,
                        lineHeight: 1.5,
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                      }}
                    >
                      {record.errorMessage}
                    </pre>
                  )}
                  {record.summary !== null && (
                    <pre
                      style={{
                        margin: 0,
                        padding: 12,
                        borderRadius: token.borderRadius,
                        background: token.colorFillAlter,
                        border: `1px solid ${token.colorBorderSecondary}`,
                        color: token.colorText,
                        fontSize: 12,
                        lineHeight: 1.5,
                        overflowX: "auto",
                        maxHeight: 240,
                      }}
                    >
                      {JSON.stringify(record.summary, null, 2)}
                    </pre>
                  )}
                </Space>
              ),
            }}
            request={async (params) => {
              try {
                const result = await fetchScheduledJobLogs(logsJob.id, {
                  triggerType: parseEnumParam(
                    asString(params.triggerType) ?? null,
                    JOB_TRIGGER_TYPES,
                  ) as JobTriggerType | undefined,
                  status: parseEnumParam(
                    asString(params.status) ?? null,
                    JOB_RUN_STATUSES,
                  ) as JobRunStatus | undefined,
                  page: params.current ?? DEFAULT_PAGE,
                  pageSize: params.pageSize ?? 10,
                });
                return {
                  data: result.items,
                  success: true,
                  total: result.total,
                };
              } catch (error) {
                message.error(
                  resolveApiErrorMessage(error, t, "jobs.msg.logsLoadFailed"),
                );
                return { data: [], success: false, total: 0 };
              }
            }}
          />
        )}
      </Drawer>
    </PageContainer>
  );
}
