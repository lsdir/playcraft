import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  CloudDownloadOutlined,
  CopyOutlined,
  DeleteOutlined,
  DeploymentUnitOutlined,
  DownOutlined,
  EditOutlined,
  EyeOutlined,
  PlusOutlined,
  SearchOutlined,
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
  MODEL_PROTOCOLS,
  MODEL_PROVIDER_CODE_PATTERN,
  MODEL_PROVIDER_PRESETS,
  MODEL_TYPES,
  type ModelDefinition,
  type ModelProtocol,
  type ModelProviderItem,
  type ModelType,
  type RemoteModelItem,
  type TestModelResponse,
} from "@pc/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Checkbox,
  Collapse,
  Descriptions,
  Drawer,
  Dropdown,
  Empty,
  Form,
  Input,
  type MenuProps,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import {
  createModelProvider,
  deleteModelProvider,
  fetchModelProviders,
  fetchRemoteModels,
  testModelProvider,
  updateModelProvider,
} from "../api/admin.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import type { MessageKey } from "../preferences/messages.ts";
import {
  buildCleanSearchParams,
  parseEnumParam,
  parsePositiveInt,
} from "../utils/urlQuery.ts";

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 20;
const ENABLED_VALUES = ["true", "false"] as const;

const { Text, Title } = Typography;

