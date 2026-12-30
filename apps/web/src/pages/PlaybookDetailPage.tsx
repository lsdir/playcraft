import {
  CheckCircleOutlined,
  CopyOutlined,
  DownOutlined,
  EditOutlined,
  ExperimentOutlined,
  FileSearchOutlined,
  FileTextOutlined,
  HistoryOutlined,
  MoreOutlined,
  PlayCircleOutlined,
  StopOutlined,
  UnorderedListOutlined,
} from "@ant-design/icons";
import { PageContainer } from "@ant-design/pro-components";
import Editor from "@monaco-editor/react";
import type { PlaybookStatus, PlaybookTestCase } from "@pc/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Card,
  Drawer,
  Dropdown,
  Empty,
  type MenuProps,
  Result,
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
import { fetchPlaybookDetail, togglePlaybookStatus } from "../api/playbooks.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { PlaybookIconAvatar } from "../components/PlaybookIconPicker.tsx";
import { PlaybookRunDrawer } from "../components/PlaybookRunDrawer.tsx";
import { SopMarkdownPreview } from "../components/SopMarkdownPreview.tsx";
import { SopOutlinePane } from "../components/SopOutlinePane.tsx";
import { VersionTimeline } from "../components/VersionTimeline.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import { useThemeMode } from "../preferences/ThemeContext.tsx";
import type { MessageKey } from "../preferences/messages.ts";
import { extractMarkdownOutline } from "../utils/markdownOutline.ts";
import {
  CODE_FONT_FAMILY,
  MONACO_GUTTER_OPTIONS,
  getPlaycraftMonacoTheme,
  registerPlaycraftMonacoThemes,
} from "../utils/monacoTheme.ts";
import { parseEnumParam, withTenantQuery } from "../utils/urlQuery.ts";
import { ReadonlyDependenciesCards } from "./playbook-detail/ReadonlyDependenciesCards.tsx";
import {
  CodeTagIcon,
  ReadonlySchemaSection,
  SchemaIcon,
} from "./playbook-detail/ReadonlySchemaSection.tsx";

const { Paragraph, Text, Title } = Typography;

