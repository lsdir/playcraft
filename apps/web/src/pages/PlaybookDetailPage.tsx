import {
  ApiOutlined,
  ArrowRightOutlined,
  CheckCircleFilled,
  CloseCircleFilled,
  CopyOutlined,
  EditOutlined,
  ExperimentOutlined,
  FileTextOutlined,
  HistoryOutlined,
  KeyOutlined,
  PlayCircleOutlined,
} from "@ant-design/icons";
import { PageContainer } from "@ant-design/pro-components";
import Editor from "@monaco-editor/react";
import {
  type PlaybookExecutionStatus,
  type PlaybookStatus,
  type PlaybookTestCase,
  isPlaybookExecutionTerminal,
} from "@pc/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Card,
  Drawer,
  Empty,
  Result,
  Segmented,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import {
  type PlaybookInvokePreviewResult,
  cancelPlaybookExecutionByPlaybook,
  executionDetailToPreviewResult,
  fetchPlaybookDetail,
  fetchPlaybookExecutionByPlaybook,
  submitPlaybookInvocationRemote,
  togglePlaybookStatus,
} from "../api/playbooks.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { PlaybookAppCredentialsDrawer } from "../components/PlaybookAppCredentialsDrawer.tsx";
import { PlaybookIconAvatar } from "../components/PlaybookIconPicker.tsx";
import { SopMarkdownPreview } from "../components/SopMarkdownPreview.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import { useThemeMode } from "../preferences/ThemeContext.tsx";
import type { MessageKey } from "../preferences/messages.ts";
import { buildSampleFromJsonSchema } from "../utils/jsonSchemaTree.ts";
import {
  CODE_FONT_FAMILY,
  MONACO_GUTTER_OPTIONS,
  getPlaycraftMonacoTheme,
  registerPlaycraftMonacoThemes,
} from "../utils/monacoTheme.ts";
import { parseEnumParam, withTenantQuery } from "../utils/urlQuery.ts";
import { PlaygroundInputForm } from "./playbook-detail/PlaygroundInputForm.tsx";
import {
  CodeTagIcon,
  ReadonlySchemaSection,
  SchemaIcon,
  ensureDetailLayoutStyle,
} from "./playbook-detail/ReadonlySchemaSection.tsx";

const { Paragraph, Text, Title } = Typography;

const TAB_KEYS = ["overview", "tests", "code"] as const;
type DetailTabKey = (typeof TAB_KEYS)[number];

const STATUS_TAG_COLOR: Record<PlaybookStatus, string> = {
  draft: "default",
  published: "success",
  disabled: "error",
};

