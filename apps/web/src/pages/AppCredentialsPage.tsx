import {
  CheckCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownOutlined,
  EditOutlined,
  PlusOutlined,
  StopOutlined,
} from "@ant-design/icons";
import {
  type ActionType,
  PageContainer,
  type ProColumns,
  type ProFormInstance,
  ProTable,
} from "@ant-design/pro-components";
import {
  APP_CREDENTIAL_STATUS_FILTERS,
  type AppCredentialItem,
  type AppCredentialStatusFilter,
  type CreateAppCredentialRequest,
  DEFAULT_APP_CREDENTIAL_RPS_LIMIT,
  MAX_APP_CREDENTIAL_RPS_LIMIT,
  type UpdateAppCredentialRequest,
} from "@pc/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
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
  createAppCredential,
  deleteAppCredential,
  fetchAppCredentials,
  updateAppCredential,
} from "../api/appCredentials.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { fetchPlaybooks } from "../api/playbooks.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { AppCredentialLogsDrawer } from "../components/AppCredentialLogsDrawer.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import { CODE_FONT_FAMILY } from "../utils/monacoTheme.ts";
import {
  buildCleanSearchParams,
  parseEnumParam,
  parsePositiveInt,
} from "../utils/urlQuery.ts";

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 20;

const { Text } = Typography;

type ExpiryPreset = "never" | "7d" | "30d" | "90d" | "365d" | "custom";

interface CredentialFormValues {
  name: string;
  description?: string;
  playbookIds: string[];
  rpsLimit?: number | null;
  expiryPreset: ExpiryPreset;
  customExpiresAt?: string;
}

interface CreatedSecretState {
  credential: AppCredentialItem;
  secretKey: string;
}