const TAB_KEYS = ["sop", "spec", "code"] as const;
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

  const canWrite = hasPermission("playbook:write");
  const canReadExecutions = hasPermission("playbook_execution:read");
  const activeTenantCode = user?.currentTenant?.code ?? "";
  const monacoTheme = getPlaycraftMonacoTheme(mode);

  const rawTab = searchParams.get("tab");
  const activeTab: DetailTabKey = parseEnumParam(rawTab, TAB_KEYS) ?? "sop";

  const setActiveTab = (nextTab: DetailTabKey) => {
    const next = new URLSearchParams(searchParams);
    if (nextTab === "sop") {
      next.delete("tab");
    } else {
      next.set("tab", nextTab);
    }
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
  const [debugInitialInput, setDebugInitialInput] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [expandedTestId, setExpandedTestId] = useState<string | null>(null);
  const [hoveredTab, setHoveredTab] = useState<DetailTabKey | null>(null);
  const [outlineOpen, setOutlineOpen] = useState(true);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const [scrollToLine, setScrollToLine] = useState<{
    line: number;
    seq: number;
  } | null>(null);

  useEffect(() => {
    if (!pb) return;
    // Draft-only playbooks have no detail view; redirect directly to editor
    if (!pb.publishedVersionId) {
      navigate(
        withTenantQuery(
          `/workspace/playbooks/edit?id=${encodeURIComponent(pb.id)}&step=sop`,
          activeTenantCode,
        ),
        { replace: true },
      );
      return;
    }
    setSelectedVersionKey(pb.publishedVersionId);
  }, [pb, navigate, activeTenantCode]);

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

  const inspectedVersion = useMemo(() => {
    if (!pb) return null;
    return selectedVersionKey === "draft"
      ? null
      : (pb.versions.find((v) => v.id === selectedVersionKey) ?? activeVersion);
  }, [pb, selectedVersionKey, activeVersion]);

  const displaySop =
    inspectedVersion?.sop ?? activeVersion?.sop ?? pb?.sop ?? "";
  const sopHeadings = useMemo(
    () => extractMarkdownOutline(displaySop),
    [displaySop],
  );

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
                navigate(
                  withTenantQuery("/workspace/playbooks", activeTenantCode),
                )
              }
            >
              {t("playbooks.title")}
            </Button>
          }
        />
      </PageContainer>
    );
  }

  const displayInputSchema =
    inspectedVersion?.inputSchema ??
    activeVersion?.inputSchema ??
    pb.draftInputSchema;
  const displayOutputSchema =
    inspectedVersion?.outputSchema ??
    activeVersion?.outputSchema ??
    pb.draftOutputSchema;
  const displayConnectors =
    inspectedVersion?.connectors ??
    activeVersion?.connectors ??
    pb.connectors ??
    [];
  const displayPlaybooks =
    inspectedVersion?.playbooks ??
    activeVersion?.playbooks ??
    pb.playbooks ??
    [];
  const displayModels =
    inspectedVersion?.models ?? activeVersion?.models ?? pb.models ?? [];
  const displayTestCases =
    inspectedVersion?.testCases ?? activeVersion?.testCases ?? pb.testCases;
  const inspectedCode = inspectedVersion?.code ?? pb.draftCode;

  const copyText = (value: string) => {
    void navigator.clipboard.writeText(value).then(() => {
      message.success(t("playbooks.detail.copied"));
    });
  };

  const tabs = [
    {
      key: "sop" as const,
      label: t("playbooks.step.sop"),
      icon: <FileTextOutlined style={{ fontSize: 14 }} />,
    },
    {
      key: "spec" as const,
      label: t("playbooks.step.spec"),
      icon: <SchemaIcon size={14} />,
    },
    {
      key: "code" as const,
      label: t("playbooks.step.code"),
      icon: <CodeTagIcon size={14} />,
    },
  ];

  const headerMoreItems: NonNullable<MenuProps["items"]> = [
    {
      key: "versions",
      icon: <HistoryOutlined />,
      label: t("playbooks.detail.historyVersions"),
      onClick: () => setVersionsOpen(true),
    },
    ...(canReadExecutions
      ? [
          {
            key: "executions",
            icon: <FileSearchOutlined />,
            label: t("executions.title"),
            onClick: () =>
              navigate(
                withTenantQuery(
                  `/workspace/executions?playbookId=${encodeURIComponent(pb.id)}`,
                  activeTenantCode,
                ),
              ),
          },
        ]
      : []),
    ...(canWrite && pb.status === "published"
      ? [
          { type: "divider" as const },
          {
            key: "disable",
            icon: <StopOutlined />,
            label: t("playbooks.action.disable"),
            danger: true,
            disabled: toggleStatusMutation.isPending,
            onClick: () => {
              modal.confirm({
                title: t("playbooks.action.disable"),
                content: t("playbooks.confirm.disable", {
                  name: pb.name,
                }),
                okButtonProps: { danger: true },
                onOk: () => toggleStatusMutation.mutateAsync("disabled"),
              });
            },
          },
        ]
      : []),
    ...(canWrite && pb.status === "disabled" && pb.publishedVersionId
      ? [
          { type: "divider" as const },
          {
            key: "enable",
            icon: <CheckCircleOutlined />,
            label: t("playbooks.action.enable"),
            disabled: toggleStatusMutation.isPending,
            onClick: () => toggleStatusMutation.mutate("published"),
          },
        ]
      : []),
  ];

  return (
    <PageContainer title={false}>
      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        {/* Identity Header Card */}
        <Card
          style={{
            borderRadius: token.borderRadiusLG,
            overflow: "hidden",
          }}
          styles={{ body: { padding: "20px 24px" } }}
        >
          <div
            style={{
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
                    <Tooltip title={t("playbooks.detail.historyVersions")}>
                      <button
                        type="button"
                        onClick={() => setVersionsOpen(true)}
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
                          <span>
                            v
                            {inspectedVersion?.versionNumber ??
                              pb.publishedVersionNumber}
                          </span>
                          <DownOutlined style={{ fontSize: 10 }} />
                        </Tag>
                      </button>
                    </Tooltip>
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
                icon={<PlayCircleOutlined />}
                onClick={() => {
                  setDebugInitialInput(null);
                  setDebugOpen(true);
                }}
              >
                {t("playbooks.detail.debug")}
              </Button>
              {canWrite && (
                <Button
                  type="primary"
                  icon={<EditOutlined />}
                  onClick={() =>
                    navigate(
                      withTenantQuery(
                        `/workspace/playbooks/edit?id=${encodeURIComponent(pb.id)}&step=${activeTab}`,
                        activeTenantCode,
                      ),
                    )
                  }
                >
                  {t("playbooks.action.edit")}
                </Button>
              )}
              <Dropdown
                menu={{ items: headerMoreItems }}
                trigger={["click"]}
                placement="bottomRight"
              >
                <Button icon={<MoreOutlined />} aria-label={t("common.more")} />
              </Dropdown>
            </Space>
          </div>
        </Card>

        {/* Independent Full-Width Underline Tab Bar + Active Content */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 16,
          }}
        >
          <div
            role="tablist"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 24,
              paddingTop: 4,
              borderBottom: `1px solid ${token.colorBorderSecondary}`,
            }}
          >
            {tabs.map((tab) => {
              const isActive = activeTab === tab.key;
              const isHovered = hoveredTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onMouseEnter={() => setHoveredTab(tab.key)}
                  onMouseLeave={() =>
                    setHoveredTab((prev) => (prev === tab.key ? null : prev))
                  }
                  onClick={() => setActiveTab(tab.key)}
                  style={{
                    position: "relative",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "4px 4px 12px",
                    marginBottom: -1,
                    border: "none",
                    background: "transparent",
                    color:
                      isActive || isHovered
                        ? token.colorText
                        : token.colorTextSecondary,
                    fontSize: 14,
                    fontWeight: isActive ? 600 : 400,
                    cursor: "pointer",
                    transition: "color 0.16s ease",
                  }}
                >
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      color: isActive ? token.colorPrimary : "inherit",
                      transition: "color 0.16s ease",
                    }}
                  >
                    {tab.icon}
                  </span>
                  <span>{tab.label}</span>
                  {isActive && (
                    <span
                      aria-hidden="true"
                      style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        bottom: 0,
                        height: 2,
                        borderRadius: 999,
                        background: token.colorPrimary,
                      }}
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Tab 1: SOP Specification */}
          {activeTab === "sop" && (
            <div
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 16,
                minWidth: 0,
              }}
            >
              {sopHeadings.length > 0 && outlineOpen && (
                <div
                  style={{
                    position: "sticky",
                    top: 72,
                    height: "calc(100vh - 96px)",
                    flexShrink: 0,
                  }}
                >
                  <SopOutlinePane
                    headings={sopHeadings}
                    activeHeadingId={
                      activeHeadingId ?? sopHeadings[0]?.id ?? null
                    }
                    onSelectHeading={(heading) => {
                      setActiveHeadingId(heading.id);
                      setScrollToLine((prev) => ({
                        line: heading.line,
                        seq: (prev?.seq ?? 0) + 1,
                      }));
                    }}
                    onClose={() => setOutlineOpen(false)}
                  />
                </div>
              )}

              <Card
                title={
                  <Space size={6}>
                    {sopHeadings.length > 0 && !outlineOpen && (
                      <Tooltip title={t("playbooks.sop.outlineTitle")}>
                        <Button
                          type="text"
                          size="small"
                          icon={<UnorderedListOutlined />}
                          aria-label={t("playbooks.sop.outlineTitle")}
                          onClick={() => setOutlineOpen(true)}
                        />
                      </Tooltip>
                    )}
                    <FileTextOutlined
                      style={{ fontSize: 13, color: token.colorTextSecondary }}
                    />
                    <span>{t("playbooks.step.sop")}</span>
                  </Space>
                }
                style={{
                  flex: 1,
                  minWidth: 0,
                  borderRadius: token.borderRadiusLG,
                  overflow: "hidden",
                }}
                styles={{
                  header: {
                    minHeight: 48,
                    padding: "0 20px",
                    marginBottom: 0,
                  },
                  body: { padding: "8px 12px" },
                }}
              >
                <SopMarkdownPreview
                  content={displaySop}
                  scrollToLine={scrollToLine}
                />
              </Card>
            </div>
          )}

          {/* Tab 2: Spec — Schema + Dependencies (Connectors / Sub-playbooks / Models) + Test Suite */}
          {activeTab === "spec" && (
            <Space direction="vertical" size={16} style={{ width: "100%" }}>
              {/* Schema */}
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
                <ReadonlySchemaSection
                  title={t("playbooks.schema.inputTitle")}
                  schema={displayInputSchema}
                />
                <ReadonlySchemaSection
                  title={t("playbooks.schema.outputTitle")}
                  schema={displayOutputSchema}
                  showTopBorder
                />
              </Card>

              {/* Dependencies: Connectors / Sub-playbooks / Models */}
              <ReadonlyDependenciesCards
                connectors={displayConnectors}
                playbooks={displayPlaybooks}
                models={displayModels}
              />

              {/* Test Suite */}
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
                {displayTestCases.length === 0 ? (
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
                    scroll={{ x: "max-content" }}
                    pagination={false}
                    dataSource={displayTestCases}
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
                            style={{
                              fontSize: 12,
                              fontFamily: CODE_FONT_FAMILY,
                            }}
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
                            style={{
                              fontSize: 12,
                              fontFamily: CODE_FONT_FAMILY,
                            }}
                          >
                            {JSON.stringify(val)}
                          </Text>
                        ),
                      },
                      {
                        title: t("playbooks.col.actions"),
                        key: "actions",
                        fixed: "right" as const,
                        width: 88,
                        render: (_: unknown, record: PlaybookTestCase) => (
                          <Tooltip title={t("playbooks.detail.debug")}>
                            <Button
                              type="text"
                              size="small"
                              icon={<PlayCircleOutlined />}
                              onClick={(e) => {
                                e.stopPropagation();
                                setDebugInitialInput(record.input);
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
                              value={JSON.stringify(
                                record.expectedOutput,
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
            </Space>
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
        </div>
      </Space>

      {/* Version History Drawer (applies across SOP, Spec & Code) */}
      <Drawer
        title={t("playbooks.detail.historyVersions")}
        open={versionsOpen}
        width={420}
        onClose={() => setVersionsOpen(false)}
      >
        <VersionTimeline
          items={pb.versions.map((v) => ({
            id: v.id,
            versionNumber: v.versionNumber,
            changelog: v.changelog,
            createdBy: v.createdBy,
            createdAt: v.createdAt,
            isCurrent: v.id === pb.publishedVersionId,
          }))}
          selectedId={selectedVersionKey}
          emptyDescription={t("playbooks.versions.empty")}
          onSelect={(item) => {
            setSelectedVersionKey(item.id);
            setVersionsOpen(false);
          }}
        />
      </Drawer>

      {/* Slide-out Run Drawer */}
      <PlaybookRunDrawer
        open={debugOpen}
        playbookId={pb.id}
        inputSchema={activeVersion?.inputSchema ?? pb.draftInputSchema}
        initialInput={debugInitialInput ?? pb.testCases[0]?.input ?? null}
        onClose={() => setDebugOpen(false)}
      />
    </PageContainer>
  );
}
