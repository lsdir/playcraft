import {
  ApiOutlined,
  CopyOutlined,
  DownOutlined,
  EditOutlined,
  HistoryOutlined,
  MoreOutlined,
  PlayCircleOutlined,
  SafetyOutlined,
} from "@ant-design/icons";
import { PageContainer } from "@ant-design/pro-components";
import {
  App as AntdApp,
  Button,
  Card,
  Dropdown,
  type MenuProps,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import {
  type ConnectorDetail,
  getMockConnector,
  updateMockConnectorGrants,
} from "../api/connectors.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import {
  ConnectorGrantsDrawer,
  ConnectorHistoryDrawer,
  ConnectorTestDrawer,
  type TestTarget,
} from "../components/ConnectorDrawers.tsx";
import { PlaybookIconAvatar } from "../components/PlaybookIconPicker.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import { type HttpKeyValue, formatCurl } from "../utils/curl.ts";
import { CODE_FONT_FAMILY } from "../utils/monacoTheme.ts";
import { withTenantQuery } from "../utils/urlQuery.ts";
import {
  ReadonlySchemaSection,
  SchemaIcon,
} from "./playbook-detail/ReadonlySchemaSection.tsx";

const { Text, Title } = Typography;

const METHOD_TAG_COLOR: Record<string, string> = {
  GET: "processing",
  POST: "success",
  PUT: "warning",
  PATCH: "purple",
  DELETE: "error",
};

function renderWithPlaceholders(
  text: string,
  primaryColor: string,
  primaryBg: string,
): ReactNode {
  const parts = text.split(/(\{\{\s*[a-zA-Z_][a-zA-Z0-9_]*\s*\}\})/g);
  let offset = 0;
  return parts.map((part) => {
    const start = offset;
    offset += part.length;
    if (/^\{\{\s*[a-zA-Z_][a-zA-Z0-9_]*\s*\}\}$/.test(part)) {
      return (
        <span
          key={`p-${start}`}
          style={{
            color: primaryColor,
            background: primaryBg,
            padding: "0 4px",
            borderRadius: 4,
            fontWeight: 500,
          }}
        >
          {part}
        </span>
      );
    }
    return <span key={`t-${start}`}>{part}</span>;
  });
}

