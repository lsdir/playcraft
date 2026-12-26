import {
  ApiOutlined,
  CloudUploadOutlined,
  DeleteOutlined,
  DownOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  SaveOutlined,
  SettingOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import { PageContainer } from "@ant-design/pro-components";
import {
  App as AntdApp,
  Button,
  Card,
  Checkbox,
  Col,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import {
  type ConnectorDetail,
  type ConnectorOutputDef,
  type ConnectorOutputType,
  getMockConnector,
  publishMockConnector,
  updateMockConnectorDraft,
} from "../api/connectors.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { AiSparkleIcon } from "../components/AiSparkleIcon.tsx";
import { ConnectorAiSidebar } from "../components/ConnectorAiSidebar.tsx";
import {
  ConnectorTestDrawer,
  type TestTarget,
} from "../components/ConnectorDrawers.tsx";
import {
  PlaybookIconAvatar,
  PlaybookIconPicker,
} from "../components/PlaybookIconPicker.tsx";
import {
  SchemaIcon,
  SchemaSection,
  SchemaViewIcon,
  ensureSchemaTableStyle,
} from "../components/SchemaPanelCard.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import { useThemeMode } from "../preferences/ThemeContext.tsx";
import {
  type ConnectorParamDef,
  type ConnectorParamType,
  type HttpBodyType,
  type HttpConnectorConfig,
  type HttpKeyValue,
  type HttpMethod,
  syncParamsWithConfig,
} from "../utils/curl.ts";
import {
  CODE_FONT_FAMILY,
  getPlaycraftMonacoTheme,
} from "../utils/monacoTheme.ts";
import { withTenantQuery } from "../utils/urlQuery.ts";
import { PANEL_TRANSITION } from "./playbook-editor/editorHelpers.tsx";

const { Text } = Typography;
const AI_OPEN_STORAGE_KEY = "pc.connectors.aiSidebarOpen";
const AI_SIDEBAR_WIDTH = 360;

function validateJsonBody(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Replace unquoted {{placeholder}} with null so templated values validate cleanly
  const normalized = trimmed.replace(
    /"(?:\\.|[^"\\])*"|\{\{\s*[a-zA-Z_][a-zA-Z0-9_]*\s*\}\}/g,
    (match) => (match.startsWith('"') ? match : "null"),
  );
  try {
    JSON.parse(normalized);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : "Invalid JSON";
  }
}

function validateStrictJsonObject(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return "Schema must be a JSON object";
    }
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : "Invalid JSON";
  }
}

function paramsToInputSchemaText(params: ConnectorParamDef[]): string {
  const properties: Record<string, Record<string, unknown>> = {};
  const required: string[] = [];
  for (const p of params) {
    if (!p.name) continue;
    const prop: Record<string, unknown> = { type: p.type || "string" };
    if (p.description) prop.description = p.description;
    if (p.defaultValue !== "") prop.default = p.defaultValue;
    properties[p.name] = prop;
    if (p.required) required.push(p.name);
  }
  const schema: Record<string, unknown> = {
    type: "object",
    properties,
  };
  if (required.length > 0) schema.required = required;
  return JSON.stringify(schema, null, 2);
}

function inputSchemaTextToParams(
  raw: string,
  prevParams: ConnectorParamDef[],
): ConnectorParamDef[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const obj = parsed as {
      properties?: Record<string, Record<string, unknown>>;
      required?: unknown[];
    };
    const props = obj.properties ?? {};
    const reqSet = new Set(
      Array.isArray(obj.required) ? obj.required.map(String) : [],
    );
    const prevMap = new Map(prevParams.map((p) => [p.name, p]));
    const allowedTypes = new Set<ConnectorParamType>([
      "string",
      "number",
      "boolean",
      "object",
      "array",
    ]);
    return Object.entries(props).map(([name, def]) => {
      const prev = prevMap.get(name);
      const rawType = typeof def?.type === "string" ? def.type : "string";
      const mappedType: ConnectorParamType = allowedTypes.has(
        rawType as ConnectorParamType,
      )
        ? (rawType as ConnectorParamType)
        : rawType === "integer"
          ? "number"
          : "string";
      return {
        name,
        type: mappedType,
        required: reqSet.has(name),
        defaultValue:
          def?.default !== undefined
            ? String(def.default)
            : (prev?.defaultValue ?? ""),
        description:
          typeof def?.description === "string"
            ? def.description
            : (prev?.description ?? ""),
      };
    });
  } catch {
    return null;
  }
}