function toDatetimeLocalValue(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function resolveExpiresAtIso(
  preset: ExpiryPreset,
  customValue?: string,
): string | null {
  if (preset === "never") return null;
  if (preset === "custom") {
    if (!customValue) return null;
    const parsed = new Date(customValue);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  const daysMap: Record<Exclude<ExpiryPreset, "never" | "custom">, number> = {
    "7d": 7,
    "30d": 30,
    "90d": 90,
    "365d": 365,
  };
  const date = new Date(Date.now() + daysMap[preset] * 24 * 60 * 60 * 1000);
  return date.toISOString();
}

function isCredentialExpired(item: AppCredentialItem): boolean {
  return (
    item.expiresAt !== null && new Date(item.expiresAt).getTime() <= Date.now()
  );
}

function asString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

export function AppCredentialsPage() {
  const { hasPermission } = useAuth();
  const { t } = useI18n();
  const { message, modal } = AntdApp.useApp();
  const { token } = theme.useToken();
  const queryClient = useQueryClient();
  const actionRef = useRef<ActionType | undefined>(undefined);
  const searchFormRef = useRef<ProFormInstance | undefined>(undefined);
  const [searchParams, setSearchParams] = useSearchParams();

  const canWrite = hasPermission("app_credential:write");
  const canReadPlaybooks = hasPermission("playbook:read");

  const urlQuery = useMemo(
    () => ({
      keyword: searchParams.get("keyword")?.trim() || undefined,
      status: parseEnumParam(
        searchParams.get("status"),
        APP_CREDENTIAL_STATUS_FILTERS,
      ),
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
      keyword: urlQuery.keyword,
      status: urlQuery.status,
    });
  }, [urlQuery.keyword, urlQuery.status]);

  const updateUrlQuery = (patch: {
    keyword?: string;
    status?: AppCredentialStatusFilter;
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

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AppCredentialItem | null>(null);
  const [createdSecret, setCreatedSecret] = useState<CreatedSecretState | null>(
    null,
  );
  const [logsCredential, setLogsCredential] =
    useState<AppCredentialItem | null>(null);
  const [playbookSearch, setPlaybookSearch] = useState("");
  const [debouncedPlaybookSearch, setDebouncedPlaybookSearch] = useState("");
  const playbookLabelCacheRef = useRef<Map<string, string>>(new Map());
  const [form] = Form.useForm<CredentialFormValues>();
  const expiryPreset = Form.useWatch("expiryPreset", form);
  const selectedPlaybookIds = Form.useWatch("playbookIds", form);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedPlaybookSearch(playbookSearch.trim());
    }, 200);
    return () => clearTimeout(timer);
  }, [playbookSearch]);

  const playbooksQuery = useQuery({
    queryKey: ["playbooks", "published-options", debouncedPlaybookSearch],
    queryFn: () =>
      fetchPlaybooks({
        status: "published",
        keyword: debouncedPlaybookSearch || undefined,
        page: 1,
        pageSize: 50,
      }),
    enabled: formOpen && canReadPlaybooks,
  });

  const playbookOptions = useMemo(() => {
    const map = new Map<string, { label: string; value: string }>();
    for (const pb of playbooksQuery.data?.items ?? []) {
      const label = `${pb.name} (${pb.code})`;
      playbookLabelCacheRef.current.set(pb.id, label);
      map.set(pb.id, { value: pb.id, label });
    }
    for (const bound of editing?.playbooks ?? []) {
      const label = `${bound.name} (${bound.code})`;
      playbookLabelCacheRef.current.set(bound.id, label);
      if (!map.has(bound.id)) {
        map.set(bound.id, { value: bound.id, label });
      }
    }
    for (const selectedId of selectedPlaybookIds ?? []) {
      if (!map.has(selectedId)) {
        const cachedLabel = playbookLabelCacheRef.current.get(selectedId);
        if (cachedLabel) {
          map.set(selectedId, { value: selectedId, label: cachedLabel });
        }
      }
    }
    return Array.from(map.values());
  }, [playbooksQuery.data?.items, editing?.playbooks, selectedPlaybookIds]);

  const refreshTable = () => {
    void actionRef.current?.reload();
    void queryClient.invalidateQueries({
      queryKey: ["admin", "app-credentials"],
    });
  };

  const closeFormModal = () => {
    setFormOpen(false);
    setEditing(null);
    setPlaybookSearch("");
    setDebouncedPlaybookSearch("");
  };

  const createMutation = useMutation({
    mutationFn: (payload: CreateAppCredentialRequest) =>
      createAppCredential(payload),
    onSuccess: (res) => {
      message.success(t("appCredentials.msg.created"));
      closeFormModal();
      setCreatedSecret(res);
      refreshTable();
    },
    onError: (err) => {
      message.error(resolveApiErrorMessage(err, t, "err.REQUEST_FAILED"));
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: UpdateAppCredentialRequest;
    }) => updateAppCredential(id, payload),
    onSuccess: () => {
      message.success(t("appCredentials.msg.updated"));
      closeFormModal();
      refreshTable();
    },
    onError: (err) => {
      message.error(resolveApiErrorMessage(err, t, "err.REQUEST_FAILED"));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteAppCredential(id),
    onSuccess: () => {
      message.success(t("appCredentials.msg.deleted"));
      refreshTable();
    },
    onError: (err) => {
      message.error(resolveApiErrorMessage(err, t, "err.REQUEST_FAILED"));
    },
  });

  const openCreateModal = () => {
    setEditing(null);
    form.setFieldsValue({
      name: "",
      description: "",
      playbookIds: [],
      rpsLimit: DEFAULT_APP_CREDENTIAL_RPS_LIMIT,
      expiryPreset: "never",
      customExpiresAt: undefined,
    });
    setFormOpen(true);
  };

  const openEditModal = (record: AppCredentialItem) => {
    setEditing(record);
    form.setFieldsValue({
      name: record.name,
      description: record.description,
      playbookIds: record.playbooks.map((p) => p.id),
      rpsLimit: record.rpsLimit,
      expiryPreset: record.expiresAt ? "custom" : "never",
      customExpiresAt: record.expiresAt
        ? toDatetimeLocalValue(record.expiresAt)
        : undefined,
    });
    setFormOpen(true);
  };

  const handleSubmit = async () => {
    let values: CredentialFormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const payload = {
      name: values.name,
      description: values.description ?? "",
      playbookIds: values.playbookIds ?? [],
      rpsLimit: values.rpsLimit ?? null,
      expiresAt: resolveExpiresAtIso(
        values.expiryPreset,
        values.customExpiresAt,
      ),
    };

    try {
      if (editing) {
        await updateMutation.mutateAsync({ id: editing.id, payload });
      } else {
        await createMutation.mutateAsync(payload);
      }
    } catch {
      // Error feedback is handled by mutation onError.
    }
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      message.success(t("appCredentials.msg.copied"));
    } catch {
      message.error(t("appCredentials.msg.copyFailed"));
    }
  };

  const columns: ProColumns<AppCredentialItem>[] = [
    {
      title: t("appCredentials.col.name"),
      dataIndex: "keyword",
      width: 240,
      render: (_, record) => (
        <div>
          <Text strong style={{ display: "block" }}>
            {record.name}
          </Text>
          {record.description && (
            <Text
              type="secondary"
              ellipsis={{ tooltip: record.description }}
              style={{ display: "block", fontSize: 12, maxWidth: 220 }}
            >
              {record.description}
            </Text>
          )}
        </div>
      ),
    },
    {
      title: t("appCredentials.col.playbooks"),
      dataIndex: "playbooks",
      search: false,
      width: 240,
      render: (_, record) => {
        if (record.playbooks.length === 0) {
          return (
            <Text type="secondary">{t("appCredentials.playbooks.none")}</Text>
          );
        }
        const preview = record.playbooks.slice(0, 2);
        const rest = record.playbooks.slice(2);
        return (
          <Space size={[4, 4]} wrap>
            {preview.map((pb) => (
              <Tag key={pb.id}>{pb.name}</Tag>
            ))}
            {rest.length > 0 && (
              <Tooltip
                title={rest.map((p) => `${p.name} (${p.code})`).join("、")}
              >
                <Tag>+{rest.length}</Tag>
              </Tooltip>
            )}
          </Space>
        );
      },
    },
    {
      title: t("appCredentials.col.rpsLimit"),
      dataIndex: "rpsLimit",
      search: false,
      width: 120,
      render: (_, record) =>
        record.rpsLimit !== null
          ? t("appCredentials.rpsLimit.value", { count: record.rpsLimit })
          : t("appCredentials.rpsLimit.unlimited"),
    },
    {
      title: t("appCredentials.col.status"),
      dataIndex: "status",
      valueType: "select",
      width: 100,
      valueEnum: {
        active: {
          text: t("appCredentials.status.active"),
          status: "Success",
        },
        disabled: {
          text: t("appCredentials.status.disabled"),
          status: "Default",
        },
        expired: {
          text: t("appCredentials.status.expired"),
          status: "Warning",
        },
      },
      render: (_, record) => {
        if (record.status === "disabled") {
          return <Tag>{t("appCredentials.status.disabled")}</Tag>;
        }
        if (isCredentialExpired(record)) {
          return (
            <Tag color="warning">{t("appCredentials.status.expired")}</Tag>
          );
        }
        return <Tag color="success">{t("appCredentials.status.active")}</Tag>;
      },
    },
    {
      title: t("appCredentials.col.expiresAt"),
      dataIndex: "expiresAt",
      search: false,
      width: 175,
      render: (_, record) =>
        record.expiresAt ? (
          new Date(record.expiresAt).toLocaleString()
        ) : (
          <Text type="secondary">{t("appCredentials.expiry.never")}</Text>
        ),
    },
    {
      title: t("appCredentials.col.createdBy"),
      dataIndex: "createdBy",
      search: false,
      width: 120,
      render: (_, record) => record.createdBy || "-",
    },
    {
      title: t("appCredentials.col.updatedAt"),
      dataIndex: "updatedAt",
      valueType: "dateTime",
      search: false,
      width: 175,
    },
    {
      title: t("appCredentials.col.actions"),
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
            onClick={() => setLogsCredential(record)}
          >
            {t("appCredentials.action.logs")}
          </Button>
        );

        if (!canWrite) {
          return [logsButton];
        }

        const isActive = record.status === "active";
        const moreItems: MenuProps["items"] = [
          {
            key: "edit",
            icon: <EditOutlined />,
            label: t("appCredentials.action.edit"),
            onClick: () => openEditModal(record),
          },
          { type: "divider" },
          {
            key: "toggle",
            icon: isActive ? <StopOutlined /> : <CheckCircleOutlined />,
            label: isActive
              ? t("appCredentials.action.disable")
              : t("appCredentials.action.enable"),
            danger: isActive,
            onClick: () => {
              modal.confirm({
                title: isActive
                  ? t("appCredentials.confirm.disable", { name: record.name })
                  : t("appCredentials.confirm.enable", { name: record.name }),
                okButtonProps: { danger: isActive },
                onOk: () =>
                  updateMutation.mutateAsync({
                    id: record.id,
                    payload: { status: isActive ? "disabled" : "active" },
                  }),
              });
            },
          },
          {
            key: "delete",
            icon: <DeleteOutlined />,
            label: t("appCredentials.action.delete"),
            danger: true,
            onClick: () => {
              modal.confirm({
                title: t("appCredentials.confirm.delete", {
                  name: record.name,
                }),
                okButtonProps: { danger: true },
                onOk: () => deleteMutation.mutateAsync(record.id),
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

  const samplePlaybookCode =
    createdSecret?.credential.playbooks[0]?.code ?? "<playbook-code>";
  const sampleCurl = createdSecret
    ? `curl -X POST "${window.location.origin}/api/v1/playbooks/${samplePlaybookCode}/executions" \\\n  -H "Authorization: Bearer ${createdSecret.secretKey}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"input":{}}'`
    : "";

  return (
    <PageContainer title={false}>
      <ProTable<AppCredentialItem>
        rowKey="id"
        actionRef={actionRef}
        formRef={searchFormRef}
        columns={columns}
        scroll={{ x: "max-content" }}
        search={{ labelWidth: "auto" }}
        params={{
          keyword: urlQuery.keyword,
          status: urlQuery.status,
          page: urlQuery.page,
          pageSize: urlQuery.pageSize,
        }}
        form={{
          initialValues: {
            keyword: urlQuery.keyword,
            status: urlQuery.status,
          },
        }}
        onSubmit={(values) => {
          updateUrlQuery({
            keyword: asString(values.keyword),
            status: parseEnumParam(
              asString(values.status) ?? null,
              APP_CREDENTIAL_STATUS_FILTERS,
            ),
            page: DEFAULT_PAGE,
            pageSize: urlQuery.pageSize,
          });
        }}
        onReset={() => {
          updateUrlQuery({
            keyword: undefined,
            status: undefined,
            page: DEFAULT_PAGE,
            pageSize: DEFAULT_PAGE_SIZE,
          });
        }}
        pagination={{
          current: urlQuery.page,
          pageSize: urlQuery.pageSize,
          showSizeChanger: true,
          onChange: (page, pageSize) => {
            updateUrlQuery({
              keyword: urlQuery.keyword,
              status: urlQuery.status,
              page,
              pageSize,
            });
          },
        }}
        toolBarRender={() =>
          canWrite
            ? [
                <Button
                  key="create"
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={openCreateModal}
                >
                  {t("appCredentials.create")}
                </Button>,
              ]
            : []
        }
        request={async (params) => {
          try {
            const data = await fetchAppCredentials({
              keyword: params.keyword,
              status: params.status,
              page: params.page,
              pageSize: params.pageSize,
            });
            return {
              data: data.items,
              total: data.total,
              success: true,
            };
          } catch (error) {
            message.error(
              resolveApiErrorMessage(error, t, "err.REQUEST_FAILED"),
            );
            return {
              data: [],
              total: 0,
              success: false,
            };
          }
        }}
      />

      <Modal
        title={
          editing
            ? t("appCredentials.modal.editTitle")
            : t("appCredentials.modal.createTitle")
        }
        open={formOpen}
        onCancel={closeFormModal}
        onOk={() => void handleSubmit()}
        confirmLoading={createMutation.isPending || updateMutation.isPending}
        destroyOnClose
        width={560}
      >
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item
            name="name"
            label={t("appCredentials.field.name")}
            rules={[
              {
                required: true,
                whitespace: true,
                message: t("appCredentials.validation.nameRequired"),
              },
              { max: 128 },
            ]}
          >
            <Input
              autoComplete="off"
              placeholder={t("appCredentials.placeholder.name")}
            />
          </Form.Item>

          <Form.Item
            name="description"
            label={t("appCredentials.field.description")}
            rules={[{ max: 1000 }]}
          >
            <Input.TextArea
              rows={2}
              placeholder={t("appCredentials.placeholder.description")}
            />
          </Form.Item>

          <Form.Item
            name="playbookIds"
            label={t("appCredentials.field.playbooks")}
          >
            <Select
              mode="multiple"
              allowClear
              showSearch
              filterOption={false}
              onSearch={setPlaybookSearch}
              loading={playbooksQuery.isFetching}
              options={playbookOptions}
              placeholder={t("appCredentials.placeholder.playbooks")}
            />
          </Form.Item>

          <Form.Item
            name="rpsLimit"
            label={t("appCredentials.field.rpsLimit")}
            rules={[
              {
                type: "number",
                min: 1,
                max: MAX_APP_CREDENTIAL_RPS_LIMIT,
                message: t("appCredentials.validation.rpsLimitRange", {
                  max: MAX_APP_CREDENTIAL_RPS_LIMIT,
                }),
              },
            ]}
          >
            <InputNumber
              style={{ width: "100%" }}
              precision={0}
              min={1}
              max={MAX_APP_CREDENTIAL_RPS_LIMIT}
              placeholder={t("appCredentials.placeholder.rpsLimit")}
            />
          </Form.Item>

          <Form.Item
            name="expiryPreset"
            label={t("appCredentials.field.expiresAt")}
          >
            <Select
              options={[
                { value: "never", label: t("appCredentials.expiry.never") },
                { value: "7d", label: t("appCredentials.expiry.7d") },
                { value: "30d", label: t("appCredentials.expiry.30d") },
                { value: "90d", label: t("appCredentials.expiry.90d") },
                { value: "365d", label: t("appCredentials.expiry.365d") },
                { value: "custom", label: t("appCredentials.expiry.custom") },
              ]}
            />
          </Form.Item>

          {expiryPreset === "custom" && (
            <Form.Item
              name="customExpiresAt"
              rules={[
                {
                  required: true,
                  message: t("appCredentials.validation.expiresAtRequired"),
                },
              ]}
            >
              <Input type="datetime-local" />
            </Form.Item>
          )}
        </Form>
      </Modal>

      <Modal
        title={t("appCredentials.secretModal.title")}
        open={Boolean(createdSecret)}
        maskClosable={false}
        closable={false}
        width={600}
        footer={
          <Button type="primary" onClick={() => setCreatedSecret(null)}>
            {t("appCredentials.secretModal.confirm")}
          </Button>
        }
      >
        {createdSecret && (
          <Space direction="vertical" size={16} style={{ width: "100%" }}>
            <Text type="secondary">
              {t("appCredentials.secretModal.notice")}
            </Text>

            <div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 6,
                }}
              >
                <Text strong>{t("appCredentials.secretModal.keyLabel")}</Text>
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() => void copyText(createdSecret.secretKey)}
                >
                  {t("appCredentials.secretModal.copy")}
                </Button>
              </div>
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: token.borderRadius,
                  background: token.colorFillAlter,
                  border: `1px solid ${token.colorBorderSecondary}`,
                  fontFamily: CODE_FONT_FAMILY,
                  fontSize: 13,
                  wordBreak: "break-all",
                }}
              >
                {createdSecret.secretKey}
              </div>
            </div>

            <div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 6,
                }}
              >
                <Text strong>{t("appCredentials.secretModal.curlLabel")}</Text>
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() => void copyText(sampleCurl)}
                >
                  {t("appCredentials.secretModal.copy")}
                </Button>
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: "10px 12px",
                  borderRadius: token.borderRadius,
                  background: token.colorFillAlter,
                  border: `1px solid ${token.colorBorderSecondary}`,
                  fontFamily: CODE_FONT_FAMILY,
                  fontSize: 12,
                  overflowX: "auto",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-all",
                }}
              >
                {sampleCurl}
              </pre>
            </div>
          </Space>
        )}
      </Modal>

      <AppCredentialLogsDrawer
        credential={logsCredential}
        onClose={() => setLogsCredential(null)}
      />
    </PageContainer>
  );
}
