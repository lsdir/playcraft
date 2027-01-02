import { DownOutlined, PlusOutlined } from "@ant-design/icons";
import {
  type ActionType,
  PageContainer,
  type ProColumns,
  ProTable,
} from "@ant-design/pro-components";
import type {
  CronScheduleConfig,
  IntervalScheduleConfig,
  OnceScheduleConfig,
  PlaybookScheduleItem,
  ScheduleConfig,
  ScheduleType,
} from "@pc/shared";
import { useQuery } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Col,
  Divider,
  Drawer,
  Dropdown,
  Form,
  Input,
  InputNumber,
  Popover,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
  Typography,
  theme,
} from "antd";
import { useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import {
  createPlaybookSchedule,
  deletePlaybookSchedule,
  fetchPlaybookSchedules,
  triggerPlaybookSchedule,
  updatePlaybookSchedule,
} from "../api/playbookSchedules.ts";
import { fetchPlaybookDetail, fetchPlaybooks } from "../api/playbooks.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { PlaygroundInputForm } from "../components/PlaygroundInputForm.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import { withTenantQuery } from "../utils/urlQuery.ts";

type IntervalUnit = "seconds" | "minutes" | "hours" | "days";

interface ScheduleFormValues {
  playbookId: string;
  name: string;
  description?: string;
  scheduleType: ScheduleType;
  cronPattern?: string;
  timezone?: string;
  intervalValue?: number;
  intervalUnit?: IntervalUnit;
  runAt?: string;
  inputJson?: string;
  enabled: boolean;
}

const INTERVAL_UNIT_SECONDS: Record<IntervalUnit, number> = {
  seconds: 1,
  minutes: 60,
  hours: 3600,
  days: 86400,
};

function decomposeIntervalSeconds(totalSeconds: number): {
  value: number;
  unit: IntervalUnit;
} {
  if (totalSeconds >= 86400 && totalSeconds % 86400 === 0) {
    return { value: totalSeconds / 86400, unit: "days" };
  }
  if (totalSeconds >= 3600 && totalSeconds % 3600 === 0) {
    return { value: totalSeconds / 3600, unit: "hours" };
  }
  if (totalSeconds >= 60 && totalSeconds % 60 === 0) {
    return { value: totalSeconds / 60, unit: "minutes" };
  }
  return { value: Math.max(1, totalSeconds), unit: "seconds" };
}

const CRON_PRESETS = [
  { key: "hourly", pattern: "0 * * * *" },
  { key: "daily9", pattern: "0 9 * * *" },
  { key: "weekday9", pattern: "0 9 * * 1-5" },
  { key: "weeklyMon", pattern: "0 9 * * 1" },
  { key: "monthly1", pattern: "0 9 1 * *" },
] as const;

function toDatetimeLocalValue(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultRunAtLocal(): string {
  const d = new Date(Date.now() + 3600_000);
  d.setSeconds(0, 0);
  return toDatetimeLocalValue(d.toISOString());
}

const TIMEZONE_OPTIONS = [
  { value: "Asia/Shanghai", label: "Asia/Shanghai (UTC+8)" },
  { value: "UTC", label: "UTC (UTC+0)" },
  { value: "Asia/Tokyo", label: "Asia/Tokyo (UTC+9)" },
  { value: "America/New_York", label: "America/New_York" },
  { value: "America/Los_Angeles", label: "America/Los_Angeles" },
  { value: "Europe/London", label: "Europe/London" },
];

const LAST_STATUS_COLOR = {
  submitted: "success",
  skipped: "warning",
  failed: "error",
} as const;

function setOptionalParam(
  params: URLSearchParams,
  key: string,
  value: string | undefined,
): void {
  if (value) params.set(key, value);
  else params.delete(key);
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function formatRuleSummary(item: PlaybookScheduleItem): string {
  if (item.scheduleType === "cron") {
    const cfg = item.scheduleConfig as CronScheduleConfig;
    return `${cfg.pattern} · ${cfg.timezone}`;
  }
  if (item.scheduleType === "interval") {
    const cfg = item.scheduleConfig as IntervalScheduleConfig;
    return `${Math.round(cfg.everyMs / 1000)}s`;
  }
  const cfg = item.scheduleConfig as OnceScheduleConfig;
  return formatDateTime(cfg.runAt);
}

export function PlaybookSchedulesPage() {
  const { user, hasPermission } = useAuth();
  const { t } = useI18n();
  const { token } = theme.useToken();
  const { message, modal } = AntdApp.useApp();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const actionRef = useRef<ActionType | undefined>(undefined);
  const [form] = Form.useForm<ScheduleFormValues>();

  const canWrite = hasPermission("playbook:write");
  const activeTenantCode = user?.currentTenant?.code ?? "";

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<PlaybookScheduleItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [inputMode, setInputMode] = useState<"form" | "json">("form");
  const [inputValue, setInputValue] = useState<Record<string, unknown>>({});
  const watchedType = Form.useWatch("scheduleType", form) ?? "cron";
  const watchedPlaybookId = Form.useWatch("playbookId", form);

  const playbooksQuery = useQuery({
    queryKey: ["published-playbooks-options", user?.tenantId ?? ""],
    queryFn: () =>
      fetchPlaybooks({ status: "published", page: 1, pageSize: 100 }),
    enabled: drawerOpen,
  });

  const playbookDetailQuery = useQuery({
    queryKey: ["playbook-detail-schema", watchedPlaybookId ?? ""],
    queryFn: () => fetchPlaybookDetail(watchedPlaybookId),
    enabled: drawerOpen && Boolean(watchedPlaybookId),
  });
  const activeInputSchema = playbookDetailQuery.data?.design.inputSchema ?? {};

  const openCreate = () => {
    setEditing(null);
    setInputMode("form");
    setInputValue({});
    form.setFieldsValue({
      playbookId: undefined,
      name: "",
      description: "",
      scheduleType: "cron",
      cronPattern: "0 9 * * *",
      timezone: "Asia/Shanghai",
      intervalValue: 5,
      intervalUnit: "minutes",
      runAt: defaultRunAtLocal(),
      inputJson: "{}",
      enabled: true,
    });
    setDrawerOpen(true);
  };

  const openEdit = (item: PlaybookScheduleItem) => {
    setEditing(item);
    setInputMode("form");
    setInputValue(item.input ?? {});
    const cron =
      item.scheduleType === "cron"
        ? (item.scheduleConfig as CronScheduleConfig)
        : undefined;
    const interval =
      item.scheduleType === "interval"
        ? (item.scheduleConfig as IntervalScheduleConfig)
        : undefined;
    const once =
      item.scheduleType === "once"
        ? (item.scheduleConfig as OnceScheduleConfig)
        : undefined;
    const decomposed = decomposeIntervalSeconds(
      interval ? Math.round(interval.everyMs / 1000) : 300,
    );
    form.setFieldsValue({
      playbookId: item.playbookId,
      name: item.name,
      description: item.description,
      scheduleType: item.scheduleType,
      cronPattern: cron?.pattern ?? "0 9 * * *",
      timezone: cron?.timezone ?? "Asia/Shanghai",
      intervalValue: decomposed.value,
      intervalUnit: decomposed.unit,
      runAt: once?.runAt
        ? toDatetimeLocalValue(once.runAt)
        : defaultRunAtLocal(),
      inputJson: JSON.stringify(item.input ?? {}, null, 2),
      enabled: item.enabled,
    });
    setDrawerOpen(true);
  };

  const handleSave = async () => {
    const values = await form.validateFields();
    let parsedInput: Record<string, unknown> = inputValue;
    if (inputMode === "json") {
      const rawJson = values.inputJson?.trim() ?? "";
      if (rawJson) {
        try {
          const parsed = JSON.parse(rawJson) as unknown;
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            message.error(t("schedules.inputInvalid"));
            return;
          }
          parsedInput = parsed as Record<string, unknown>;
        } catch {
          message.error(t("schedules.inputInvalid"));
          return;
        }
      } else {
        parsedInput = {};
      }
    }

    let scheduleConfig: ScheduleConfig;
    if (values.scheduleType === "cron") {
      scheduleConfig = {
        pattern: values.cronPattern?.trim() ?? "",
        timezone: values.timezone?.trim() || "Asia/Shanghai",
      };
    } else if (values.scheduleType === "interval") {
      const unit = values.intervalUnit ?? "minutes";
      const val = values.intervalValue ?? 5;
      scheduleConfig = {
        everyMs: Math.round(val * INTERVAL_UNIT_SECONDS[unit] * 1000),
      };
    } else {
      const parsed = values.runAt ? new Date(values.runAt) : null;
      scheduleConfig = {
        runAt:
          parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : "",
      };
    }

    setSaving(true);
    try {
      const payload = {
        playbookId: values.playbookId,
        name: values.name,
        description: values.description ?? "",
        scheduleType: values.scheduleType,
        scheduleConfig,
        input: parsedInput,
        enabled: values.enabled,
      };
      if (editing) {
        await updatePlaybookSchedule(editing.id, payload);
        message.success(t("schedules.updateSuccess"));
      } else {
        await createPlaybookSchedule(payload);
        message.success(t("schedules.createSuccess"));
      }
      setDrawerOpen(false);
      await actionRef.current?.reload();
    } catch (error) {
      message.error(resolveApiErrorMessage(error, t, "schedules.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (item: PlaybookScheduleItem, enabled: boolean) => {
    try {
      await updatePlaybookSchedule(item.id, { enabled });
      message.success(
        enabled
          ? t("schedules.enabledSuccess")
          : t("schedules.disabledSuccess"),
      );
      await actionRef.current?.reload();
    } catch (error) {
      message.error(resolveApiErrorMessage(error, t, "schedules.saveFailed"));
    }
  };

  const handleTrigger = async (item: PlaybookScheduleItem) => {
    try {
      await triggerPlaybookSchedule(item.id);
      message.success(t("schedules.triggerSuccess"));
      await actionRef.current?.reload();
    } catch (error) {
      message.error(
        resolveApiErrorMessage(error, t, "schedules.triggerFailed"),
      );
    }
  };

  const handleDelete = (item: PlaybookScheduleItem) => {
    modal.confirm({
      title: t("schedules.deleteConfirmTitle"),
      content: t("schedules.deleteConfirmContent", { name: item.name }),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await deletePlaybookSchedule(item.id);
          message.success(t("schedules.deleteSuccess"));
          await actionRef.current?.reload();
        } catch (error) {
          message.error(
            resolveApiErrorMessage(error, t, "schedules.saveFailed"),
          );
        }
      },
    });
  };

  const columns: ProColumns<PlaybookScheduleItem>[] = [
    {
      title: t("schedules.col.name"),
      dataIndex: "name",
      ellipsis: true,
      render: (_, record) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.name}</div>
          {record.description && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {record.description}
            </Typography.Text>
          )}
        </div>
      ),
    },
    {
      title: t("schedules.col.playbook"),
      dataIndex: "playbookName",
      hideInSearch: true,
      render: (_, record) => (
        <div>
          <div>{record.playbookName}</div>
          <Typography.Text type="secondary" code style={{ fontSize: 11 }}>
            {record.playbookCode}
          </Typography.Text>
        </div>
      ),
    },
    {
      title: t("schedules.col.type"),
      dataIndex: "scheduleType",
      valueType: "select",
      valueEnum: {
        cron: { text: t("schedules.type.cron") },
        interval: { text: t("schedules.type.interval") },
        once: { text: t("schedules.type.once") },
      },
      render: (_, record) => (
        <Typography.Text code style={{ fontSize: 12 }}>
          {formatRuleSummary(record)}
        </Typography.Text>
      ),
    },
    {
      title: t("schedules.col.status"),
      dataIndex: "enabled",
      valueType: "select",
      valueEnum: {
        true: { text: t("schedules.enabled"), status: "Success" },
        false: { text: t("schedules.disabled"), status: "Default" },
      },
      render: (_, record) => (
        <Switch
          size="small"
          checked={record.enabled}
          disabled={!canWrite}
          onChange={(checked) => void handleToggle(record, checked)}
        />
      ),
    },
    {
      title: t("schedules.col.lastStatus"),
      dataIndex: "lastStatus",
      hideInSearch: true,
      render: (_, record) => {
        if (!record.lastStatus) return "-";
        return (
          <Tag bordered={false} color={LAST_STATUS_COLOR[record.lastStatus]}>
            {t(`schedules.lastStatus.${record.lastStatus}`)}
          </Tag>
        );
      },
    },
    {
      title: t("schedules.col.lastRunAt"),
      dataIndex: "lastRunAt",
      hideInSearch: true,
      render: (_, record) => formatDateTime(record.lastRunAt),
    },
    {
      title: t("schedules.col.nextRunAt"),
      dataIndex: "nextRunAt",
      hideInSearch: true,
      render: (_, record) => formatDateTime(record.nextRunAt),
    },
    {
      title: t("schedules.col.actions"),
      valueType: "option",
      fixed: "right",
      width: 140,
      render: (_, record) => {
        const viewExecutionsPath = withTenantQuery(
          `/workspace/executions?triggerType=schedule&triggerId=${encodeURIComponent(record.id)}`,
          activeTenantCode,
        );
        if (!canWrite) {
          return (
            <Button
              type="link"
              size="small"
              style={{ paddingInline: 0 }}
              onClick={() => navigate(viewExecutionsPath)}
            >
              {t("schedules.action.executions")}
            </Button>
          );
        }
        return (
          <Space size={8}>
            <Button
              type="link"
              size="small"
              style={{ paddingInline: 0 }}
              onClick={() => openEdit(record)}
            >
              {t("schedules.action.edit")}
            </Button>
            <Dropdown
              menu={{
                items: [
                  {
                    key: "trigger",
                    label: t("schedules.action.trigger"),
                    onClick: () => void handleTrigger(record),
                  },
                  {
                    key: "executions",
                    label: t("schedules.action.executions"),
                    onClick: () => navigate(viewExecutionsPath),
                  },
                  { type: "divider" },
                  {
                    key: "delete",
                    label: t("schedules.action.delete"),
                    danger: true,
                    onClick: () => handleDelete(record),
                  },
                ],
              }}
            >
              <Button type="link" size="small" style={{ paddingInline: 0 }}>
                {t("common.more")} <DownOutlined style={{ fontSize: 10 }} />
              </Button>
            </Dropdown>
          </Space>
        );
      },
    },
  ];

  const rawPage = Number(searchParams.get("page"));
  const initialPage = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const rawPageSize = Number(searchParams.get("pageSize"));
  const initialPageSize =
    Number.isInteger(rawPageSize) && rawPageSize >= 1 && rawPageSize <= 100
      ? rawPageSize
      : 20;
  const initialKeyword = searchParams.get("keyword")?.trim() || undefined;
  const rawType = searchParams.get("scheduleType");
  const initialScheduleType =
    rawType === "cron" || rawType === "interval" || rawType === "once"
      ? rawType
      : undefined;
  const rawEnabled = searchParams.get("enabled");
  const initialEnabled =
    rawEnabled === "true" || rawEnabled === "false" ? rawEnabled : undefined;

  return (
    <PageContainer title={false}>
      <ProTable<PlaybookScheduleItem>
        actionRef={actionRef}
        rowKey="id"
        columns={columns}
        scroll={{ x: "max-content" }}
        search={{ labelWidth: "auto" }}
        form={{
          initialValues: {
            name: initialKeyword,
            scheduleType: initialScheduleType,
            enabled: initialEnabled,
          },
        }}
        pagination={{
          defaultCurrent: initialPage,
          defaultPageSize: initialPageSize,
          showSizeChanger: true,
        }}
        toolBarRender={() =>
          canWrite
            ? [
                <Button
                  key="create"
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={openCreate}
                >
                  {t("schedules.create")}
                </Button>,
              ]
            : []
        }
        request={async (params) => {
          const nextParams = new URLSearchParams(searchParams);
          const keyword =
            typeof params.name === "string" ? params.name.trim() : "";
          const scheduleType =
            params.scheduleType === "cron" ||
            params.scheduleType === "interval" ||
            params.scheduleType === "once"
              ? (params.scheduleType as ScheduleType)
              : undefined;
          const enabledRaw =
            params.enabled !== undefined && params.enabled !== ""
              ? String(params.enabled)
              : undefined;
          const enabled =
            enabledRaw === "true"
              ? true
              : enabledRaw === "false"
                ? false
                : undefined;

          setOptionalParam(nextParams, "keyword", keyword || undefined);
          setOptionalParam(nextParams, "scheduleType", scheduleType);
          setOptionalParam(nextParams, "enabled", enabledRaw);
          setOptionalParam(
            nextParams,
            "page",
            params.current && params.current > 1
              ? String(params.current)
              : undefined,
          );
          setOptionalParam(
            nextParams,
            "pageSize",
            params.pageSize && params.pageSize !== 20
              ? String(params.pageSize)
              : undefined,
          );
          setSearchParams(nextParams, { replace: true });

          try {
            const res = await fetchPlaybookSchedules({
              keyword: keyword || undefined,
              scheduleType,
              enabled,
              page: params.current ?? 1,
              pageSize: params.pageSize ?? 20,
            });
            return { data: res.items, total: res.total, success: true };
          } catch (error) {
            message.error(
              resolveApiErrorMessage(error, t, "schedules.saveFailed"),
            );
            return { data: [], total: 0, success: false };
          }
        }}
      />

      <Drawer
        title={editing ? t("schedules.editTitle") : t("schedules.createTitle")}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        width={520}
        footer={
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Form form={form} component={false}>
              <Space size={8}>
                <Form.Item name="enabled" valuePropName="checked" noStyle>
                  <Switch size="small" />
                </Form.Item>
                <Typography.Text style={{ fontSize: 13 }}>
                  {t("schedules.form.enabled")}
                </Typography.Text>
              </Space>
            </Form>
            <Space>
              <Button onClick={() => setDrawerOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button
                type="primary"
                loading={saving}
                onClick={() => void handleSave()}
              >
                {t("common.save")}
              </Button>
            </Space>
          </div>
        }
      >
        <Form form={form} layout="vertical" requiredMark="optional">
          {/* Section 1: Basic Info */}
          <Typography.Text
            type="secondary"
            style={{
              display: "block",
              fontSize: 12,
              fontWeight: 500,
              marginBottom: 12,
            }}
          >
            {t("schedules.section.basic")}
          </Typography.Text>

          <Row gutter={12}>
            <Col span={12}>
              <Form.Item
                name="name"
                label={t("schedules.form.name")}
                rules={[{ required: true, max: 128 }]}
                style={{ marginBottom: 14 }}
              >
                <Input placeholder={t("schedules.form.namePlaceholder")} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="playbookId"
                label={t("schedules.form.playbook")}
                rules={[{ required: true }]}
                style={{ marginBottom: 14 }}
              >
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder={t("schedules.form.selectPlaybookFirst")}
                  loading={playbooksQuery.isLoading}
                  options={(playbooksQuery.data?.items ?? []).map((pb) => ({
                    value: pb.id,
                    label: `${pb.name} (${pb.code})`,
                  }))}
                />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item
            name="description"
            label={t("schedules.form.description")}
            rules={[{ max: 500 }]}
            style={{ marginBottom: 0 }}
          >
            <Input placeholder={t("schedules.form.descriptionPlaceholder")} />
          </Form.Item>

          <Divider style={{ margin: "20px 0 16px" }} />

          {/* Section 2: Schedule Rule */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 14,
            }}
          >
            <Typography.Text
              type="secondary"
              style={{ fontSize: 12, fontWeight: 500 }}
            >
              {t("schedules.section.rule")}
            </Typography.Text>
            <Form.Item name="scheduleType" noStyle>
              <Segmented<ScheduleType>
                size="small"
                options={[
                  { value: "cron", label: t("schedules.type.cron") },
                  { value: "interval", label: t("schedules.type.interval") },
                  { value: "once", label: t("schedules.type.once") },
                ]}
              />
            </Form.Item>
          </div>

          {watchedType === "cron" && (
            <>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 6,
                  marginBottom: 12,
                }}
              >
                {CRON_PRESETS.map((preset) => (
                  <Button
                    key={preset.key}
                    size="small"
                    type="dashed"
                    style={{ fontSize: 12 }}
                    onClick={() =>
                      form.setFieldValue("cronPattern", preset.pattern)
                    }
                  >
                    {t(`schedules.preset.${preset.key}`)}
                  </Button>
                ))}
              </div>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item
                    name="cronPattern"
                    label={t("schedules.form.cronPattern")}
                    rules={[{ required: true }]}
                    style={{ marginBottom: 0 }}
                  >
                    <Input
                      placeholder="0 9 * * *"
                      style={{ fontFamily: token.fontFamilyCode }}
                    />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item
                    name="timezone"
                    label={t("schedules.form.timezone")}
                    rules={[{ required: true }]}
                    style={{ marginBottom: 0 }}
                  >
                    <Select showSearch options={TIMEZONE_OPTIONS} />
                  </Form.Item>
                </Col>
              </Row>
            </>
          )}

          {watchedType === "interval" && (
            <Space.Compact style={{ width: "100%" }}>
              <Form.Item
                name="intervalValue"
                rules={[{ required: true }]}
                noStyle
              >
                <InputNumber min={1} max={100000} style={{ width: "70%" }} />
              </Form.Item>
              <Form.Item name="intervalUnit" noStyle>
                <Select
                  style={{ width: "30%" }}
                  options={[
                    { value: "seconds", label: t("schedules.unit.seconds") },
                    { value: "minutes", label: t("schedules.unit.minutes") },
                    { value: "hours", label: t("schedules.unit.hours") },
                    { value: "days", label: t("schedules.unit.days") },
                  ]}
                />
              </Form.Item>
            </Space.Compact>
          )}

          {watchedType === "once" && (
            <Form.Item
              name="runAt"
              label={t("schedules.form.runAt")}
              rules={[{ required: true }]}
              style={{ marginBottom: 0 }}
            >
              <Input type="datetime-local" style={{ width: "100%" }} />
            </Form.Item>
          )}

          <Divider style={{ margin: "20px 0 16px" }} />

          {/* Section 3: Input Parameters */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 10,
            }}
          >
            <Typography.Text
              type="secondary"
              style={{ fontSize: 12, fontWeight: 500 }}
            >
              {t("schedules.section.input")}
            </Typography.Text>
            <Space size={8}>
              <Popover
                trigger="click"
                placement="topRight"
                content={
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                      width: 268,
                    }}
                  >
                    {[
                      { token: "${bizdate}", label: "T-1 yyyymmdd" },
                      { token: "$[yyyy-mm-dd]", label: "T" },
                      { token: "$[yyyy-mm-dd-1]", label: "T-1" },
                      { token: "$[yyyymmdd-7]", label: "T-7" },
                      { token: "$[yyyymm-1]", label: "M-1" },
                      {
                        token: "$[yyyy-mm-dd hh24:mi:ss]",
                        label: "Now",
                      },
                      {
                        token: "$[yyyy-mm-dd hh24:mi:ss-2/24]",
                        label: "-2h",
                      },
                      {
                        token: "$[hh24:mi:ss-30/1440]",
                        label: "-30m",
                      },
                    ].map((item) => (
                      <div
                        key={item.token}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                        }}
                      >
                        <Typography.Text
                          code
                          copyable={{ text: item.token }}
                          style={{ fontSize: 11 }}
                        >
                          {item.token}
                        </Typography.Text>
                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 11 }}
                        >
                          {item.label}
                        </Typography.Text>
                      </div>
                    ))}
                  </div>
                }
              >
                <Button type="link" size="small" style={{ paddingInline: 0 }}>
                  {t("schedules.form.timeVars")}
                </Button>
              </Popover>
              <Segmented<"form" | "json">
                size="small"
                value={inputMode}
                onChange={(nextMode) => {
                  if (nextMode === "json") {
                    form.setFieldValue(
                      "inputJson",
                      JSON.stringify(inputValue ?? {}, null, 2),
                    );
                  } else {
                    const raw = form.getFieldValue("inputJson")?.trim() ?? "";
                    if (raw) {
                      try {
                        const parsed = JSON.parse(raw) as unknown;
                        if (
                          parsed &&
                          typeof parsed === "object" &&
                          !Array.isArray(parsed)
                        ) {
                          setInputValue(parsed as Record<string, unknown>);
                        }
                      } catch {
                        message.error(t("schedules.inputInvalid"));
                        return;
                      }
                    } else {
                      setInputValue({});
                    }
                  }
                  setInputMode(nextMode);
                }}
                options={[
                  { value: "form", label: t("schedules.inputMode.form") },
                  { value: "json", label: "JSON" },
                ]}
              />
            </Space>
          </div>

          {inputMode === "form" ? (
            !watchedPlaybookId ? (
              <div
                style={{
                  padding: "16px 14px",
                  borderRadius: 8,
                  background: token.colorFillQuaternary,
                  textAlign: "center",
                }}
              >
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {t("schedules.form.selectPlaybookFirst")}
                </Typography.Text>
              </div>
            ) : playbookDetailQuery.isLoading ? (
              <div style={{ padding: 20, textAlign: "center" }}>
                <Spin size="small" />
              </div>
            ) : (
              <div
                style={{
                  borderRadius: 8,
                  background: token.colorFillQuaternary,
                }}
              >
                <PlaygroundInputForm
                  schema={activeInputSchema}
                  value={inputValue}
                  onChange={setInputValue}
                />
              </div>
            )
          ) : (
            <Form.Item name="inputJson" noStyle>
              <Input.TextArea
                rows={6}
                style={{ fontFamily: token.fontFamilyCode }}
              />
            </Form.Item>
          )}
        </Form>
      </Drawer>
    </PageContainer>
  );
}