function formatCompactTokens(value: number): string {
  if (value >= 1_000_000) {
    if (value % 1_048_576 === 0) return `${value / 1_048_576}M`;
    if (value % 1_000_000 === 0) return `${value / 1_000_000}M`;
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (value >= 1_000) {
    if (value % 1_024 === 0) return `${value / 1_024}K`;
    if (value % 1_000 === 0) return `${value / 1_000}K`;
    return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  }
  return String(value);
}

const MODALITY_TAG_COLOR: Record<string, string> = {
  text: "default",
  image: "blue",
  audio: "purple",
  video: "cyan",
  file: "geekblue",
};

const PROTOCOL_TAG_COLOR: Record<ModelProtocol, string> = {
  openai: "blue",
  anthropic: "purple",
  gemini: "cyan",
};

interface ProviderFormValues {
  code: string;
  name: string;
  protocol: ModelProtocol;
  baseUrl: string;
  apiKey?: string;
  description?: string;
}

interface ModelFormValues {
  id: string;
  name: string;
  type: ModelType;
  enabled: boolean;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

type Translator = ReturnType<typeof useI18n>["t"];

function ModelTypeTag({
  type,
  t,
  noMargin,
}: {
  type: ModelType;
  t: Translator;
  noMargin?: boolean;
}) {
  return (
    <Tag
      color={type === "chat" ? "geekblue" : "gold"}
      style={noMargin ? { marginInlineEnd: 0 } : undefined}
    >
      {t(`models.type.${type}` as MessageKey)}
    </Tag>
  );
}

function ProviderFormFields({
  t,
  protocolOptions,
  apiKeyItem,
  isEdit = false,
}: {
  t: Translator;
  protocolOptions: Array<{ value: ModelProtocol; label: string }>;
  apiKeyItem: ReactNode;
  isEdit?: boolean;
}) {
  return (
    <>
      <Form.Item
        label={t("models.provider.code")}
        name="code"
        rules={[
          { required: true, message: t("models.provider.codeRequired") },
          {
            pattern: MODEL_PROVIDER_CODE_PATTERN,
            message: t("models.provider.codePattern"),
          },
        ]}
      >
        <Input
          autoComplete="off"
          maxLength={64}
          disabled={isEdit}
          placeholder={t("models.provider.codePlaceholder")}
        />
      </Form.Item>
      <Form.Item
        label={t("models.provider.name")}
        name="name"
        rules={[{ required: true, message: t("models.provider.nameRequired") }]}
      >
        <Input autoComplete="off" maxLength={128} />
      </Form.Item>
      <Form.Item
        label={t("models.provider.protocol")}
        name="protocol"
        rules={[{ required: true }]}
      >
        <Select options={protocolOptions} />
      </Form.Item>
      <Form.Item
        label={t("models.provider.baseUrl")}
        name="baseUrl"
        rules={[
          { required: true, message: t("models.provider.baseUrlRequired") },
        ]}
      >
        <Input autoComplete="off" maxLength={512} />
      </Form.Item>
      {apiKeyItem}
      <Form.Item label={t("models.provider.description")} name="description">
        <Input autoComplete="off" maxLength={500} />
      </Form.Item>
    </>
  );
}

function TokenMetricCard({
  label,
  value,
  token,
}: {
  label: string;
  value: number;
  token: ReturnType<typeof theme.useToken>["token"];
}) {
  return (
    <div
      style={{
        padding: "12px 16px",
        background: token.colorBgContainer,
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadiusLG,
      }}
    >
      <Text type="secondary" style={{ fontSize: 12 }}>
        {label}
      </Text>
      <div
        style={{
          fontSize: 22,
          fontWeight: 600,
          lineHeight: 1.3,
          marginTop: 4,
          color: token.colorTextHeading,
        }}
      >
        {formatCompactTokens(value)}
      </div>
      <Text type="secondary" style={{ fontSize: 12 }}>
        {value.toLocaleString()} tokens
      </Text>
    </div>
  );
}

function ModalityTagList({ modalities }: { modalities: readonly string[] }) {
  return (
    <Space wrap size={[4, 4]}>
      {modalities.map((mod) => (
        <Tag
          key={mod}
          color={MODALITY_TAG_COLOR[mod.toLowerCase()]}
          style={{ marginInlineEnd: 0 }}
        >
          {mod}
        </Tag>
      ))}
    </Space>
  );
}

function ModelDetailModal({
  model,
  onClose,
  t,
  token,
  onCopied,
}: {
  model: ModelDefinition | null;
  onClose: () => void;
  t: Translator;
  token: ReturnType<typeof theme.useToken>["token"];
  onCopied: () => void;
}) {
  const meta = model?.metadata;
  const hasTokenMetrics =
    meta?.contextWindow !== undefined || meta?.maxOutputTokens !== undefined;
  const hasStructuredSpecs = Boolean(
    meta?.inputModalities ||
      meta?.outputModalities ||
      meta?.effortLevels ||
      meta?.supportedFeatures ||
      meta?.description,
  );
  const rawJsonText = meta?.raw ? JSON.stringify(meta.raw, null, 2) : "";

  return (
    <Modal
      title={t("models.detail.title")}
      open={Boolean(model)}
      width={680}
      footer={null}
      onCancel={onClose}
      destroyOnHidden
    >
      {model && (
        <Space direction="vertical" size={16} style={{ width: "100%" }}>
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: 12,
              padding: "14px 16px",
              background: token.colorFillAlter,
              border: `1px solid ${token.colorBorderSecondary}`,
              borderRadius: token.borderRadiusLG,
            }}
          >
            <div style={{ minWidth: 0 }}>
              <Title
                level={5}
                style={{ margin: 0, marginBottom: 6 }}
                ellipsis={{ tooltip: model.name }}
              >
                {model.name}
              </Title>
              <Space wrap size={[8, 4]}>
                <Text code copyable={{ text: model.id }}>
                  {model.id}
                </Text>
                {meta?.ownedBy && (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {t("models.detail.ownedBy")}: {meta.ownedBy}
                  </Text>
                )}
              </Space>
            </div>
            <Space size={6} style={{ flexShrink: 0 }}>
              <ModelTypeTag type={model.type} t={t} noMargin />
              <Tag
                color={model.enabled ? "success" : "default"}
                style={{ marginInlineEnd: 0 }}
              >
                {model.enabled
                  ? t("models.status.enabled")
                  : t("models.status.disabled")}
              </Tag>
              {meta?.lifecycle && (
                <Tag style={{ marginInlineEnd: 0 }}>{meta.lifecycle}</Tag>
              )}
            </Space>
          </div>

          {hasTokenMetrics && (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
                gap: 12,
              }}
            >
              {meta?.contextWindow !== undefined && (
                <TokenMetricCard
                  label={t("models.detail.contextWindow")}
                  value={meta.contextWindow}
                  token={token}
                />
              )}
              {meta?.maxOutputTokens !== undefined && (
                <TokenMetricCard
                  label={t("models.detail.maxOutputTokens")}
                  value={meta.maxOutputTokens}
                  token={token}
                />
              )}
            </div>
          )}

          {hasStructuredSpecs && (
            <Descriptions
              bordered
              size="small"
              column={2}
              labelStyle={{ width: 112 }}
            >
              {meta?.inputModalities && (
                <Descriptions.Item label={t("models.detail.inputModalities")}>
                  <ModalityTagList modalities={meta.inputModalities} />
                </Descriptions.Item>
              )}
              {meta?.outputModalities && (
                <Descriptions.Item label={t("models.detail.outputModalities")}>
                  <ModalityTagList modalities={meta.outputModalities} />
                </Descriptions.Item>
              )}
              {meta?.effortLevels && (
                <Descriptions.Item
                  label={t("models.detail.effortLevels")}
                  span={2}
                >
                  <Space wrap size={[6, 4]}>
                    {meta.effortLevels.map((level) => {
                      const isDefault = level === meta.defaultEffortLevel;
                      return (
                        <Tag
                          key={level}
                          color={isDefault ? "blue" : undefined}
                          style={{ marginInlineEnd: 0 }}
                        >
                          {isDefault
                            ? `${level} · ${t("models.detail.defaultTag")}`
                            : level}
                        </Tag>
                      );
                    })}
                  </Space>
                </Descriptions.Item>
              )}
              {meta?.supportedFeatures && (
                <Descriptions.Item
                  label={t("models.detail.supportedFeatures")}
                  span={2}
                >
                  <Space wrap size={[6, 4]}>
                    {meta.supportedFeatures.map((feat) => (
                      <Tag key={feat} style={{ marginInlineEnd: 0 }}>
                        {feat}
                      </Tag>
                    ))}
                  </Space>
                </Descriptions.Item>
              )}
              {meta?.description && (
                <Descriptions.Item
                  label={t("models.detail.description")}
                  span={2}
                >
                  {meta.description}
                </Descriptions.Item>
              )}
            </Descriptions>
          )}

          {rawJsonText && (
            <Collapse
              size="small"
              items={[
                {
                  key: "raw",
                  label: t("models.detail.rawMetadata"),
                  extra: (
                    <Button
                      type="link"
                      size="small"
                      icon={<CopyOutlined />}
                      style={{ padding: 0, height: "auto" }}
                      onClick={(e) => {
                        e.stopPropagation();
                        void navigator.clipboard
                          .writeText(rawJsonText)
                          .then(onCopied);
                      }}
                    >
                      {t("models.detail.copyJson")}
                    </Button>
                  ),
                  children: (
                    <pre
                      style={{
                        margin: 0,
                        padding: 12,
                        maxHeight: 280,
                        overflow: "auto",
                        fontSize: 12,
                        lineHeight: 1.5,
                        background: token.colorFillAlter,
                        border: `1px solid ${token.colorBorderSecondary}`,
                        borderRadius: token.borderRadiusSM,
                      }}
                    >
                      {rawJsonText}
                    </pre>
                  ),
                },
              ]}
            />
          )}
        </Space>
      )}
    </Modal>
  );
}