export function ConnectorDetailPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const id = searchParams.get("id") ?? "";
  const activeTenantCode = user?.currentTenant?.code ?? "";

  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<ConnectorDetail | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(
    null,
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const [grantsOpen, setGrantsOpen] = useState(false);
  const [testTarget, setTestTarget] = useState<TestTarget | null>(null);

  const loadDetail = useCallback(async () => {
    if (!id) {
      navigate(withTenantQuery("/integrations/connectors", activeTenantCode), {
        replace: true,
      });
      return;
    }
    setLoading(true);
    try {
      const data = await getMockConnector(id);
      if (data.versions.length === 0) {
        navigate(
          withTenantQuery(
            `/integrations/connectors/edit?id=${encodeURIComponent(data.id)}`,
            activeTenantCode,
          ),
          { replace: true },
        );
        return;
      }
      setDetail(data);
      setSelectedVersionId((prev) => {
        if (prev && data.versions.some((v) => v.id === prev)) return prev;
        return (
          data.versions.find((v) => v.isActive)?.id ??
          data.versions[data.versions.length - 1]?.id ??
          null
        );
      });
    } catch {
      message.error(t("connectors.error.notFound"));
      navigate(withTenantQuery("/integrations/connectors", activeTenantCode), {
        replace: true,
      });
    } finally {
      setLoading(false);
    }
  }, [id, activeTenantCode, navigate, message, t]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  if (loading || !detail) {
    return (
      <PageContainer title={false}>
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

  const version =
    detail.versions.find((v) => v.id === selectedVersionId) ??
    detail.versions.find((v) => v.isActive) ??
    detail.versions[0];

  if (!version) return null;

  const curlPreview = formatCurl(version.config);
  const enabledHeaders = version.config.headers.filter((h) => h.enabled);
  const enabledQuery = version.config.query.filter((q) => q.enabled);
  const parsedOutputSchema = (() => {
    if (version.output?.type !== "json" || !version.output.schemaText) {
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(version.output.schemaText);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return null;
    } catch {
      return null;
    }
  })();

  const copyText = async (text: string, key: "code" | "curl") => {
    await navigator.clipboard?.writeText(text).catch(() => undefined);
    message.success(
      key === "code"
        ? t("connectors.toast.codeCopied")
        : t("connectors.toast.curlCopied"),
    );
  };

  const renderKeyValueTable = (title: string, rows: HttpKeyValue[]) => (
    <div>
      <Text
        type="secondary"
        style={{
          display: "block",
          fontSize: 12,
          fontWeight: 500,
          marginBottom: 8,
        }}
      >
        {title}
      </Text>
      <Table<HttpKeyValue>
        rowKey={(r) => `${r.key}:${r.value}`}
        size="small"
        pagination={false}
        showHeader={false}
        dataSource={rows}
        columns={[
          {
            dataIndex: "key",
            width: "30%",
            render: (val: string) => (
              <Text type="secondary" style={{ fontSize: 13 }}>
                {val}
              </Text>
            ),
          },
          {
            dataIndex: "value",
            render: (val: string) => (
              <span style={{ fontSize: 13, wordBreak: "break-all" }}>
                {renderWithPlaceholders(
                  val,
                  token.colorPrimary,
                  token.colorPrimaryBg,
                )}
              </span>
            ),
          },
        ]}
      />
    </div>
  );

  return (
    <PageContainer title={false}>
      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        {/* Identity Header */}
        <Card
          style={{ borderRadius: token.borderRadiusLG }}
          styles={{ body: { padding: "20px 24px" } }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              flexWrap: "wrap",
              gap: 16,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 16,
                minWidth: 0,
              }}
            >
              <PlaybookIconAvatar
                iconUrl={detail.iconUrl}
                name={detail.name}
                size={52}
                fallbackIcon={<ApiOutlined />}
              />
              <Space direction="vertical" size={6} style={{ minWidth: 0 }}>
                <Space size={8} wrap align="center">
                  <Title level={4} style={{ margin: 0, lineHeight: 1.3 }}>
                    {detail.name}
                  </Title>
                  <Tag style={{ marginInlineEnd: 0 }}>HTTP</Tag>
                  <Tooltip title={t("connectors.action.history")}>
                    <button
                      type="button"
                      onClick={() => setHistoryOpen(true)}
                      style={{
                        padding: 0,
                        border: "none",
                        background: "transparent",
                        cursor: "pointer",
                        display: "inline-flex",
                      }}
                    >
                      <Tag
                        color="blue"
                        style={{
                          marginInlineEnd: 0,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          fontFamily: CODE_FONT_FAMILY,
                        }}
                      >
                        <span>v{version.version}</span>
                        <DownOutlined style={{ fontSize: 10 }} />
                      </Tag>
                    </button>
                  </Tooltip>
                  <Tag
                    color={detail.enabled ? "success" : "error"}
                    style={{ marginInlineEnd: 0 }}
                  >
                    {detail.enabled
                      ? t("connectors.status.enabled")
                      : t("connectors.status.disabled")}
                  </Tag>
                  {detail.hasUnpublishedChanges && (
                    <Tag color="warning" style={{ marginInlineEnd: 0 }}>
                      {t("connectors.tag.unpublished")}
                    </Tag>
                  )}
                </Space>

                <div>
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 12,
                      fontFamily: CODE_FONT_FAMILY,
                      color: token.colorTextSecondary,
                      background: token.colorFillAlter,
                      border: `1px solid ${token.colorBorderSecondary}`,
                      borderRadius: 4,
                      padding: "1px 4px 1px 7px",
                    }}
                  >
                    <span>{detail.code}</span>
                    <Button
                      type="text"
                      size="small"
                      aria-label={detail.code}
                      icon={<CopyOutlined style={{ fontSize: 11.5 }} />}
                      onClick={() => void copyText(detail.code, "code")}
                      style={{
                        width: 20,
                        height: 20,
                        minWidth: 20,
                        padding: 0,
                        color: token.colorTextTertiary,
                      }}
                    />
                  </span>
                </div>

                {detail.description && (
                  <Text
                    type="secondary"
                    style={{ fontSize: 13.5, maxWidth: 760 }}
                  >
                    {detail.description}
                  </Text>
                )}

                <Space size={16} wrap style={{ paddingTop: 4 }}>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {t("connectors.meta.created")}：{detail.createdBy} ·{" "}
                    {new Date(detail.createdAt).toLocaleString()}
                  </Text>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {t("connectors.meta.updated")}：{detail.updatedBy} ·{" "}
                    {new Date(detail.updatedAt).toLocaleString()}
                  </Text>
                </Space>
              </Space>
            </div>

            <Space size={8} wrap>
              <Button
                icon={<PlayCircleOutlined />}
                onClick={() =>
                  setTestTarget({
                    label: `v${version.version}`,
                    isDraft: false,
                    config: version.config,
                    params: version.params,
                  })
                }
              >
                {t("connectors.action.test")}
              </Button>
              <Button
                type="primary"
                icon={<EditOutlined />}
                onClick={() =>
                  navigate(
                    withTenantQuery(
                      `/integrations/connectors/edit?id=${encodeURIComponent(detail.id)}`,
                      activeTenantCode,
                    ),
                  )
                }
              >
                {t("connectors.action.edit")}
              </Button>
              <Dropdown
                menu={{
                  items: [
                    {
                      key: "history",
                      icon: <HistoryOutlined />,
                      label: t("connectors.action.history"),
                      onClick: () => setHistoryOpen(true),
                    },
                    {
                      key: "grants",
                      icon: <SafetyOutlined />,
                      label: t("connectors.action.grants"),
                      onClick: () => setGrantsOpen(true),
                    },
                  ] satisfies MenuProps["items"],
                }}
                trigger={["click"]}
                placement="bottomRight"
              >
                <Button icon={<MoreOutlined />} aria-label={t("common.more")} />
              </Dropdown>
            </Space>
          </div>
        </Card>

        {/* Connection Config */}
        <Card
          title={t("connectors.section.request")}
          extra={
            <Button
              size="small"
              icon={<CopyOutlined />}
              onClick={() => void copyText(curlPreview, "curl")}
            >
              {t("connectors.action.copyCurl")}
            </Button>
          }
          style={{ width: "100%", borderRadius: token.borderRadiusLG }}
          styles={{
            header: { minHeight: 48, padding: "0 20px", marginBottom: 0 },
          }}
        >
          <Space direction="vertical" size={20} style={{ width: "100%" }}>
            {/* Endpoint bar */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "10px 14px",
                borderRadius: token.borderRadius,
                background: token.colorFillAlter,
                flexWrap: "wrap",
              }}
            >
              <Tag
                color={METHOD_TAG_COLOR[version.config.method]}
                style={{
                  marginInlineEnd: 0,
                  fontWeight: 600,
                }}
              >
                {version.config.method}
              </Tag>
              <span style={{ fontSize: 13, wordBreak: "break-all" }}>
                {renderWithPlaceholders(
                  version.config.url,
                  token.colorPrimary,
                  token.colorPrimaryBg,
                )}
              </span>
            </div>

            {enabledHeaders.length > 0 &&
              renderKeyValueTable("Headers", enabledHeaders)}

            {enabledQuery.length > 0 &&
              renderKeyValueTable("Query", enabledQuery)}

            {version.config.method !== "GET" &&
              version.config.bodyType !== "none" &&
              version.config.body && (
                <div>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      marginBottom: 8,
                    }}
                  >
                    <Text
                      type="secondary"
                      style={{ fontSize: 12, fontWeight: 500 }}
                    >
                      Body
                    </Text>
                    <Text
                      type="secondary"
                      style={{
                        fontSize: 11,
                        textTransform: "uppercase",
                      }}
                    >
                      {version.config.bodyType}
                    </Text>
                  </div>
                  <pre
                    style={{
                      margin: 0,
                      padding: 14,
                      borderRadius: token.borderRadius,
                      background: token.colorFillAlter,
                      fontFamily: CODE_FONT_FAMILY,
                      fontSize: 12.5,
                      lineHeight: 1.65,
                      overflowX: "auto",
                    }}
                  >
                    {renderWithPlaceholders(
                      version.config.body,
                      token.colorPrimary,
                      token.colorPrimaryBg,
                    )}
                  </pre>
                </div>
              )}
          </Space>
        </Card>

        {/* Parameter Definitions (Input & Output) */}
        <Card
          title={
            <Space size={6}>
              <SchemaIcon size={14} color={token.colorTextSecondary} />
              <span>{t("connectors.section.paramDefs")}</span>
            </Space>
          }
          style={{ width: "100%", borderRadius: token.borderRadiusLG }}
          styles={{
            header: { minHeight: 48, padding: "0 20px", flexShrink: 0 },
            body: { padding: 0 },
          }}
        >
          <ReadonlySchemaSection
            title={t("connectors.schema.input")}
            schema={{
              type: "object",
              properties: Object.fromEntries(
                version.params.map((p) => [
                  p.name,
                  {
                    type: p.type || "string",
                    description: p.description || "",
                  },
                ]),
              ),
              required: version.params
                .filter((p) => p.required)
                .map((p) => p.name),
            }}
          />

          {version.output?.type === "json" && parsedOutputSchema ? (
            <ReadonlySchemaSection
              title={t("connectors.schema.output")}
              schema={parsedOutputSchema}
              showTopBorder
            />
          ) : (
            <div
              style={{
                borderTop: `1px solid ${token.colorBorderSecondary}`,
              }}
            >
              <div
                style={{
                  padding: "10px 20px",
                  background: token.colorFillAlter,
                  borderBottom: `1px solid ${token.colorBorderSecondary}`,
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <Text strong style={{ fontSize: 13 }}>
                  {t("connectors.schema.output")}
                </Text>
                <Tag color="processing" style={{ marginInlineEnd: 0 }}>
                  {version.output?.type ?? "json"}
                </Tag>
              </div>
              <div style={{ padding: "14px 20px" }}>
                {version.output?.type === "text" && version.output.example ? (
                  <pre
                    style={{
                      margin: 0,
                      padding: 14,
                      borderRadius: token.borderRadius,
                      background: token.colorFillAlter,
                      fontFamily: CODE_FONT_FAMILY,
                      fontSize: 12.5,
                      lineHeight: 1.65,
                      overflowX: "auto",
                    }}
                  >
                    {version.output.example}
                  </pre>
                ) : (
                  <Text type="secondary" style={{ fontSize: 13 }}>
                    {version.output?.type ?? "json"}
                  </Text>
                )}
              </div>
            </div>
          )}
        </Card>
      </Space>

      <ConnectorHistoryDrawer
        open={historyOpen}
        connector={detail}
        selectedVersionId={version.id}
        onSelectVersion={(versionId) => setSelectedVersionId(versionId)}
        onClose={() => setHistoryOpen(false)}
      />

      <ConnectorTestDrawer
        open={Boolean(testTarget)}
        connectorId={detail.id}
        connectorName={detail.name}
        target={testTarget}
        onClose={() => setTestTarget(null)}
      />

      <ConnectorGrantsDrawer
        open={grantsOpen}
        connector={detail}
        onClose={() => setGrantsOpen(false)}
        onAddGrant={async (grant) => {
          const next = [...detail.grants, grant];
          const updated = await updateMockConnectorGrants(detail.id, next);
          setDetail(updated);
          message.success(t("connectors.toast.grantAdded"));
        }}
        onRemoveGrant={async (subjectType, subjectId) => {
          const next = detail.grants.filter(
            (g) =>
              !(g.subjectType === subjectType && g.subjectId === subjectId),
          );
          const updated = await updateMockConnectorGrants(detail.id, next);
          setDetail(updated);
          message.success(t("connectors.toast.grantRemoved"));
        }}
      />
    </PageContainer>
  );
}