export function ConnectorEditorPage() {
  const { t } = useI18n();
  const { mode } = useThemeMode();
  const { user } = useAuth();
  const { message, modal } = AntdApp.useApp();
  const { token } = theme.useToken();
  const monacoTheme = getPlaycraftMonacoTheme(mode);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const id = searchParams.get("id") ?? "";
  const activeTenantCode = user?.currentTenant?.code ?? "";

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [detail, setDetail] = useState<ConnectorDetail | null>(null);
  const [metaOpen, setMetaOpen] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);
  const [metaForm] = Form.useForm<{
    name: string;
    description?: string;
    iconUrl?: string | null;
  }>();
  const [config, setConfig] = useState<HttpConnectorConfig | null>(null);
  const [params, setParams] = useState<ConnectorParamDef[]>([]);
  const [output, setOutput] = useState<ConnectorOutputDef>({
    type: "json",
    description: "",
    schemaText: '{\n  "type": "object",\n  "additionalProperties": true\n}',
    example: "",
  });
  const [publishOpen, setPublishOpen] = useState(false);
  const [changelog, setChangelog] = useState("");
  const [headerRowKeys, setHeaderRowKeys] = useState<string[]>([]);
  const [queryRowKeys, setQueryRowKeys] = useState<string[]>([]);
  const [testTarget, setTestTarget] = useState<TestTarget | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [schemaViewMode, setSchemaViewMode] = useState<"visual" | "json">(
    "visual",
  );
  const [hoveredSchemaView, setHoveredSchemaView] = useState<
    "visual" | "json" | null
  >(null);
  const [inputSchemaText, setInputSchemaText] = useState(() =>
    paramsToInputSchemaText([]),
  );
  const inputSchemaTextMemo = useMemo(() => inputSchemaText, [inputSchemaText]);

  useEffect(() => {
    ensureSchemaTableStyle();
  }, []);
  const [aiOpen, setAiOpen] = useState(() => {
    if (searchParams.get("ai") === "1") return true;
    try {
      const saved = window.localStorage.getItem(AI_OPEN_STORAGE_KEY);
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });

  const updateAiOpen = (next: boolean) => {
    setAiOpen(next);
    try {
      window.localStorage.setItem(AI_OPEN_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage errors
    }
  };

  const loadConnector = useCallback(async () => {
    if (!id) {
      navigate(withTenantQuery("/ai/connectors", activeTenantCode), {
        replace: true,
      });
      return;
    }
    setLoading(true);
    try {
      const data = await getMockConnector(id);
      const activeVersion = data.versions.find((v) => v.isActive) ?? null;
      const base = data.draft ?? activeVersion;
      const initialConfig: HttpConnectorConfig = base
        ? structuredClone(base.config)
        : {
            method: "POST",
            url: "https://api.example.com/v1/items",
            headers: [],
            query: [],
            bodyType: "json",
            body: "{}",
            timeoutMs: 15_000,
          };
      const initialParams = syncParamsWithConfig(
        initialConfig,
        base ? structuredClone(base.params) : [],
      );

      setDetail(data);
      setConfig(initialConfig);
      setHeaderRowKeys(
        initialConfig.headers.map((_, i) => `h-${Date.now()}-${i}`),
      );
      setQueryRowKeys(
        initialConfig.query.map((_, i) => `q-${Date.now()}-${i}`),
      );
      setParams(initialParams);
      setInputSchemaText(paramsToInputSchemaText(initialParams));
      setOutput(
        base?.output
          ? structuredClone(base.output)
          : {
              type: "json",
              description: "",
              schemaText:
                '{\n  "type": "object",\n  "additionalProperties": true\n}',
              example: "",
            },
      );
    } catch {
      message.error(t("connectors.error.notFound"));
      navigate(withTenantQuery("/ai/connectors", activeTenantCode), {
        replace: true,
      });
    } finally {
      setLoading(false);
    }
  }, [id, activeTenantCode, navigate, message, t]);

  useEffect(() => {
    void loadConnector();
  }, [loadConnector]);

  if (loading || !detail || !config) {
    return (
      <PageContainer title={false} breadcrumb={{ items: [] }}>
        <div
          style={{
            minHeight: 320,
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <Spin size="large" />
        </div>
      </PageContainer>
    );
  }

  const updateConfig = (next: HttpConnectorConfig) => {
    setConfig(next);
    const nextParams = syncParamsWithConfig(next, params);
    setParams(nextParams);
    setInputSchemaText(paramsToInputSchemaText(nextParams));
  };

  const jsonBodyError =
    config.bodyType === "json" ? validateJsonBody(config.body) : null;
  const outputSchemaError =
    output.type === "json" ? validateStrictJsonObject(output.schemaText) : null;

  const ensureValidBody = (): boolean => {
    if (jsonBodyError || outputSchemaError) {
      message.error(t("connectors.validation.jsonBody"));
      return false;
    }
    return true;
  };

  const handleOpenMeta = () => {
    metaForm.setFieldsValue({
      name: detail.name,
      description: detail.description,
      iconUrl: detail.iconUrl ?? null,
    });
    setMetaOpen(true);
  };

  const handleSaveMeta = async () => {
    const values = await metaForm.validateFields();
    setSavingMeta(true);
    try {
      const updated = await updateMockConnectorDraft(detail.id, {
        name: values.name,
        description: values.description ?? "",
        iconUrl: values.iconUrl ?? null,
      });
      setDetail(updated);
      setMetaOpen(false);
      message.success(t("connectors.toast.metaSaved"));
    } finally {
      setSavingMeta(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!ensureValidBody()) return;
    setSaving(true);
    try {
      const syncedParams = syncParamsWithConfig(config, params);
      const updated = await updateMockConnectorDraft(detail.id, {
        draft: { config, params: syncedParams, output },
      });
      setDetail(updated);
      setParams(syncedParams);
      message.success(t("connectors.toast.draftSaved"));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    modal.confirm({
      title: t("connectors.confirm.resetTitle"),
      content: t("connectors.confirm.resetDesc"),
      okButtonProps: { danger: true },
      onOk: async () => {
        await updateMockConnectorDraft(detail.id, { draft: null });
        message.success(t("connectors.toast.reset"));
        await loadConnector();
      },
    });
  };

  const handlePublish = async () => {
    if (!ensureValidBody()) return;
    setPublishing(true);
    try {
      const syncedParams = syncParamsWithConfig(config, params);
      await updateMockConnectorDraft(detail.id, {
        draft: { config, params: syncedParams, output },
      });
      const published = await publishMockConnector(detail.id, changelog);
      setPublishOpen(false);
      setChangelog("");
      message.success(
        t("connectors.toast.published", {
          version: published.activeVersion ?? 1,
        }),
      );
      navigate(
        withTenantQuery(
          `/ai/connectors/detail?id=${encodeURIComponent(published.id)}`,
          activeTenantCode,
        ),
      );
    } finally {
      setPublishing(false);
    }
  };

  const activeVersion = detail.versions.find((v) => v.isActive) ?? null;
  const currentSnapshot = JSON.stringify({
    config,
    params: syncParamsWithConfig(config, params),
    output,
  });
  const publishedSnapshot = activeVersion
    ? JSON.stringify({
        config: activeVersion.config,
        params: activeVersion.params,
        output: activeVersion.output,
      })
    : null;
  const hasChangesToPublish =
    activeVersion === null || currentSnapshot !== publishedSnapshot;
  const canPublish =
    hasChangesToPublish && !jsonBodyError && !outputSchemaError;

  const nextVersion =
    detail.versions.reduce((max, v) => Math.max(max, v.version), 0) + 1;

  const renderKeyValueList = (
    field: "headers" | "query",
    title: string,
    rows: HttpKeyValue[],
    rowKeys: string[],
    setRowKeys: React.Dispatch<React.SetStateAction<string[]>>,
  ) => (
    <Space direction="vertical" size={8} style={{ width: "100%" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <Text strong>{title}</Text>
        <Button
          type="link"
          size="small"
          icon={<PlusOutlined />}
          onClick={() => {
            setRowKeys([...rowKeys, `${field}-${Date.now()}-${Math.random()}`]);
            updateConfig({
              ...config,
              [field]: [...rows, { key: "", value: "", enabled: true }],
            });
          }}
        >
          {t("connectors.action.addRow")}
        </Button>
      </div>
      {rows.map((row, index) => (
        <Row
          key={rowKeys[index] ?? `${field}-fallback-${row.key}-${row.value}`}
          gutter={8}
          align="middle"
        >
          <Col flex="none">
            <Checkbox
              checked={row.enabled}
              onChange={(e) => {
                const next = [...rows];
                next[index] = { ...row, enabled: e.target.checked };
                updateConfig({ ...config, [field]: next });
              }}
            />
          </Col>
          <Col span={8}>
            <Input
              value={row.key}
              placeholder="Key"
              onChange={(e) => {
                const next = [...rows];
                next[index] = { ...row, key: e.target.value };
                updateConfig({ ...config, [field]: next });
              }}
            />
          </Col>
          <Col flex="auto">
            <Input
              value={row.value}
              placeholder="Value"
              onChange={(e) => {
                const next = [...rows];
                next[index] = { ...row, value: e.target.value };
                updateConfig({ ...config, [field]: next });
              }}
            />
          </Col>
          <Col flex="none">
            <Button
              type="text"
              danger
              icon={<DeleteOutlined />}
              onClick={() => {
                const next = rows.filter((_, i) => i !== index);
                setRowKeys(rowKeys.filter((_, i) => i !== index));
                updateConfig({ ...config, [field]: next });
              }}
            />
          </Col>
        </Row>
      ))}
    </Space>
  );

  const outputTypeToggle = (
    <fieldset
      aria-label={t("connectors.schema.type")}
      style={{
        margin: 0,
        border: "none",
        display: "inline-flex",
        alignItems: "center",
        gap: 2,
        padding: 2,
        borderRadius: token.borderRadius,
        background: token.colorFillTertiary,
      }}
    >
      {(
        [
          { value: "json", label: "JSON" },
          { value: "text", label: "Text" },
          { value: "binary", label: "Binary" },
        ] as const
      ).map((opt) => {
        const isActive = output.type === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={isActive}
            onClick={(e) => {
              e.stopPropagation();
              setOutput((prev) => ({ ...prev, type: opt.value }));
            }}
            style={{
              height: 22,
              padding: "0 8px",
              border: "none",
              borderRadius: token.borderRadiusSM,
              cursor: "pointer",
              fontSize: 12,
              lineHeight: "22px",
              fontWeight: isActive ? 500 : 400,
              background: isActive ? token.colorBgContainer : "transparent",
              color: isActive ? token.colorPrimary : token.colorTextSecondary,
              boxShadow: isActive ? token.boxShadowTertiary : "none",
              transition:
                "background-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease",
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </fieldset>
  );

  return (
    <PageContainer
      title={
        <Space size={10} align="center">
          <PlaybookIconAvatar
            iconUrl={detail.iconUrl}
            name={detail.name}
            size={32}
            fallbackIcon={<ApiOutlined />}
          />
          <span>{detail.name}</span>
          {detail.activeVersion === null && (
            <Tag color="warning">{t("connectors.status.draft")}</Tag>
          )}
        </Space>
      }
      breadcrumb={{ items: [] }}
      extra={[
        <Button
          key="test"
          type="text"
          icon={<PlayCircleOutlined />}
          onClick={() =>
            setTestTarget({
              label: t("connectors.status.draft"),
              isDraft: true,
              config,
              params,
            })
          }
        >
          {t("connectors.action.test")}
        </Button>,
        ...(activeVersion !== null &&
        (detail.hasUnpublishedChanges || hasChangesToPublish)
          ? [
              <Button
                key="reset"
                type="text"
                icon={<UndoOutlined />}
                onClick={handleReset}
              >
                {t("connectors.action.reset")}
              </Button>,
            ]
          : []),
        <Button
          key="save"
          type="text"
          icon={<SaveOutlined />}
          loading={saving}
          onClick={handleSaveDraft}
        >
          {t("connectors.action.saveDraft")}
        </Button>,
        <Button
          key="settings"
          type="text"
          icon={<SettingOutlined />}
          onClick={handleOpenMeta}
        >
          {t("connectors.action.settings")}
        </Button>,
        <Button
          key="publish"
          type="primary"
          icon={<CloudUploadOutlined />}
          disabled={!canPublish}
          onClick={() => setPublishOpen(true)}
        >
          {t("connectors.action.publish")}
        </Button>,
      ]}
    >
      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        <Card
          title={t("connectors.section.basic")}
          style={{ borderRadius: token.borderRadiusLG }}
          styles={{
            header: { minHeight: 48, padding: "0 20px", flexShrink: 0 },
          }}
        >
          <Descriptions size="small" column={{ xs: 1, md: 3 }}>
            <Descriptions.Item label={t("connectors.col.name")}>
              {detail.name}
            </Descriptions.Item>
            <Descriptions.Item label={t("connectors.col.code")}>
              <Text type="secondary">{detail.code}</Text>
            </Descriptions.Item>
            <Descriptions.Item label={t("connectors.field.description")}>
              {detail.description || "-"}
            </Descriptions.Item>
          </Descriptions>
        </Card>

        <div
          style={{
            display: "flex",
            gap: 0,
            alignItems: "flex-start",
            minWidth: 0,
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <Space direction="vertical" size={16} style={{ width: "100%" }}>
              <Card
                title={t("connectors.section.request")}
                extra={
                  !aiOpen ? (
                    <Tooltip title={t("connectors.ai.title")}>
                      <Button
                        size="small"
                        type="text"
                        icon={<AiSparkleIcon size={16} tone="gradient" />}
                        aria-label={t("connectors.ai.title")}
                        onClick={() => updateAiOpen(true)}
                      />
                    </Tooltip>
                  ) : undefined
                }
                style={{ borderRadius: token.borderRadiusLG }}
                styles={{
                  header: { minHeight: 48, padding: "0 20px", flexShrink: 0 },
                }}
              >
                <Space direction="vertical" size={20} style={{ width: "100%" }}>
                  <Row gutter={8} wrap>
                    <Col flex="110px">
                      <Select<HttpMethod>
                        value={config.method}
                        style={{ width: "100%" }}
                        onChange={(val) =>
                          updateConfig({ ...config, method: val })
                        }
                        options={["GET", "POST", "PUT", "PATCH", "DELETE"].map(
                          (m) => ({ value: m, label: m }),
                        )}
                      />
                    </Col>
                    <Col flex="auto" style={{ minWidth: 220 }}>
                      <Input
                        value={config.url}
                        placeholder="https://api.example.com/v1/..."
                        onChange={(e) =>
                          updateConfig({ ...config, url: e.target.value })
                        }
                      />
                    </Col>
                  </Row>

                  {renderKeyValueList(
                    "headers",
                    "Headers",
                    config.headers,
                    headerRowKeys,
                    setHeaderRowKeys,
                  )}
                  {renderKeyValueList(
                    "query",
                    "Query",
                    config.query,
                    queryRowKeys,
                    setQueryRowKeys,
                  )}

                  <Space
                    direction="vertical"
                    size={8}
                    style={{ width: "100%" }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <Text strong>Body</Text>
                      <Select<HttpBodyType>
                        value={config.bodyType}
                        size="small"
                        style={{ width: 100 }}
                        onChange={(val) =>
                          updateConfig({ ...config, bodyType: val })
                        }
                        options={[
                          { value: "none", label: "none" },
                          { value: "json", label: "json" },
                          { value: "raw", label: "raw" },
                        ]}
                      />
                    </div>
                    {config.bodyType !== "none" && (
                      <>
                        <Input.TextArea
                          rows={6}
                          value={config.body}
                          status={jsonBodyError ? "error" : undefined}
                          style={{
                            fontFamily: CODE_FONT_FAMILY,
                            fontSize: 12.5,
                          }}
                          onChange={(e) =>
                            updateConfig({ ...config, body: e.target.value })
                          }
                        />
                        {jsonBodyError && (
                          <Text type="danger" style={{ fontSize: 12 }}>
                            {t("connectors.validation.jsonBody")}：
                            {jsonBodyError}
                          </Text>
                        )}
                      </>
                    )}
                  </Space>

                  <div
                    style={{
                      paddingTop: 12,
                      borderTop: `1px solid ${token.colorBorderSecondary}`,
                    }}
                  >
                    <Button
                      type="text"
                      size="small"
                      onClick={() => setMoreOpen((prev) => !prev)}
                      style={{
                        paddingInline: 0,
                        color: token.colorTextSecondary,
                        fontSize: 13,
                      }}
                    >
                      <Space size={6}>
                        <span>{t("connectors.section.moreConfig")}</span>
                        <DownOutlined
                          style={{
                            fontSize: 10,
                            transform: moreOpen ? "rotate(180deg)" : "none",
                            transition: "transform 0.16s ease",
                          }}
                        />
                      </Space>
                    </Button>

                    {moreOpen && (
                      <Row gutter={16} align="middle" style={{ marginTop: 12 }}>
                        <Col>
                          <Text style={{ fontSize: 13 }}>
                            {t("connectors.field.timeout")}
                          </Text>
                        </Col>
                        <Col flex="180px">
                          <InputNumber
                            value={config.timeoutMs}
                            min={500}
                            max={120_000}
                            step={1000}
                            addonAfter="ms"
                            style={{ width: "100%" }}
                            onChange={(val) =>
                              updateConfig({
                                ...config,
                                timeoutMs: Number(val) || 15_000,
                              })
                            }
                          />
                        </Col>
                      </Row>
                    )}
                  </div>
                </Space>
              </Card>

              <Card
                title={
                  <Space size={6}>
                    <SchemaIcon size={14} color={token.colorTextSecondary} />
                    <span>{t("connectors.section.paramDefs")}</span>
                  </Space>
                }
                extra={
                  <div
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 2,
                      padding: 2,
                      borderRadius: token.borderRadius,
                      background: token.colorFillAlter,
                      border: `1px solid ${token.colorBorderSecondary}`,
                    }}
                  >
                    {(["visual", "json"] as const).map((m) => {
                      const isActive = schemaViewMode === m;
                      const isHovered = hoveredSchemaView === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          aria-label={
                            m === "visual" ? "Visual editor" : "JSON Schema"
                          }
                          aria-pressed={isActive}
                          onMouseEnter={() => setHoveredSchemaView(m)}
                          onMouseLeave={() => setHoveredSchemaView(null)}
                          onClick={() => setSchemaViewMode(m)}
                          style={{
                            width: 26,
                            height: 24,
                            padding: 0,
                            border: "none",
                            borderRadius: token.borderRadiusSM,
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            background: isActive
                              ? token.colorBgContainer
                              : isHovered
                                ? token.colorFillSecondary
                                : "transparent",
                            color: isActive
                              ? token.colorPrimary
                              : isHovered
                                ? token.colorText
                                : token.colorTextTertiary,
                            boxShadow: isActive
                              ? token.boxShadowTertiary
                              : "none",
                            transform:
                              isHovered && !isActive
                                ? "scale(1.06)"
                                : "scale(1)",
                            transition:
                              "background-color 0.15s ease, color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease",
                          }}
                        >
                          <SchemaViewIcon mode={m} />
                        </button>
                      );
                    })}
                  </div>
                }
                style={{ borderRadius: token.borderRadiusLG }}
                styles={{
                  header: { minHeight: 48, padding: "0 20px", flexShrink: 0 },
                  body: { padding: 20 },
                }}
              >
                <Space direction="vertical" size={16} style={{ width: "100%" }}>
                  <SchemaSection
                    title={t("connectors.schema.input")}
                    schemaText={inputSchemaTextMemo}
                    viewMode={schemaViewMode}
                    canWrite
                    monacoTheme={monacoTheme}
                    onChangeSchemaText={(nextText) => {
                      setInputSchemaText(nextText);
                      const parsed = inputSchemaTextToParams(nextText, params);
                      if (parsed) setParams(parsed);
                    }}
                    onSwitchToJson={() => setSchemaViewMode("json")}
                  />

                  {output.type === "binary" ? (
                    <div
                      style={{
                        borderRadius: token.borderRadiusLG,
                        background: token.colorFillAlter,
                        border: `1px solid ${token.colorBorderSecondary}`,
                        padding: "10px 16px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                      }}
                    >
                      <Text strong style={{ fontSize: 14 }}>
                        {t("connectors.schema.output")}
                      </Text>
                      {outputTypeToggle}
                    </div>
                  ) : (
                    <SchemaSection
                      title={t("connectors.schema.output")}
                      schemaText={output.schemaText}
                      viewMode={schemaViewMode}
                      canWrite
                      monacoTheme={monacoTheme}
                      onChangeSchemaText={(nextText) =>
                        setOutput((prev) => ({ ...prev, schemaText: nextText }))
                      }
                      onSwitchToJson={() => setSchemaViewMode("json")}
                      headerExtra={outputTypeToggle}
                    >
                      {output.type === "text" ? (
                        <div style={{ padding: 16 }}>
                          <Input.TextArea
                            rows={4}
                            value={output.example}
                            placeholder={t(
                              "connectors.schema.outputExamplePlaceholder",
                            )}
                            style={{
                              fontFamily: CODE_FONT_FAMILY,
                              fontSize: 12.5,
                            }}
                            onChange={(e) =>
                              setOutput((prev) => ({
                                ...prev,
                                example: e.target.value,
                              }))
                            }
                          />
                        </div>
                      ) : undefined}
                    </SchemaSection>
                  )}
                  {output.type === "json" && outputSchemaError && (
                    <Text type="danger" style={{ fontSize: 12 }}>
                      {t("connectors.validation.jsonBody")}：{outputSchemaError}
                    </Text>
                  )}
                </Space>
              </Card>
            </Space>
          </div>

          <div
            aria-hidden={!aiOpen}
            style={{
              width: aiOpen ? AI_SIDEBAR_WIDTH : 0,
              marginLeft: aiOpen ? 16 : 0,
              flexShrink: 0,
              position: "sticky",
              top: 72,
              height: "calc(100vh - 96px)",
              maxHeight: 760,
              minHeight: 420,
              overflow: "hidden",
              opacity: aiOpen ? 1 : 0,
              transform: aiOpen ? "translateX(0)" : "translateX(12px)",
              pointerEvents: aiOpen ? "auto" : "none",
              transition: PANEL_TRANSITION,
            }}
          >
            <ConnectorAiSidebar
              width={AI_SIDEBAR_WIDTH}
              currentConfig={config}
              currentParams={params}
              onApplyProposal={(nextConfig, nextParams) => {
                setConfig(nextConfig);
                setHeaderRowKeys(
                  nextConfig.headers.map((_, i) => `h-${Date.now()}-${i}`),
                );
                setQueryRowKeys(
                  nextConfig.query.map((_, i) => `q-${Date.now()}-${i}`),
                );
                setParams(nextParams);
                setInputSchemaText(paramsToInputSchemaText(nextParams));
                message.success(t("connectors.toast.aiApplied"));
              }}
              onClose={() => updateAiOpen(false)}
            />
          </div>
        </div>
      </Space>

      <Modal
        title={`${t("connectors.action.publish")} · v${nextVersion}`}
        open={publishOpen}
        onCancel={() => setPublishOpen(false)}
        onOk={handlePublish}
        confirmLoading={publishing}
        okText={t("connectors.action.publish")}
      >
        <Input.TextArea
          rows={3}
          value={changelog}
          onChange={(e) => setChangelog(e.target.value)}
          placeholder={t("connectors.placeholder.changelog")}
          style={{ marginTop: 12 }}
        />
      </Modal>

      <Drawer
        title={t("connectors.meta.editTitle")}
        open={metaOpen}
        width={420}
        onClose={() => setMetaOpen(false)}
        destroyOnClose
        footer={
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <Button onClick={() => setMetaOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              type="primary"
              loading={savingMeta}
              onClick={() => void handleSaveMeta()}
            >
              {t("common.save")}
            </Button>
          </div>
        }
      >
        <Form form={metaForm} layout="vertical">
          <Form.Item
            label={`${t("playbooks.form.icon")} & ${t("connectors.col.name")}`}
            required
            style={{ marginBottom: 16 }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <Form.Item name="iconUrl" noStyle>
                <PlaybookIconPicker size={40} fallbackIcon={<ApiOutlined />} />
              </Form.Item>
              <Form.Item
                name="name"
                noStyle
                rules={[
                  { required: true, message: t("playbooks.form.nameRequired") },
                ]}
              >
                <Input
                  size="large"
                  placeholder={t("connectors.placeholder.name")}
                  style={{ flex: 1 }}
                />
              </Form.Item>
            </div>
          </Form.Item>
          <Form.Item label={t("connectors.col.code")}>
            <Input value={detail.code} disabled />
          </Form.Item>
          <Form.Item
            name="description"
            label={t("connectors.field.description")}
          >
            <Input.TextArea
              rows={3}
              maxLength={500}
              placeholder={t("connectors.placeholder.description")}
            />
          </Form.Item>
        </Form>
      </Drawer>

      <ConnectorTestDrawer
        open={Boolean(testTarget)}
        connectorId={detail.id}
        connectorName={detail.name}
        target={testTarget}
        onClose={() => setTestTarget(null)}
      />
    </PageContainer>
  );
}