export function PlaybookDetailPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const id = searchParams.get("id") ?? undefined;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, hasPermission } = useAuth();
  const { t } = useI18n();
  const { mode } = useThemeMode();
  const { message, modal } = AntdApp.useApp();
  const { token } = theme.useToken();

  useEffect(() => {
    ensureDetailLayoutStyle();
  }, []);

  const canWrite = hasPermission("playbook:write");
  const canReadExecutions = hasPermission("playbook_execution:read");
  const canReadAppCredentials = hasPermission("app_credential:read");
  const canWriteAppCredentials = hasPermission("app_credential:write");
  const [appGrantsOpen, setAppGrantsOpen] = useState(false);
  const activeTenantCode = user?.currentTenant?.code ?? "";
  const monacoTheme = getPlaycraftMonacoTheme(mode);

  const rawTab = searchParams.get("tab");
  const activeTab: DetailTabKey =
    parseEnumParam(rawTab, TAB_KEYS) ?? "overview";

  const setActiveTab = (nextTab: DetailTabKey) => {
    const next = new URLSearchParams(searchParams);
    next.set("tab", nextTab);
    setSearchParams(next, { replace: true });
  };

  const detailQuery = useQuery({
    queryKey: ["playbook-detail", id],
    queryFn: () => fetchPlaybookDetail(id ?? ""),
    enabled: Boolean(id),
  });

  const pb = detailQuery.data;

  const activeVersion = useMemo(() => {
    if (!pb?.publishedVersionId) return null;
    return pb.versions.find((v) => v.id === pb.publishedVersionId) ?? null;
  }, [pb]);

  const [selectedVersionKey, setSelectedVersionKey] = useState<string>("draft");
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [debugOpen, setDebugOpen] = useState(false);
  const [debugOutputTab, setDebugOutputTab] = useState<"output" | "logs">(
    "output",
  );
  const [debugInputMode, setDebugInputMode] = useState<"form" | "json">("form");
  const [expandedTestId, setExpandedTestId] = useState<string | null>(null);
  const [playgroundInput, setPlaygroundInput] = useState("{}");
  const [playgroundResult, setPlaygroundResult] =
    useState<PlaybookInvokePreviewResult | null>(null);
  const [activePlaygroundExecution, setActivePlaygroundExecution] = useState<{
    id: string;
    traceId: string;
    status: PlaybookExecutionStatus;
  } | null>(null);

  useEffect(() => {
    if (!pb) return;
    // Draft-only playbooks have no detail view; redirect directly to editor
    if (!pb.publishedVersionId) {
      navigate(
        withTenantQuery(
          `/ai/playbooks/edit?id=${encodeURIComponent(pb.id)}&step=sop`,
          activeTenantCode,
        ),
        { replace: true },
      );
      return;
    }
    setSelectedVersionKey(pb.publishedVersionId);
    const sampleInput =
      pb.testCases[0]?.input ??
      buildSampleFromJsonSchema(
        activeVersion?.inputSchema ?? pb.draftInputSchema,
      );
    setPlaygroundInput(JSON.stringify(sampleInput, null, 2));
    setPlaygroundResult(null);
    setActivePlaygroundExecution(null);
  }, [pb, activeVersion, navigate, activeTenantCode]);

  const activeExecId = activePlaygroundExecution?.id;

  useEffect(() => {
    if (!pb || !activeExecId) return;

    let cancelled = false;
    const poll = async () => {
      try {
        const detail = await fetchPlaybookExecutionByPlaybook(
          pb.id,
          activeExecId,
        );
        if (cancelled) return;
        if (isPlaybookExecutionTerminal(detail.status)) {
          const preview = executionDetailToPreviewResult(detail);
          setPlaygroundResult(preview);
          setDebugOutputTab(preview.ok ? "output" : "logs");
          setActivePlaygroundExecution(null);
        } else {
          setActivePlaygroundExecution((prev) =>
            prev && prev.id === detail.id
              ? { ...prev, status: detail.status }
              : prev,
          );
        }
      } catch (error) {
        if (cancelled) return;
        message.error(
          resolveApiErrorMessage(error, t, "executions.msg.loadDetailFailed"),
        );
        setActivePlaygroundExecution(null);
      }
    };

    const timer = window.setInterval(() => {
      void poll();
    }, 600);
    void poll();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [pb, activeExecId, message, t]);

  const toggleStatusMutation = useMutation({
    mutationFn: (status: "published" | "disabled") =>
      togglePlaybookStatus(pb?.id ?? "", status),
    onSuccess(updated) {
      queryClient.setQueryData(["playbook-detail", updated.id], updated);
      void queryClient.invalidateQueries({ queryKey: ["playbooks-list"] });
      message.success(t("playbooks.msg.statusUpdated"));
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.msg.saveFailed"),
      );
    },
  });

  const invokeMutation = useMutation({
    mutationFn: async () => {
      if (!pb) throw new Error("Missing playbook");
      let parsed: unknown;
      try {
        parsed = JSON.parse(playgroundInput);
      } catch {
        throw new Error("__INVALID_JSON__");
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("__INVALID_JSON__");
      }
      return submitPlaybookInvocationRemote(
        pb.id,
        parsed as Record<string, unknown>,
      );
    },
    onSuccess(accepted) {
      setPlaygroundResult(null);
      setActivePlaygroundExecution({
        id: accepted.executionId,
        traceId: accepted.traceId,
        status: accepted.status,
      });
    },
    onError(error) {
      if (error instanceof Error && error.message === "__INVALID_JSON__") {
        message.error(t("playbooks.detail.playgroundInvalidJson"));
        return;
      }
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.msg.saveFailed"),
      );
    },
  });

  const cancelPlaygroundMutation = useMutation({
    mutationFn: async () => {
      if (!pb || !activePlaygroundExecution) {
        throw new Error("No active execution");
      }
      return cancelPlaybookExecutionByPlaybook(
        pb.id,
        activePlaygroundExecution.id,
      );
    },
    onSuccess(detail) {
      if (isPlaybookExecutionTerminal(detail.status)) {
        const preview = executionDetailToPreviewResult(detail);
        setPlaygroundResult(preview);
        setDebugOutputTab(preview.ok ? "output" : "logs");
        setActivePlaygroundExecution(null);
      } else {
        setActivePlaygroundExecution((prev) =>
          prev ? { ...prev, status: detail.status } : prev,
        );
      }
      message.success(t("executions.msg.cancelSuccess"));
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "executions.msg.cancelFailed"),
      );
    },
  });

  if (detailQuery.isLoading) {
    return (
      <PageContainer title={false}>
        <div
          style={{
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            minHeight: 320,
          }}
        >
          <Spin size="large" />
        </div>
      </PageContainer>
    );
  }

  if (!pb) {
    return (
      <PageContainer title={false}>
        <Result
          status="404"
          title={t("playbooks.msg.loadFailed")}
          extra={
            <Button
              type="primary"
              onClick={() =>
                navigate(withTenantQuery("/ai/playbooks", activeTenantCode))
              }
            >
              {t("playbooks.title")}
            </Button>
          }
        />
      </PageContainer>
    );
  }

  const inspectedVersion =
    selectedVersionKey === "draft"
      ? null
      : (pb.versions.find((v) => v.id === selectedVersionKey) ?? activeVersion);

  const displaySop = inspectedVersion?.sop ?? activeVersion?.sop ?? pb.sop;
  const displayInputSchema =
    inspectedVersion?.inputSchema ??
    activeVersion?.inputSchema ??
    pb.draftInputSchema;
  const displayOutputSchema =
    inspectedVersion?.outputSchema ??
    activeVersion?.outputSchema ??
    pb.draftOutputSchema;
  const inspectedCode = inspectedVersion?.code ?? pb.draftCode;

  const sampleInputJson = JSON.stringify(
    pb.testCases[0]?.input ?? buildSampleFromJsonSchema(displayInputSchema),
    null,
    2,
  );
  const endpointPath = `/api/v1/playbooks/${pb.code}/invoke`;
  const curlSnippet = `curl -X POST "${window.location.origin}${endpointPath}" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <API_TOKEN>" \\
  -d '${sampleInputJson.replace(/\n\s*/g, " ")}'`;

  const copyText = (value: string) => {
    void navigator.clipboard.writeText(value).then(() => {
      message.success(t("playbooks.detail.copied"));
    });
  };

  const tabs: Array<{ key: DetailTabKey; label: string }> = [
    { key: "overview", label: t("playbooks.detail.tab.overview") },
    { key: "tests", label: t("playbooks.step.tests") },
    { key: "code", label: t("playbooks.step.code") },
  ];

  const isDark = mode === "dark";

  return (
    <PageContainer title={false}>
      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        {/* Unified Hero Header Card with Integrated Tabs */}
        <Card
          style={{
            borderRadius: token.borderRadiusLG,
            overflow: "hidden",
          }}
          styles={{ body: { padding: 0 } }}
        >
          <div
            style={{
              padding: "22px 24px 18px",
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: 16,
              flexWrap: "wrap",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 16,
                minWidth: 0,
                flex: 1,
              }}
            >
              <PlaybookIconAvatar
                iconUrl={pb.iconUrl}
                name={pb.name}
                size={52}
              />
              <div style={{ minWidth: 0, flex: 1 }}>
                {/* 1. 名称 */}
                <Space size={8} wrap align="center">
                  <Title level={4} style={{ margin: 0, lineHeight: 1.3 }}>
                    {pb.name}
                  </Title>
                  <Tag
                    color={STATUS_TAG_COLOR[pb.status]}
                    style={{ marginInlineEnd: 0 }}
                  >
                    {t(`playbooks.status.${pb.status}` as MessageKey)}
                  </Tag>
                  {(inspectedVersion?.versionNumber ??
                    pb.publishedVersionNumber) && (
                    <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                      v
                      {inspectedVersion?.versionNumber ??
                        pb.publishedVersionNumber}
                    </Tag>
                  )}
                  {pb.publishedVersionNumber && pb.hasUnpublishedChanges && (
                    <Tag color="warning" style={{ marginInlineEnd: 0 }}>
                      {t("playbooks.badge.draftDirty")}
                    </Tag>
                  )}
                </Space>

                {/* 2. 编码 */}
                <div style={{ marginTop: 6 }}>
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
                    <span>{pb.code}</span>
                    <Button
                      type="text"
                      size="small"
                      aria-label={pb.code}
                      icon={<CopyOutlined style={{ fontSize: 11.5 }} />}
                      onClick={() => copyText(pb.code)}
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

                {/* 3. 描述 */}
                {pb.description && (
                  <Paragraph
                    style={{
                      margin: "10px 0 0",
                      fontSize: 13.5,
                      color: token.colorTextSecondary,
                      maxWidth: 760,
                    }}
                  >
                    {pb.description}
                  </Paragraph>
                )}

                {/* 4. 创建信息 / 5. 修改信息 */}
                <div
                  style={{
                    marginTop: 12,
                    display: "flex",
                    alignItems: "center",
                    gap: 16,
                    flexWrap: "wrap",
                  }}
                >
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {t("playbooks.detail.metaCreated")}：
                    {pb.createdBy ?? "admin"} ·{" "}
                    {new Date(pb.createdAt).toLocaleString()}
                  </Text>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {t("playbooks.detail.metaUpdated")}：
                    {pb.updatedBy ?? "admin"} ·{" "}
                    {new Date(pb.updatedAt).toLocaleString()}
                  </Text>
                </div>
              </div>
            </div>

            <Space size={8} style={{ flexShrink: 0 }} wrap>
              <Button
                icon={<HistoryOutlined />}
                onClick={() => setVersionsOpen(true)}
              >
                {t("playbooks.detail.historyVersions")}
              </Button>
              <Button
                icon={<PlayCircleOutlined />}
                onClick={() => setDebugOpen(true)}
              >
                {t("playbooks.detail.debug")}
              </Button>
              {canReadAppCredentials && (
                <Button
                  icon={<KeyOutlined />}
                  onClick={() => setAppGrantsOpen(true)}
                >
                  {t("appCredentials.grants.button")}
                </Button>
              )}
              {canReadExecutions && (
                <Button
                  icon={<HistoryOutlined />}
                  onClick={() =>
                    navigate(
                      withTenantQuery(
                        `/ai/executions?playbookId=${encodeURIComponent(pb.id)}`,
                        activeTenantCode,
                      ),
                    )
                  }
                >
                  {t("executions.title")}
                </Button>
              )}
              {canWrite && pb.status === "published" && (
                <Button
                  danger
                  loading={toggleStatusMutation.isPending}
                  onClick={() => {
                    modal.confirm({
                      title: t("playbooks.action.disable"),
                      content: t("playbooks.confirm.disable", {
                        name: pb.name,
                      }),
                      okButtonProps: { danger: true },
                      onOk: () => toggleStatusMutation.mutateAsync("disabled"),
                    });
                  }}
                >
                  {t("playbooks.action.disable")}
                </Button>
              )}
              {canWrite &&
                pb.status === "disabled" &&
                pb.publishedVersionId && (
                  <Button
                    loading={toggleStatusMutation.isPending}
                    onClick={() => toggleStatusMutation.mutate("published")}
                  >
                    {t("playbooks.action.enable")}
                  </Button>
                )}
              {canWrite && (
                <Button
                  type="primary"
                  icon={<EditOutlined />}
                  onClick={() =>
                    navigate(
                      withTenantQuery(
                        `/ai/playbooks/edit?id=${encodeURIComponent(pb.id)}&step=sop`,
                        activeTenantCode,
                      ),
                    )
                  }
                >
                  {t("playbooks.action.edit")}
                </Button>
              )}
            </Space>
          </div>

          {/* Integrated Underline Tab Bar */}
          <div
            style={{
              padding: "0 24px",
              borderTop: `1px solid ${token.colorBorderSecondary}`,
              display: "flex",
              alignItems: "center",
              gap: 24,
            }}
          >
            {tabs.map((tab) => {
              const isActive = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  style={{
                    height: 44,
                    padding: "0 2px",
                    border: "none",
                    borderBottom: `2px solid ${
                      isActive ? token.colorPrimary : "transparent"
                    }`,
                    background: "transparent",
                    color: isActive
                      ? token.colorPrimary
                      : token.colorTextSecondary,
                    fontSize: 13.5,
                    fontWeight: isActive ? 500 : 400,
                    cursor: "pointer",
                    transition: "color 0.16s ease, border-color 0.16s ease",
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </Card>

        {/* Tab 1: Overview — Left: SOP Specification | Right: Schema + API Invocation */}
        {activeTab === "overview" && (
          <div className="pc-detail-overview-grid">
            {/* Left Column: SOP Specification */}
            <Card
              title={
                <Space size={6}>
                  <FileTextOutlined
                    style={{ fontSize: 13, color: token.colorTextSecondary }}
                  />
                  <span>{t("playbooks.detail.sopSection")}</span>
                </Space>
              }
              style={{
                borderRadius: token.borderRadiusLG,
                overflow: "hidden",
                height: "100%",
                display: "flex",
                flexDirection: "column",
              }}
              styles={{
                header: {
                  minHeight: 48,
                  padding: "0 20px",
                  marginBottom: 0,
                  flexShrink: 0,
                },
                body: { padding: "4px 4px", flex: 1 },
              }}
            >
              <SopMarkdownPreview content={displaySop} />
            </Card>

            {/* Right Column: Schema + API Invocation */}
            <div className="pc-detail-right-col">
              {/* Card A: Schema */}
              <Card
                title={
                  <Space size={6}>
                    <SchemaIcon size={14} color={token.colorTextSecondary} />
                    <span>{t("playbooks.step.schema")}</span>
                  </Space>
                }
                style={{
                  borderRadius: token.borderRadiusLG,
                  overflow: "hidden",
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                }}
                styles={{
                  header: {
                    minHeight: 48,
                    padding: "0 20px",
                    marginBottom: 0,
                    flexShrink: 0,
                  },
                  body: { padding: 0, flex: 1 },
                }}
              >
                <ReadonlySchemaSection
                  title={t("playbooks.schema.inputTitle")}
                  schema={displayInputSchema}
                />
                <ReadonlySchemaSection
                  title={t("playbooks.schema.outputTitle")}
                  schema={displayOutputSchema}
                  showTopBorder
                />
                {((inspectedVersion?.connectors ?? pb.connectors)?.length ??
                  0) > 0 && (
                  <div
                    style={{
                      padding: "12px 20px",
                      borderTop: `1px solid ${token.colorBorderSecondary}`,
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      flexWrap: "wrap",
                    }}
                  >
                    <Text strong style={{ fontSize: 13, marginRight: 4 }}>
                      {t("menu.connectors")}
                    </Text>
                    {(inspectedVersion?.connectors ?? pb.connectors ?? []).map(
                      (conn) => (
                        <Tag
                          key={conn.alias}
                          color="processing"
                          style={{ marginInlineEnd: 0 }}
                        >
                          {conn.alias}
                          {conn.connectorVersion !== undefined
                            ? ` · v${conn.connectorVersion}`
                            : ""}
                        </Tag>
                      ),
                    )}
                  </div>
                )}
              </Card>

              {/* Card B: API Invocation */}
              <Card
                title={
                  <Space size={6}>
                    <ApiOutlined
                      style={{ fontSize: 13, color: token.colorTextSecondary }}
                    />
                    <span>{t("playbooks.detail.invokeSection")}</span>
                  </Space>
                }
                extra={
                  <Tooltip title={t("playbooks.detail.copyCurl")}>
                    <Button
                      size="small"
                      type="text"
                      icon={<CopyOutlined />}
                      onClick={() => copyText(curlSnippet)}
                    />
                  </Tooltip>
                }
                style={{
                  borderRadius: token.borderRadiusLG,
                  overflow: "hidden",
                }}
                styles={{
                  header: {
                    minHeight: 48,
                    padding: "0 20px",
                    marginBottom: 0,
                  },
                  body: { padding: 16 },
                }}
              >
                <div
                  style={{
                    border: `1px solid ${token.colorBorderSecondary}`,
                    borderRadius: token.borderRadius,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      padding: "8px 12px",
                      background: token.colorFillAlter,
                      borderBottom: `1px solid ${token.colorBorderSecondary}`,
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <Tag
                      color="blue"
                      style={{
                        marginInlineEnd: 0,
                        fontSize: 11,
                        lineHeight: "18px",
                        fontWeight: 600,
                      }}
                    >
                      POST
                    </Tag>
                    <Text
                      ellipsis={{ tooltip: endpointPath }}
                      style={{ fontFamily: CODE_FONT_FAMILY, fontSize: 12 }}
                    >
                      {endpointPath}
                    </Text>
                  </div>
                  <pre
                    style={{
                      margin: 0,
                      padding: "12px 14px",
                      fontSize: 11.5,
                      lineHeight: 1.65,
                      fontFamily: CODE_FONT_FAMILY,
                      background: token.colorFillAlter,
                      color: token.colorText,
                      overflowX: "auto",
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-all",
                    }}
                  >
                    {curlSnippet}
                  </pre>
                </div>

                <Button
                  block
                  style={{ marginTop: 12 }}
                  onClick={() => setDebugOpen(true)}
                >
                  <Space size={6}>
                    <span>{t("playbooks.detail.debug")}</span>
                    <ArrowRightOutlined style={{ fontSize: 12 }} />
                  </Space>
                </Button>
              </Card>
            </div>
          </div>
        )}

        {/* Tab 2: Test Suite (read-only) */}
        {activeTab === "tests" && (
          <Card
            title={
              <Space size={6}>
                <ExperimentOutlined
                  style={{ fontSize: 13, color: token.colorTextSecondary }}
                />
                <span>{t("playbooks.step.tests")}</span>
              </Space>
            }
            style={{
              borderRadius: token.borderRadiusLG,
              overflow: "hidden",
            }}
            styles={{
              header: {
                minHeight: 48,
                padding: "0 20px",
                marginBottom: 0,
              },
              body: { padding: 0 },
            }}
          >
            {pb.testCases.length === 0 ? (
              <div style={{ padding: "48px 20px" }}>
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={t("playbooks.tests.empty")}
                />
              </div>
            ) : (
              <Table<PlaybookTestCase>
                rowKey="id"
                size="middle"
                tableLayout="fixed"
                pagination={false}
                dataSource={pb.testCases}
                onRow={() => ({ style: { cursor: "pointer" } })}
                columns={[
                  {
                    title: t("playbooks.tests.col.name"),
                    dataIndex: "name",
                    width: 260,
                    render: (name: string) => (
                      <Text strong style={{ fontSize: 13 }}>
                        {name}
                      </Text>
                    ),
                  },
                  {
                    title: t("playbooks.schema.inputTitle"),
                    dataIndex: "input",
                    ellipsis: true,
                    render: (val: Record<string, unknown>) => (
                      <Text
                        type="secondary"
                        ellipsis
                        style={{ fontSize: 12, fontFamily: CODE_FONT_FAMILY }}
                      >
                        {JSON.stringify(val)}
                      </Text>
                    ),
                  },
                  {
                    title: t("playbooks.tests.col.expected"),
                    dataIndex: "expectedOutput",
                    ellipsis: true,
                    render: (val: Record<string, unknown>) => (
                      <Text
                        type="secondary"
                        ellipsis
                        style={{ fontSize: 12, fontFamily: CODE_FONT_FAMILY }}
                      >
                        {JSON.stringify(val)}
                      </Text>
                    ),
                  },
                  {
                    title: t("playbooks.col.actions"),
                    key: "actions",
                    width: 88,
                    render: (_: unknown, record: PlaybookTestCase) => (
                      <Tooltip title={t("playbooks.detail.debug")}>
                        <Button
                          type="text"
                          size="small"
                          icon={<PlayCircleOutlined />}
                          onClick={(e) => {
                            e.stopPropagation();
                            setPlaygroundInput(
                              JSON.stringify(record.input, null, 2),
                            );
                            setPlaygroundResult(null);
                            setDebugOpen(true);
                          }}
                        />
                      </Tooltip>
                    ),
                  },
                ]}
                expandable={{
                  expandRowByClick: true,
                  showExpandColumn: false,
                  expandedRowKeys: expandedTestId ? [expandedTestId] : [],
                  onExpand: (_expanded, record) => {
                    setExpandedTestId((prev) =>
                      prev === record.id ? null : record.id,
                    );
                  },
                  expandedRowRender: (record) => (
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        margin: "-12px -16px",
                        background: token.colorBgContainer,
                      }}
                    >
                      <div
                        style={{
                          minWidth: 0,
                          borderRight: `1px solid ${token.colorBorderSecondary}`,
                        }}
                      >
                        <div
                          style={{
                            padding: "6px 14px",
                            background: token.colorFillAlter,
                            borderBottom: `1px solid ${token.colorBorderSecondary}`,
                          }}
                        >
                          <Text strong style={{ fontSize: 12 }}>
                            {t("playbooks.schema.inputTitle")}
                          </Text>
                        </div>
                        <Editor
                          height="200px"
                          language="json"
                          theme={monacoTheme}
                          beforeMount={registerPlaycraftMonacoThemes}
                          value={JSON.stringify(record.input, null, 2)}
                          options={{
                            readOnly: true,
                            contextmenu: false,
                            fixedOverflowWidgets: true,
                            minimap: { enabled: false },
                            ...MONACO_GUTTER_OPTIONS,
                            fontFamily: CODE_FONT_FAMILY,
                            fontSize: 13,
                            lineHeight: 22,
                            tabSize: 2,
                            padding: { top: 10, bottom: 10 },
                            unicodeHighlight: {
                              ambiguousCharacters: false,
                              invisibleCharacters: false,
                            },
                            scrollBeyondLastLine: false,
                            scrollbar: { alwaysConsumeMouseWheel: false },
                            automaticLayout: true,
                          }}
                        />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            padding: "6px 14px",
                            background: token.colorFillAlter,
                            borderBottom: `1px solid ${token.colorBorderSecondary}`,
                          }}
                        >
                          <Text strong style={{ fontSize: 12 }}>
                            {t("playbooks.tests.col.expected")}
                          </Text>
                        </div>
                        <Editor
                          height="200px"
                          language="json"
                          theme={monacoTheme}
                          beforeMount={registerPlaycraftMonacoThemes}
                          value={JSON.stringify(record.expectedOutput, null, 2)}
                          options={{
                            readOnly: true,
                            contextmenu: false,
                            fixedOverflowWidgets: true,
                            minimap: { enabled: false },
                            ...MONACO_GUTTER_OPTIONS,
                            fontFamily: CODE_FONT_FAMILY,
                            fontSize: 13,
                            lineHeight: 22,
                            tabSize: 2,
                            padding: { top: 10, bottom: 10 },
                            unicodeHighlight: {
                              ambiguousCharacters: false,
                              invisibleCharacters: false,
                            },
                            scrollBeyondLastLine: false,
                            scrollbar: { alwaysConsumeMouseWheel: false },
                            automaticLayout: true,
                          }}
                        />
                      </div>
                    </div>
                  ),
                }}
              />
            )}
          </Card>
        )}

        {/* Tab 3: Code — Full-width Read-only Code Viewer */}
        {activeTab === "code" && (
          <Card
            title={
              <Space size={6}>
                <CodeTagIcon size={14} color={token.colorTextSecondary} />
                <span>{t("playbooks.step.code")}</span>
              </Space>
            }
            extra={
              <Space size={8}>
                {pb.references.map((ref) => (
                  <Tag
                    key={ref.code}
                    color="geekblue"
                    style={{ marginInlineEnd: 0 }}
                  >
                    {ref.code}@v{ref.versionNumber}
                  </Tag>
                ))}
                <Tooltip title={t("playbooks.detail.copyCode")}>
                  <Button
                    size="small"
                    type="text"
                    icon={<CopyOutlined />}
                    onClick={() => copyText(inspectedCode)}
                  />
                </Tooltip>
              </Space>
            }
            style={{
              height: "calc(100vh - 96px)",
              minHeight: 520,
              display: "flex",
              flexDirection: "column",
              borderRadius: token.borderRadiusLG,
              overflow: "hidden",
            }}
            styles={{
              header: {
                minHeight: 48,
                padding: "0 20px",
                marginBottom: 0,
                flexShrink: 0,
              },
              body: {
                padding: 0,
                flex: 1,
                minHeight: 0,
              },
            }}
          >
            <Editor
              height="100%"
              language="typescript"
              theme={monacoTheme}
              beforeMount={registerPlaycraftMonacoThemes}
              value={inspectedCode}
              options={{
                readOnly: true,
                contextmenu: false,
                fixedOverflowWidgets: true,
                minimap: { enabled: false },
                ...MONACO_GUTTER_OPTIONS,
                fontFamily: CODE_FONT_FAMILY,
                fontSize: 13,
                lineHeight: 22,
                tabSize: 2,
                padding: { top: 12, bottom: 12 },
                unicodeHighlight: {
                  ambiguousCharacters: false,
                  invisibleCharacters: false,
                },
                scrollBeyondLastLine: false,
                scrollbar: { alwaysConsumeMouseWheel: false },
                automaticLayout: true,
              }}
            />
          </Card>
        )}
      </Space>

      {/* Version History Drawer (applies across SOP, Schema & Code) */}
      <Drawer
        title={t("playbooks.detail.historyVersions")}
        open={versionsOpen}
        width={420}
        onClose={() => setVersionsOpen(false)}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {pb.versions.map((v) => {
            const isSelected = selectedVersionKey === v.id;
            const isLive = v.id === pb.publishedVersionId;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => {
                  setSelectedVersionKey(v.id);
                  setVersionsOpen(false);
                }}
                style={{
                  width: "100%",
                  textAlign: "left",
                  padding: "12px 14px",
                  borderRadius: token.borderRadiusLG,
                  border: `1px solid ${
                    isSelected
                      ? token.colorPrimaryBorder
                      : token.colorBorderSecondary
                  }`,
                  background: isSelected
                    ? token.colorPrimaryBg
                    : token.colorBgContainer,
                  cursor: "pointer",
                  transition: "background 0.15s ease, border-color 0.15s ease",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <Text strong style={{ fontSize: 14 }}>
                    v{v.versionNumber}
                  </Text>
                  {isLive && (
                    <Tag
                      color="success"
                      style={{ marginInlineEnd: 0, fontSize: 11.5 }}
                    >
                      {t("playbooks.versions.active")}
                    </Tag>
                  )}
                </div>
                <Text
                  type="secondary"
                  style={{
                    fontSize: 12.5,
                    display: "block",
                    marginTop: 6,
                  }}
                >
                  {v.changelog}
                </Text>
                <Text
                  type="secondary"
                  style={{
                    fontSize: 11.5,
                    display: "block",
                    marginTop: 6,
                  }}
                >
                  {v.createdBy} · {new Date(v.createdAt).toLocaleString()}
                </Text>
              </button>
            );
          })}
        </div>
      </Drawer>

      {/* Slide-out Run Drawer */}
      <Drawer
        title={t("playbooks.detail.debug")}
        open={debugOpen}
        width={620}
        onClose={() => setDebugOpen(false)}
        styles={{
          body: { padding: 0, display: "flex", flexDirection: "column" },
        }}
      >
        {/* Input JSON Section */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            minHeight: 260,
            borderBottom: `1px solid ${token.colorBorderSecondary}`,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "10px 20px",
              background: token.colorFillAlter,
              borderBottom: `1px solid ${token.colorBorderSecondary}`,
            }}
          >
            <Space size={8}>
              <Text strong style={{ fontSize: 13 }}>
                {t("playbooks.schema.inputTitle")}
              </Text>
              <Segmented
                size="small"
                value={debugInputMode}
                options={[
                  { label: t("playbooks.detail.inputModeForm"), value: "form" },
                  { label: "JSON", value: "json" },
                ]}
                onChange={(val) => setDebugInputMode(val as "form" | "json")}
              />
              {pb.testCases.length > 0 && (
                <Select
                  size="small"
                  allowClear={false}
                  placeholder={t("playbooks.detail.playgroundLoadCase")}
                  style={{ width: 150 }}
                  options={pb.testCases.map((tc) => ({
                    label: tc.name,
                    value: tc.id,
                  }))}
                  onChange={(tcId) => {
                    const chosen = pb.testCases.find((tc) => tc.id === tcId);
                    if (chosen) {
                      setPlaygroundInput(JSON.stringify(chosen.input, null, 2));
                      setPlaygroundResult(null);
                    }
                  }}
                />
              )}
            </Space>
            <Space size={8}>
              {activePlaygroundExecution && (
                <>
                  <Tag color="processing" style={{ marginInlineEnd: 0 }}>
                    {t(
                      `executions.status.${activePlaygroundExecution.status}` as MessageKey,
                    )}
                  </Tag>
                  {activePlaygroundExecution.status !== "cancelling" && (
                    <Button
                      size="small"
                      danger
                      loading={cancelPlaygroundMutation.isPending}
                      onClick={() => cancelPlaygroundMutation.mutate()}
                    >
                      {t("executions.action.cancel")}
                    </Button>
                  )}
                </>
              )}
              <Button
                size="small"
                type="primary"
                icon={<PlayCircleOutlined />}
                loading={
                  invokeMutation.isPending || Boolean(activePlaygroundExecution)
                }
                onClick={() => invokeMutation.mutate()}
              >
                {t("playbooks.detail.playgroundRun")}
              </Button>
            </Space>
          </div>
          <div style={{ flex: 1, minHeight: 220, overflow: "hidden" }}>
            {debugInputMode === "form" ? (
              <PlaygroundInputForm
                schema={activeVersion?.inputSchema ?? pb.draftInputSchema}
                value={(() => {
                  try {
                    const parsed = JSON.parse(playgroundInput);
                    if (
                      parsed &&
                      typeof parsed === "object" &&
                      !Array.isArray(parsed)
                    ) {
                      return parsed as Record<string, unknown>;
                    }
                  } catch {
                    // fall back to empty object
                  }
                  return {};
                })()}
                onChange={(nextObj) =>
                  setPlaygroundInput(JSON.stringify(nextObj, null, 2))
                }
              />
            ) : (
              <Editor
                height="100%"
                language="json"
                theme={monacoTheme}
                beforeMount={registerPlaycraftMonacoThemes}
                value={playgroundInput}
                onChange={(val) => setPlaygroundInput(val ?? "")}
                options={{
                  contextmenu: false,
                  fixedOverflowWidgets: true,
                  minimap: { enabled: false },
                  ...MONACO_GUTTER_OPTIONS,
                  fontFamily: CODE_FONT_FAMILY,
                  fontSize: 13,
                  lineHeight: 22,
                  tabSize: 2,
                  padding: { top: 12, bottom: 12 },
                  unicodeHighlight: {
                    ambiguousCharacters: false,
                    invisibleCharacters: false,
                  },
                  scrollBeyondLastLine: false,
                  scrollbar: { alwaysConsumeMouseWheel: false },
                  automaticLayout: true,
                }}
              />
            )}
          </div>
        </div>

        {/* Output & Logs Section */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            minHeight: 260,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "0 20px 0 12px",
              background: token.colorFillAlter,
              borderBottom: `1px solid ${token.colorBorderSecondary}`,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              {(
                [
                  {
                    key: "output",
                    label: t("playbooks.detail.playgroundOutput"),
                  },
                  {
                    key: "logs",
                    label: t("playbooks.verify.tabLogs"),
                  },
                ] as const
              ).map((tab) => {
                const active = debugOutputTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setDebugOutputTab(tab.key)}
                    style={{
                      height: 40,
                      padding: "0 10px",
                      border: "none",
                      borderBottom: `2px solid ${
                        active ? token.colorPrimary : "transparent"
                      }`,
                      background: "transparent",
                      color: active
                        ? token.colorText
                        : token.colorTextSecondary,
                      fontSize: 13,
                      fontWeight: active ? 500 : 400,
                      cursor: "pointer",
                      transition: "color 0.15s ease, border-color 0.15s ease",
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            {playgroundResult && (
              <Space size={8}>
                {playgroundResult.traceId && (
                  <Text
                    type="secondary"
                    code
                    copyable={{ text: playgroundResult.traceId }}
                    style={{ fontSize: 11.5 }}
                  >
                    {t("executions.drawer.traceId")}: {playgroundResult.traceId}
                  </Text>
                )}
                {playgroundResult.ok ? (
                  <CheckCircleFilled
                    style={{ color: token.colorSuccess, fontSize: 13 }}
                  />
                ) : (
                  <CloseCircleFilled
                    style={{ color: token.colorError, fontSize: 13 }}
                  />
                )}
                <Text
                  type="secondary"
                  style={{
                    fontSize: 12,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {playgroundResult.durationMs} ms
                </Text>
              </Space>
            )}
          </div>
          <div
            style={{
              flex: 1,
              minHeight: 220,
              display: "flex",
              flexDirection: "column",
              overflowY: "auto",
            }}
          >
            {playgroundResult ? (
              debugOutputTab === "output" ? (
                playgroundResult.ok ? (
                  <Editor
                    height="100%"
                    language="json"
                    theme={monacoTheme}
                    beforeMount={registerPlaycraftMonacoThemes}
                    value={JSON.stringify(
                      playgroundResult.output ?? {},
                      null,
                      2,
                    )}
                    options={{
                      readOnly: true,
                      contextmenu: false,
                      fixedOverflowWidgets: true,
                      minimap: { enabled: false },
                      ...MONACO_GUTTER_OPTIONS,
                      fontFamily: CODE_FONT_FAMILY,
                      fontSize: 13,
                      lineHeight: 22,
                      tabSize: 2,
                      padding: { top: 12, bottom: 12 },
                      unicodeHighlight: {
                        ambiguousCharacters: false,
                        invisibleCharacters: false,
                      },
                      scrollBeyondLastLine: false,
                      scrollbar: { alwaysConsumeMouseWheel: false },
                      automaticLayout: true,
                    }}
                  />
                ) : (
                  <div style={{ padding: 20 }}>
                    <Text type="danger" style={{ fontSize: 13 }}>
                      {playgroundResult.error}
                    </Text>
                  </div>
                )
              ) : (
                <div
                  style={{
                    padding: "12px 20px",
                    fontFamily: CODE_FONT_FAMILY,
                    fontSize: 12,
                    lineHeight: "22px",
                  }}
                >
                  {playgroundResult.logs.map((entry, idx) => {
                    const levelStyle = (
                      {
                        error: { color: token.colorError, tag: "error" },
                        warn: { color: token.colorWarning, tag: "warning" },
                        success: { color: token.colorSuccess, tag: "success" },
                        info: { color: token.colorText, tag: "blue" },
                      } as const
                    )[entry.level];
                    return (
                      <div
                        key={`${entry.timestamp}-${idx}`}
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 4,
                          paddingBottom: 6,
                          color: levelStyle.color,
                        }}
                      >
                        <div style={{ display: "flex", gap: 10 }}>
                          <span
                            style={{
                              color: token.colorTextQuaternary,
                              flexShrink: 0,
                              fontVariantNumeric: "tabular-nums",
                            }}
                          >
                            [{entry.timestamp}]
                          </span>
                          <Tag
                            color={levelStyle.tag}
                            style={{ marginInlineEnd: 0, flexShrink: 0 }}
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
                              marginLeft: 76,
                              padding: "6px 8px",
                              background: token.colorFillQuaternary,
                              borderRadius: token.borderRadiusSM,
                              overflowX: "auto",
                              fontSize: 11,
                              color: token.colorText,
                            }}
                          >
                            {JSON.stringify(entry.data, null, 2)}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              )
            ) : (
              <div
                style={{
                  flex: 1,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={t("playbooks.detail.playgroundEmpty")}
                />
              </div>
            )}
          </div>
        </div>
      </Drawer>

      <PlaybookAppCredentialsDrawer
        open={appGrantsOpen}
        playbookId={pb.id}
        canWrite={canWriteAppCredentials}
        onClose={() => setAppGrantsOpen(false)}
      />
    </PageContainer>
  );
}