export function ModelsPage() {
  const { hasPermission } = useAuth();
  const { t } = useI18n();
  const { token } = theme.useToken();
  const { message, modal } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const actionRef = useRef<ActionType | undefined>(undefined);
  const searchFormRef = useRef<ProFormInstance | undefined>(undefined);
  const [searchParams, setSearchParams] = useSearchParams();

  const canWrite = hasPermission("model:write");

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedPresetKey, setSelectedPresetKey] = useState("openai");
  const [editingProvider, setEditingProvider] =
    useState<ModelProviderItem | null>(null);
  const [activeModelsProvider, setActiveModelsProvider] =
    useState<ModelProviderItem | null>(null);
  const [modelModalOpen, setModelModalOpen] = useState(false);
  const [editingModel, setEditingModel] = useState<ModelDefinition | null>(
    null,
  );
  const [detailModel, setDetailModel] = useState<ModelDefinition | null>(null);
  const [fetchModalOpen, setFetchModalOpen] = useState(false);
  const [remoteModels, setRemoteModels] = useState<RemoteModelItem[]>([]);
  const [selectedRemoteIds, setSelectedRemoteIds] = useState<string[]>([]);
  const [remoteFilter, setRemoteFilter] = useState("");
  const [testingModelKey, setTestingModelKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, TestModelResponse>
  >({});

  const [createForm] = Form.useForm<ProviderFormValues>();
  const [editForm] = Form.useForm<ProviderFormValues>();
  const [modelForm] = Form.useForm<ModelFormValues>();

  const urlQuery = useMemo(
    () => ({
      name: searchParams.get("name")?.trim() || undefined,
      protocol: parseEnumParam(searchParams.get("protocol"), MODEL_PROTOCOLS),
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
      name: urlQuery.name,
      protocol: urlQuery.protocol,
      enabled: urlQuery.enabled,
    });
  }, [urlQuery.name, urlQuery.protocol, urlQuery.enabled]);

  const updateUrlQuery = (patch: {
    name?: string;
    protocol?: ModelProtocol;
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

  const refreshTable = () => {
    void actionRef.current?.reload();
    void queryClient.invalidateQueries({ queryKey: ["model-options"] });
  };

  const createMutation = useMutation({
    mutationFn: createModelProvider,
    onSuccess(result) {
      if (result.autoSyncError) {
        message.warning(t("models.msg.createSyncFailed"));
      } else if ((result.autoSyncedCount ?? 0) > 0) {
        message.success(
          t("models.msg.createSynced", { count: result.autoSyncedCount ?? 0 }),
        );
      } else {
        message.success(t("models.msg.createSuccess"));
      }
      setCreateOpen(false);
      createForm.resetFields();
      refreshTable();
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "models.msg.createFailed"),
      );
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: Parameters<typeof updateModelProvider>[1];
    }) => updateModelProvider(id, payload),
    onSuccess(result) {
      const updated = result.provider;
      if ((result.autoSyncedCount ?? 0) > 0) {
        message.success(
          t("models.msg.saveSynced", { count: result.autoSyncedCount ?? 0 }),
        );
      } else {
        message.success(t("models.msg.saveSuccess"));
      }
      setEditingProvider((prev) => (prev?.id === updated.id ? null : prev));
      setActiveModelsProvider((prev) =>
        prev?.id === updated.id ? updated : prev,
      );
      refreshTable();
    },
    onError(error) {
      message.error(resolveApiErrorMessage(error, t, "models.msg.saveFailed"));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteModelProvider,
    onSuccess(_, deletedId) {
      message.success(t("models.msg.deleteSuccess"));
      setActiveModelsProvider((prev) => (prev?.id === deletedId ? null : prev));
      refreshTable();
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "models.msg.deleteFailed"),
      );
    },
  });

  const fetchRemoteMutation = useMutation({
    mutationFn: fetchRemoteModels,
    onSuccess(list) {
      setRemoteModels(list);
      setSelectedRemoteIds([]);
      setRemoteFilter("");
      setFetchModalOpen(true);
    },
    onError(error) {
      message.error(resolveApiErrorMessage(error, t, "models.msg.fetchFailed"));
    },
  });

  const openCreateModal = () => {
    const preset = MODEL_PROVIDER_PRESETS[0];
    setSelectedPresetKey(preset?.key ?? "openai");
    createForm.setFieldsValue({
      code: preset && preset.key !== "custom" ? preset.key : "",
      name: preset?.name ?? "",
      protocol: preset?.protocol ?? "openai",
      baseUrl: preset?.baseUrl ?? "",
      apiKey: "",
      description: "",
    });
    setCreateOpen(true);
  };

  const applyPreset = (presetKey: string) => {
    setSelectedPresetKey(presetKey);
    const preset = MODEL_PROVIDER_PRESETS.find((p) => p.key === presetKey);
    if (!preset) return;
    createForm.setFieldsValue({
      code: preset.key !== "custom" ? preset.key : "",
      name: preset.name,
      protocol: preset.protocol,
      baseUrl: preset.baseUrl,
    });
  };

  const handleSaveModels = (
    provider: ModelProviderItem,
    nextModels: ModelDefinition[],
  ) => {
    updateMutation.mutate({
      id: provider.id,
      payload: { models: nextModels },
    });
  };

  const handleModelFormSubmit = (values: ModelFormValues) => {
    if (!activeModelsProvider) return;
    const trimmedId = values.id.trim();
    const nextItem: ModelDefinition = {
      id: trimmedId,
      name: values.name.trim() || trimmedId,
      type: values.type,
      enabled: values.enabled ?? true,
      ...(editingModel?.metadata ? { metadata: editingModel.metadata } : {}),
    };

    const nextModels = editingModel
      ? activeModelsProvider.models.map((m) =>
          m.id === editingModel.id ? nextItem : m,
        )
      : [...activeModelsProvider.models, nextItem];

    updateMutation.mutate(
      {
        id: activeModelsProvider.id,
        payload: { models: nextModels },
      },
      {
        onSuccess() {
          setModelModalOpen(false);
          setEditingModel(null);
        },
      },
    );
  };

  const handleImportRemoteModels = () => {
    if (!activeModelsProvider || selectedRemoteIds.length === 0) return;
    const selectedSet = new Set(selectedRemoteIds);
    const remoteById = new Map(remoteModels.map((item) => [item.id, item]));
    const existingIds = new Set(activeModelsProvider.models.map((m) => m.id));

    let syncedCount = 0;
    const updatedExisting = activeModelsProvider.models.map((existing) => {
      if (!selectedSet.has(existing.id)) return existing;
      const remote = remoteById.get(existing.id);
      if (!remote) return existing;
      syncedCount += 1;
      return {
        ...existing,
        name: remote.name,
        ...(remote.metadata ? { metadata: remote.metadata } : {}),
      };
    });

    const toAdd: ModelDefinition[] = remoteModels
      .filter((item) => selectedSet.has(item.id) && !existingIds.has(item.id))
      .map((item) => ({
        id: item.id,
        name: item.name,
        type: item.type,
        enabled: true,
        ...(item.metadata ? { metadata: item.metadata } : {}),
      }));

    if (toAdd.length === 0 && syncedCount === 0) {
      setFetchModalOpen(false);
      return;
    }

    const totalChanged = toAdd.length + syncedCount;
    updateMutation.mutate(
      {
        id: activeModelsProvider.id,
        payload: { models: [...updatedExisting, ...toAdd] },
      },
      {
        onSuccess() {
          message.success(
            syncedCount > 0 && toAdd.length === 0
              ? t("models.msg.syncSuccess", { count: syncedCount })
              : t("models.msg.importSuccess", { count: totalChanged }),
          );
          setFetchModalOpen(false);
        },
      },
    );
  };

  const handleTestModel = async (providerId: string, modelId: string) => {
    const resultKey = `${providerId}:${modelId}`;
    setTestingModelKey(resultKey);
    try {
      const result = await testModelProvider(providerId, modelId);
      setTestResults((prev) => ({ ...prev, [resultKey]: result }));
      if (result.ok) {
        message.success(
          t("models.msg.testSuccess", { latency: result.latencyMs }),
        );
      } else {
        message.error(t("models.msg.testFailed", { reason: result.message }));
      }
    } catch (error) {
      const msg = resolveApiErrorMessage(error, t, "err.REQUEST_FAILED");
      setTestResults((prev) => ({
        ...prev,
        [resultKey]: { ok: false, latencyMs: 0, message: msg },
      }));
      message.error(t("models.msg.testFailed", { reason: msg }));
    } finally {
      setTestingModelKey(null);
    }
  };

  const protocolOptions = useMemo(
    () =>
      MODEL_PROTOCOLS.map((p) => ({
        value: p,
        label: t(`models.provider.protocol.${p}` as MessageKey),
      })),
    [t],
  );

  const existingModelIdSet = useMemo(
    () => new Set((activeModelsProvider?.models ?? []).map((m) => m.id)),
    [activeModelsProvider?.models],
  );

  const visibleRemoteModels = useMemo(() => {
    const q = remoteFilter.trim().toLowerCase();
    if (!q) return remoteModels;
    return remoteModels.filter(
      (m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q),
    );
  }, [remoteModels, remoteFilter]);

  const columns: ProColumns<ModelProviderItem>[] = [
    {
      title: t("models.provider.name"),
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
      title: t("models.provider.code"),
      dataIndex: "code",
      search: false,
      width: 150,
      render: (_, record) => (
        <Text code style={{ whiteSpace: "nowrap" }}>
          {record.code}
        </Text>
      ),
    },
    {
      title: t("models.provider.protocol"),
      dataIndex: "protocol",
      valueType: "select",
      width: 140,
      valueEnum: {
        openai: { text: t("models.provider.protocol.openai") },
        anthropic: { text: t("models.provider.protocol.anthropic") },
        gemini: { text: t("models.provider.protocol.gemini") },
      },
      render: (_, record) => (
        <Tag color={PROTOCOL_TAG_COLOR[record.protocol]}>
          {t(`models.provider.protocol.${record.protocol}` as MessageKey)}
        </Tag>
      ),
    },
    {
      title: t("models.provider.baseUrl"),
      dataIndex: "baseUrl",
      search: false,
      ellipsis: true,
      render: (_, record) => (
        <Text code style={{ whiteSpace: "nowrap" }}>
          {record.baseUrl}
        </Text>
      ),
    },
    {
      title: t("models.provider.apiKey"),
      dataIndex: "apiKeyMasked",
      search: false,
      width: 140,
      render: (_, record) =>
        record.hasApiKey ? (
          <Text code style={{ whiteSpace: "nowrap" }}>
            {record.apiKeyMasked}
          </Text>
        ) : (
          <Text type="secondary">-</Text>
        ),
    },
    {
      title: t("models.col.modelCount"),
      dataIndex: "models",
      search: false,
      width: 90,
      render: (_, record) => record.models.length,
    },
    {
      title: t("models.col.status"),
      dataIndex: "enabled",
      valueType: "select",
      width: 100,
      valueEnum: {
        true: { text: t("models.status.enabled"), status: "Success" },
        false: { text: t("models.status.disabled"), status: "Default" },
      },
      render: (_, record) => (
        <Tag color={record.enabled ? "green" : "default"}>
          {record.enabled
            ? t("models.status.enabled")
            : t("models.status.disabled")}
        </Tag>
      ),
    },
    {
      title: t("models.col.updatedAt"),
      dataIndex: "updatedAt",
      valueType: "dateTime",
      search: false,
      width: 180,
    },
    {
      title: t("models.col.actions"),
      valueType: "option" as const,
      key: "option",
      fixed: "right" as const,
      width: canWrite ? 140 : 80,
      render: (_: unknown, record: ModelProviderItem) => {
        if (!canWrite) {
          return [
            <Button
              key="models"
              type="link"
              size="small"
              style={{ paddingInline: 0 }}
              onClick={() => {
                setActiveModelsProvider(record);
                setTestResults({});
              }}
            >
              {t("models.action.models")}
            </Button>,
          ];
        }

        const editBtn = (
          <Button
            key="edit"
            type="link"
            size="small"
            style={{ paddingInline: 0 }}
            onClick={() => {
              setEditingProvider(record);
              editForm.setFieldsValue({
                code: record.code,
                name: record.name,
                protocol: record.protocol,
                baseUrl: record.baseUrl,
                apiKey: "",
                description: record.description,
              });
            }}
          >
            {t("models.action.edit")}
          </Button>
        );

        const moreItems: MenuProps["items"] = [
          {
            key: "models",
            icon: <DeploymentUnitOutlined />,
            label: t("models.action.models"),
            onClick: () => {
              setActiveModelsProvider(record);
              setTestResults({});
            },
          },
          ...(!record.enabled
            ? [
                {
                  key: "enable",
                  icon: <CheckCircleOutlined />,
                  label: t("models.action.enable"),
                  onClick: () => {
                    updateMutation.mutate({
                      id: record.id,
                      payload: { enabled: true },
                    });
                  },
                },
              ]
            : []),
          { type: "divider" as const },
          ...(record.enabled
            ? [
                {
                  key: "disable",
                  icon: <StopOutlined />,
                  label: t("models.action.disable"),
                  danger: true,
                  onClick: () => {
                    modal.confirm({
                      title: t("models.provider.confirmDisable", {
                        name: record.name,
                      }),
                      okButtonProps: { danger: true },
                      onOk: () =>
                        updateMutation.mutateAsync({
                          id: record.id,
                          payload: { enabled: false },
                        }),
                    });
                  },
                },
              ]
            : []),
          {
            key: "delete",
            icon: <DeleteOutlined />,
            label: t("models.action.delete"),
            danger: true,
            onClick: () => {
              modal.confirm({
                title: t("models.provider.confirmDelete", {
                  name: record.name,
                }),
                okButtonProps: { danger: true },
                onOk: () => deleteMutation.mutateAsync(record.id),
              });
            },
          },
        ];

        return [
          editBtn,
          <Dropdown key="more" menu={{ items: moreItems }} trigger={["click"]}>
            <Button type="link" size="small" style={{ paddingInline: 0 }}>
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
      <ProTable<ModelProviderItem>
        rowKey="id"
        actionRef={actionRef}
        formRef={searchFormRef}
        columns={columns}
        scroll={{ x: "max-content" }}
        search={{ labelWidth: "auto" }}
        params={{
          name: urlQuery.name,
          protocol: urlQuery.protocol,
          enabled: urlQuery.enabled,
          page: urlQuery.page,
          pageSize: urlQuery.pageSize,
        }}
        form={{
          initialValues: {
            name: urlQuery.name,
            protocol: urlQuery.protocol,
            enabled: urlQuery.enabled,
          },
        }}
        onSubmit={(values) => {
          updateUrlQuery({
            name: asString(values.name),
            protocol: parseEnumParam(
              asString(values.protocol) ?? null,
              MODEL_PROTOCOLS,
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
              name: urlQuery.name,
              protocol: urlQuery.protocol,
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
            const result = await fetchModelProviders({
              name: asString(params.name),
              protocol: parseEnumParam(
                asString(params.protocol) ?? null,
                MODEL_PROTOCOLS,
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
              resolveApiErrorMessage(error, t, "models.msg.loadFailed"),
            );
            return { data: [], success: false, total: 0 };
          }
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
                  {t("models.provider.create")}
                </Button>,
              ]
            : []
        }
      />

      {/* Create Provider Modal */}
      <Modal
        title={t("models.modal.createProviderTitle")}
        open={createOpen}
        confirmLoading={createMutation.isPending}
        onCancel={() => setCreateOpen(false)}
        onOk={() => createForm.submit()}
        width={560}
        destroyOnHidden
      >
        <div style={{ marginBottom: 16 }}>
          <div style={{ marginBottom: 8 }}>
            <Text type="secondary">{t("models.provider.preset")}</Text>
          </div>
          <Space wrap size={[6, 6]}>
            {MODEL_PROVIDER_PRESETS.map((preset) => (
              <Button
                key={preset.key}
                size="small"
                type={selectedPresetKey === preset.key ? "primary" : "default"}
                onClick={() => applyPreset(preset.key)}
              >
                {preset.name || t("models.provider.presetCustom")}
              </Button>
            ))}
          </Space>
        </div>

        <Form<ProviderFormValues>
          form={createForm}
          layout="vertical"
          autoComplete="off"
          onFinish={(values) => createMutation.mutate(values)}
        >
          <ProviderFormFields
            t={t}
            protocolOptions={protocolOptions}
            apiKeyItem={
              <Form.Item label={t("models.provider.apiKey")} name="apiKey">
                <Input.Password
                  autoComplete="new-password"
                  placeholder={t("models.provider.apiKeyPlaceholder")}
                />
              </Form.Item>
            }
          />
        </Form>
      </Modal>

      {/* Edit Provider Modal */}
      <Modal
        title={
          editingProvider
            ? t("models.modal.editProviderTitle", {
                name: editingProvider.name,
              })
            : ""
        }
        open={Boolean(editingProvider)}
        confirmLoading={updateMutation.isPending}
        onCancel={() => setEditingProvider(null)}
        onOk={() => editForm.submit()}
        width={560}
        destroyOnHidden
      >
        <Form<ProviderFormValues>
          form={editForm}
          layout="vertical"
          autoComplete="off"
          onFinish={(values) => {
            if (!editingProvider) return;
            updateMutation.mutate({
              id: editingProvider.id,
              payload: {
                name: values.name,
                protocol: values.protocol,
                baseUrl: values.baseUrl,
                apiKey: values.apiKey?.trim()
                  ? values.apiKey.trim()
                  : undefined,
                description: values.description ?? "",
              },
            });
          }}
        >
          <ProviderFormFields
            t={t}
            isEdit
            protocolOptions={protocolOptions}
            apiKeyItem={
              <Form.Item label={t("models.provider.apiKey")}>
                <Space.Compact style={{ width: "100%" }}>
                  <Form.Item name="apiKey" noStyle>
                    <Input.Password
                      autoComplete="new-password"
                      placeholder={
                        editingProvider?.hasApiKey
                          ? `${editingProvider.apiKeyMasked} · ${t("models.provider.apiKeyKeepPlaceholder")}`
                          : t("models.provider.apiKeyPlaceholder")
                      }
                    />
                  </Form.Item>
                  {editingProvider?.hasApiKey && (
                    <Button
                      onClick={() =>
                        updateMutation.mutate({
                          id: editingProvider.id,
                          payload: { clearApiKey: true },
                        })
                      }
                    >
                      {t("models.provider.clearApiKey")}
                    </Button>
                  )}
                </Space.Compact>
              </Form.Item>
            }
          />
        </Form>
      </Modal>

      {/* Models Drawer */}
      <Drawer
        title={
          activeModelsProvider
            ? t("models.drawer.modelsTitle", {
                name: activeModelsProvider.name,
              })
            : ""
        }
        open={Boolean(activeModelsProvider)}
        onClose={() => setActiveModelsProvider(null)}
        width={840}
        destroyOnHidden
        extra={
          canWrite &&
          activeModelsProvider && (
            <Space size={8}>
              <Button
                icon={<CloudDownloadOutlined />}
                loading={fetchRemoteMutation.isPending}
                onClick={() =>
                  fetchRemoteMutation.mutate(activeModelsProvider.id)
                }
              >
                {t("models.list.fetch")}
              </Button>
              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => {
                  setEditingModel(null);
                  modelForm.setFieldsValue({
                    id: "",
                    name: "",
                    type: "chat",
                    enabled: true,
                  });
                  setModelModalOpen(true);
                }}
              >
                {t("models.list.add")}
              </Button>
            </Space>
          )
        }
      >
        {activeModelsProvider && (
          <Table<ModelDefinition>
            rowKey="id"
            size="middle"
            pagination={false}
            scroll={{ x: "max-content" }}
            locale={{ emptyText: t("models.list.empty") }}
            dataSource={activeModelsProvider.models}
            columns={[
              {
                title: t("models.col.id"),
                dataIndex: "id",
                render: (value: string) => {
                  const resultKey = `${activeModelsProvider.id}:${value}`;
                  const testRes = testResults[resultKey];
                  return (
                    <Space size={8}>
                      <Text
                        code
                        style={{ marginInline: 0, whiteSpace: "nowrap" }}
                      >
                        {value}
                      </Text>
                      {testRes && (
                        <Tooltip title={testRes.message}>
                          {testRes.ok ? (
                            <Tag
                              color="success"
                              icon={<CheckCircleOutlined />}
                              style={{ marginInlineEnd: 0 }}
                            >
                              {testRes.latencyMs} ms
                            </Tag>
                          ) : (
                            <Tag
                              color="error"
                              icon={<CloseCircleOutlined />}
                              style={{ marginInlineEnd: 0 }}
                            >
                              ERR
                            </Tag>
                          )}
                        </Tooltip>
                      )}
                    </Space>
                  );
                },
              },
              {
                title: t("models.col.name"),
                dataIndex: "name",
              },
              {
                title: t("models.col.type"),
                dataIndex: "type",
                width: 110,
                render: (value: ModelType) => (
                  <ModelTypeTag type={value} t={t} />
                ),
              },
              {
                title: t("models.col.enabled"),
                dataIndex: "enabled",
                width: 80,
                render: (checked: boolean, record) => (
                  <Switch
                    size="small"
                    checked={checked}
                    disabled={!canWrite}
                    onChange={(nextChecked) => {
                      const nextModels = activeModelsProvider.models.map((m) =>
                        m.id === record.id ? { ...m, enabled: nextChecked } : m,
                      );
                      handleSaveModels(activeModelsProvider, nextModels);
                    }}
                  />
                ),
              },
              {
                title: t("models.col.actions"),
                key: "actions",
                fixed: "right" as const,
                width: canWrite ? 140 : 80,
                render: (_: unknown, record: ModelDefinition) => {
                  if (!canWrite) {
                    return (
                      <Button
                        type="link"
                        size="small"
                        style={{ paddingInline: 0 }}
                        onClick={() => setDetailModel(record)}
                      >
                        {t("models.action.detail")}
                      </Button>
                    );
                  }

                  const resultKey = `${activeModelsProvider.id}:${record.id}`;
                  const moreItems: MenuProps["items"] = [
                    {
                      key: "detail",
                      icon: <EyeOutlined />,
                      label: t("models.action.detail"),
                      onClick: () => setDetailModel(record),
                    },
                    {
                      key: "edit",
                      icon: <EditOutlined />,
                      label: t("models.action.edit"),
                      onClick: () => {
                        setEditingModel(record);
                        modelForm.setFieldsValue(record);
                        setModelModalOpen(true);
                      },
                    },
                    { type: "divider" },
                    {
                      key: "delete",
                      icon: <DeleteOutlined />,
                      label: t("models.action.delete"),
                      danger: true,
                      onClick: () => {
                        const nextModels = activeModelsProvider.models.filter(
                          (m) => m.id !== record.id,
                        );
                        modal.confirm({
                          title: t("models.confirm.deleteModel", {
                            name: record.name,
                          }),
                          okButtonProps: { danger: true },
                          onOk: () =>
                            updateMutation.mutateAsync({
                              id: activeModelsProvider.id,
                              payload: { models: nextModels },
                            }),
                        });
                      },
                    },
                  ];

                  return (
                    <Space size={12}>
                      <Button
                        type="link"
                        size="small"
                        style={{ paddingInline: 0 }}
                        loading={testingModelKey === resultKey}
                        onClick={() =>
                          void handleTestModel(
                            activeModelsProvider.id,
                            record.id,
                          )
                        }
                      >
                        {t("models.action.test")}
                      </Button>
                      <Dropdown menu={{ items: moreItems }} trigger={["click"]}>
                        <Button
                          type="link"
                          size="small"
                          style={{ paddingInline: 0 }}
                        >
                          <Space size={4}>
                            <span>{t("common.more")}</span>
                            <DownOutlined />
                          </Space>
                        </Button>
                      </Dropdown>
                    </Space>
                  );
                },
              },
            ]}
          />
        )}
      </Drawer>

      {/* Add / Edit Model Modal */}
      <Modal
        title={
          editingModel
            ? t("models.modal.editModelTitle")
            : t("models.modal.addModelTitle")
        }
        open={modelModalOpen}
        confirmLoading={updateMutation.isPending}
        onCancel={() => {
          setModelModalOpen(false);
          setEditingModel(null);
        }}
        onOk={() => modelForm.submit()}
        destroyOnHidden
      >
        <Form<ModelFormValues>
          form={modelForm}
          layout="vertical"
          autoComplete="off"
          onFinish={handleModelFormSubmit}
        >
          <Form.Item
            label={t("models.col.id")}
            name="id"
            rules={[
              { required: true, message: t("models.form.modelIdRequired") },
            ]}
          >
            <Input
              autoComplete="off"
              disabled={Boolean(editingModel)}
              placeholder="gpt-4o / deepseek-chat / gemini-2.5-pro"
              maxLength={128}
            />
          </Form.Item>
          <Form.Item label={t("models.col.name")} name="name">
            <Input autoComplete="off" maxLength={128} />
          </Form.Item>
          <Form.Item label={t("models.col.type")} name="type">
            <Select
              options={MODEL_TYPES.map((type) => ({
                value: type,
                label: t(`models.type.${type}` as MessageKey),
              }))}
            />
          </Form.Item>
          <Form.Item
            label={t("models.col.enabled")}
            name="enabled"
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
        </Form>
      </Modal>

      {/* Fetch Remote Models Modal */}
      <Modal
        title={t("models.modal.fetchTitle")}
        open={fetchModalOpen}
        width={620}
        onCancel={() => setFetchModalOpen(false)}
        onOk={handleImportRemoteModels}
        okText={t("models.modal.fetchImport")}
        okButtonProps={{ disabled: selectedRemoteIds.length === 0 }}
        confirmLoading={updateMutation.isPending}
        destroyOnHidden
      >
        <Input
          allowClear
          prefix={
            <SearchOutlined style={{ color: token.colorTextQuaternary }} />
          }
          placeholder={t("models.modal.fetchSearch")}
          value={remoteFilter}
          onChange={(e) => setRemoteFilter(e.target.value)}
          style={{ marginBottom: 12 }}
        />

        <div
          style={{
            maxHeight: 380,
            overflowY: "auto",
            border: `1px solid ${token.colorBorderSecondary}`,
            borderRadius: token.borderRadius,
            padding: 8,
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          {visibleRemoteModels.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
          ) : (
            visibleRemoteModels.map((item) => {
              const alreadyAdded = existingModelIdSet.has(item.id);
              const checked = selectedRemoteIds.includes(item.id);
              const checkboxId = `remote-model-${item.id}`;
              return (
                <label
                  key={item.id}
                  htmlFor={checkboxId}
                  style={{
                    flexShrink: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "6px 10px",
                    borderRadius: token.borderRadiusSM,
                    border: `1px solid ${token.colorBorderSecondary}`,
                    cursor: "pointer",
                  }}
                >
                  <Space size={8}>
                    <Checkbox
                      id={checkboxId}
                      checked={checked}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedRemoteIds((prev) => [...prev, item.id]);
                        } else {
                          setSelectedRemoteIds((prev) =>
                            prev.filter((id) => id !== item.id),
                          );
                        }
                      }}
                    />
                    <Text code>{item.id}</Text>
                    {item.name !== item.id && (
                      <Text type="secondary">{item.name}</Text>
                    )}
                  </Space>
                  <Space size={4}>
                    {alreadyAdded && (
                      <Tag style={{ marginInlineEnd: 0 }}>
                        {t("models.fetch.alreadyAdded")}
                      </Tag>
                    )}
                    <ModelTypeTag type={item.type} t={t} noMargin />
                  </Space>
                </label>
              );
            })
          )}
        </div>
      </Modal>

      {/* Model Detail Modal */}
      <ModelDetailModal
        model={detailModel}
        onClose={() => setDetailModel(null)}
        t={t}
        token={token}
        onCopied={() => message.success(t("models.detail.copied"))}
      />
    </PageContainer>
  );
}
