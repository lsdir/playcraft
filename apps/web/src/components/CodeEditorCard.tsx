import {
  CheckCircleFilled,
  CheckCircleOutlined,
  CheckOutlined,
  CloseCircleFilled,
  CloseOutlined,
  ExclamationCircleFilled,
  FullscreenExitOutlined,
  FullscreenOutlined,
  LoadingOutlined,
  PlayCircleOutlined,
} from "@ant-design/icons";
import Editor, { type OnMount } from "@monaco-editor/react";
import type {
  AdmissionGateStep,
  ModelRef,
  PlaybookReference,
} from "@pc/shared";
import {
  Button,
  Card,
  Space,
  Spin,
  Steps,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useEffect, useRef, useState } from "react";
import type {
  CodeTestCaseRunResult,
  CodeVerificationResult,
} from "../api/playbooks.ts";
import { useI18n } from "../preferences/I18nContext.tsx";
import { useThemeMode } from "../preferences/ThemeContext.tsx";
import type { MessageKey } from "../preferences/messages.ts";
import type { DiffHunk } from "../utils/lineDiff.ts";
import {
  CODE_FONT_FAMILY,
  MONACO_GUTTER_OPTIONS,
  getPlaycraftMonacoTheme,
  registerPlaycraftMonacoThemes,
} from "../utils/monacoTheme.ts";
import { AiSparkleIcon } from "./AiSparkleIcon.tsx";
import { ModelSelector } from "./ModelSelector.tsx";
import { SopDiffReview } from "./SopDiffReview.tsx";

const { Text } = Typography;

const DEFAULT_CONSOLE_HEIGHT = 290;
const MIN_CONSOLE_HEIGHT = 160;

function CodeTagIcon({
  size = 14,
  color,
}: {
  size?: number;
  color?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      style={{ display: "block", color }}
    >
      <path
        d="M5.5 4.25 1.75 8l3.75 3.75M10.5 4.25 14.25 8l-3.75 3.75M9.25 2.75l-2.5 10.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export interface CodeFloatingSelection {
  top: number;
  left: number;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  text: string;
}

export interface CodeEditorCardProps {
  code: string;
  references: PlaybookReference[];
  canWrite: boolean;
  verifying: boolean;
  generating: boolean;
  aiFixing: boolean;
  aiSidebarOpen: boolean;
  gateSteps: AdmissionGateStep[] | null;
  gateDone: boolean;
  verificationResult: CodeVerificationResult | null;
  verificationStale: boolean;
  pendingDiff: { original: string; modified: string } | null;
  floatingAction: CodeFloatingSelection | null;
  executeModel?: ModelRef;
  onExecuteModelChange?: (next: ModelRef | undefined) => void;
  onChangeCode: (next: string) => void;
  onEditorMount: OnMount;
  onAddSelectionToChat: () => void;
  onAcceptDiffHunk: (hunk: DiffHunk) => void;
  onRejectDiffHunk: (hunk: DiffHunk) => void;
  onAcceptAllDiff: () => void;
  onDiscardAllDiff: () => void;
  onRunVerify: () => void;
  onAiFix: () => void;
  onOpenAiSidebar: () => void;
  onDismissGate: () => void;
  onDismissVerification: () => void;
}

type ConsoleTab = "results" | "logs";

export function CodeEditorCard({
  code,
  references,
  canWrite,
  verifying,
  generating,
  aiFixing,
  aiSidebarOpen,
  gateSteps,
  gateDone,
  verificationResult,
  verificationStale,
  pendingDiff,
  floatingAction,
  executeModel,
  onExecuteModelChange,
  onChangeCode,
  onEditorMount,
  onAddSelectionToChat,
  onAcceptDiffHunk,
  onRejectDiffHunk,
  onAcceptAllDiff,
  onDiscardAllDiff,
  onRunVerify,
  onAiFix,
  onOpenAiSidebar,
  onDismissGate,
  onDismissVerification,
}: CodeEditorCardProps) {
  const { t } = useI18n();
  const { mode } = useThemeMode();
  const { token } = theme.useToken();
  const monacoTheme = getPlaycraftMonacoTheme(mode);

  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const [consoleHeight, setConsoleHeight] = useState(DEFAULT_CONSOLE_HEIGHT);
  const [consoleMaximized, setConsoleMaximized] = useState(false);
  const [draggingConsole, setDraggingConsole] = useState(false);
  const [hoveringSplitter, setHoveringSplitter] = useState(false);
  const [activeTab, setActiveTab] = useState<ConsoleTab>("results");
  const [expandedCaseId, setExpandedCaseId] = useState<string | null>(null);

  const consoleVisible = verifying || Boolean(verificationResult);

  // Switch to the most relevant tab and auto-expand the first failing case when results arrive
  useEffect(() => {
    if (!verificationResult) {
      setConsoleMaximized(false);
      setExpandedCaseId(null);
      return;
    }
    if (
      !verificationResult.staticCheck.ok ||
      verificationResult.testResults.length === 0
    ) {
      setActiveTab("logs");
      setExpandedCaseId(null);
      return;
    }
    setActiveTab("results");
    const firstFailed = verificationResult.testResults.find((r) => !r.passed);
    setExpandedCaseId(firstFailed ? firstFailed.id : null);
  }, [verificationResult]);

  const startConsoleResize = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = consoleHeight;
    const containerH = splitContainerRef.current?.clientHeight ?? 620;
    const maxH = Math.max(MIN_CONSOLE_HEIGHT, Math.round(containerH * 0.78));

    setDraggingConsole(true);
    setConsoleMaximized(false);
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";

    const handleMove = (moveEvent: MouseEvent) => {
      const delta = startY - moveEvent.clientY;
      const next = Math.round(
        Math.min(maxH, Math.max(MIN_CONSOLE_HEIGHT, startH + delta)),
      );
      setConsoleHeight(next);
    };

    const handleUp = () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setDraggingConsole(false);
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  };

  const passedCount =
    verificationResult?.testResults.filter((r) => r.passed).length ?? 0;
  const totalCount = verificationResult?.testResults.length ?? 0;

  const resultColumns: ColumnsType<CodeTestCaseRunResult> = [
    {
      title: t("playbooks.verify.colStatus"),
      dataIndex: "passed",
      width: 68,
      render: (passed: boolean) =>
        passed ? (
          <CheckCircleFilled
            style={{ color: token.colorSuccess, fontSize: 14 }}
          />
        ) : (
          <CloseCircleFilled
            style={{ color: token.colorError, fontSize: 14 }}
          />
        ),
    },
    {
      title: t("playbooks.tests.col.name"),
      dataIndex: "name",
      width: 220,
      ellipsis: true,
      render: (name: string, record) => (
        <Space size={6}>
          <Text style={{ fontSize: 12.5 }}>{name}</Text>
          {record.error && (
            <Text type="danger" style={{ fontSize: 12 }}>
              {record.error}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: t("playbooks.verify.expectedOutput"),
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
      title: t("playbooks.verify.actualOutput"),
      dataIndex: "actualOutput",
      ellipsis: true,
      render: (val: Record<string, unknown> | undefined, record) => (
        <Text
          ellipsis
          style={{
            fontSize: 12,
            fontFamily: CODE_FONT_FAMILY,
            color: record.passed ? token.colorTextSecondary : token.colorError,
          }}
        >
          {JSON.stringify(val ?? null)}
        </Text>
      ),
    },
    {
      title: t("playbooks.verify.colDuration"),
      dataIndex: "durationMs",
      width: 84,
      render: (ms: number) => (
        <Text
          type="secondary"
          style={{ fontSize: 12, fontVariantNumeric: "tabular-nums" }}
        >
          {ms} ms
        </Text>
      ),
    },
  ];

  const renderTabButton = (
    tabKey: ConsoleTab,
    label: string,
    badge?: React.ReactNode,
  ) => {
    const active = activeTab === tabKey;
    return (
      <button
        type="button"
        onClick={() => setActiveTab(tabKey)}
        style={{
          height: 36,
          padding: "0 12px",
          border: "none",
          borderBottom: `2px solid ${active ? token.colorPrimary : "transparent"}`,
          background: "transparent",
          color: active ? token.colorText : token.colorTextSecondary,
          fontSize: 12.5,
          fontWeight: active ? 500 : 400,
          cursor: "pointer",
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          transition: "color 0.15s ease, border-color 0.15s ease",
        }}
      >
        <span>{label}</span>
        {badge}
      </button>
    );
  };

  return (
    <Card
      title={
        <Space size={6}>
          <CodeTagIcon size={14} color={token.colorTextSecondary} />
          <span>{t("playbooks.step.code")}</span>
        </Space>
      }
      extra={
        pendingDiff ? (
          <Space size={8}>
            <Button size="small" onClick={onDiscardAllDiff}>
              {t("playbooks.sop.diffDiscard")}
            </Button>
            <Button
              size="small"
              type="primary"
              icon={<CheckOutlined />}
              onClick={onAcceptAllDiff}
            >
              {t("playbooks.sop.diffApply")}
            </Button>
          </Space>
        ) : (
          <Space size={6}>
            {canWrite && onExecuteModelChange && (
              <ModelSelector
                modelType="chat"
                value={executeModel}
                onChange={onExecuteModelChange}
                placeholder={t("playbooks.settings.inheritDefault")}
                style={{ width: 180 }}
                size="small"
              />
            )}
            {canWrite && (
              <Tooltip title={t("playbooks.verify.tooltip")}>
                <Button
                  type="text"
                  size="small"
                  aria-label={t("playbooks.verify.tooltip")}
                  icon={<PlayCircleOutlined />}
                  loading={verifying}
                  disabled={generating}
                  onClick={onRunVerify}
                />
              </Tooltip>
            )}
            {!aiSidebarOpen && (
              <Tooltip title={t("playbooks.sop.aiSidebarTitle")}>
                <Button
                  type="text"
                  size="small"
                  aria-label={t("playbooks.sop.aiSidebarTitle")}
                  icon={<AiSparkleIcon size={16} tone="gradient" />}
                  onClick={onOpenAiSidebar}
                />
              </Tooltip>
            )}
          </Space>
        )
      }
      style={{
        flex: 1,
        minWidth: 0,
        height: "100%",
        borderRadius: token.borderRadiusLG,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
      styles={{
        header: {
          minHeight: 48,
          padding: "0 20px",
          flexShrink: 0,
          marginBottom: 0,
        },
        body: {
          padding: 0,
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        },
      }}
    >
      {/* Referenced playbooks strip */}
      {references.length > 0 && (
        <div
          style={{
            padding: "8px 20px",
            background: token.colorFillAlter,
            borderBottom: `1px solid ${token.colorBorderSecondary}`,
            flexShrink: 0,
          }}
        >
          <Space wrap size={[6, 6]}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {t("playbooks.refs.label")}:
            </Text>
            {references.map((ref) => (
              <Tag
                key={ref.code}
                color="geekblue"
                style={{ marginInlineEnd: 0 }}
              >
                {ref.code}@v{ref.versionNumber}
              </Tag>
            ))}
          </Space>
        </div>
      )}

      {/* Vertical split container: Top = Code Editor, Bottom = DataWorks-style Verification Console */}
      <div
        ref={splitContainerRef}
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* Top pane: Code Editor or Per-Hunk Diff */}
        <div
          style={{
            position: "relative",
            flex: consoleVisible && consoleMaximized ? 0 : 1,
            height: consoleVisible && consoleMaximized ? 0 : undefined,
            minHeight: 0,
            overflow: "hidden",
          }}
        >
          {pendingDiff ? (
            <SopDiffReview
              original={pendingDiff.original}
              modified={pendingDiff.modified}
              height="100%"
              fontFamily={CODE_FONT_FAMILY}
              onAcceptHunk={onAcceptDiffHunk}
              onRejectHunk={onRejectDiffHunk}
            />
          ) : (
            <>
              <Editor
                height="100%"
                language="typescript"
                theme={monacoTheme}
                beforeMount={registerPlaycraftMonacoThemes}
                onMount={onEditorMount}
                value={code}
                onChange={(val) => onChangeCode(val ?? "")}
                options={{
                  readOnly: !canWrite || generating,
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

              {canWrite && !generating && floatingAction && (
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onAddSelectionToChat();
                  }}
                  style={{
                    position: "absolute",
                    top: floatingAction.top,
                    left: floatingAction.left,
                    zIndex: 20,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "4px 10px",
                    borderRadius: 6,
                    border: `1px solid ${token.colorBorderSecondary}`,
                    background: token.colorBgElevated,
                    color: token.colorText,
                    fontSize: 12,
                    fontWeight: 500,
                    lineHeight: "18px",
                    cursor: "pointer",
                    boxShadow: token.boxShadowSecondary,
                    whiteSpace: "nowrap",
                  }}
                >
                  <AiSparkleIcon size={13} tone="gradient" />
                  <span>{t("playbooks.sop.addToChat")}</span>
                </button>
              )}

              {generating && (
                <div
                  style={{
                    position: "absolute",
                    inset: 0,
                    background:
                      mode === "dark"
                        ? "rgba(20, 22, 25, 0.55)"
                        : "rgba(255, 255, 255, 0.65)",
                    backdropFilter: "blur(1px)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    zIndex: 10,
                  }}
                >
                  <Space size={10}>
                    <Spin size="small" />
                    <Text type="secondary" style={{ fontSize: 13 }}>
                      {t("playbooks.gate.running")}
                    </Text>
                  </Space>
                </div>
              )}
            </>
          )}
        </div>

        {/* Bottom pane: DataWorks-style resizable verification console */}
        {consoleVisible && (
          <div
            style={{
              height: consoleMaximized ? "100%" : consoleHeight,
              flexShrink: 0,
              display: "flex",
              flexDirection: "column",
              background: token.colorBgContainer,
              borderTop: consoleMaximized
                ? undefined
                : `1px solid ${token.colorBorderSecondary}`,
              transition: draggingConsole
                ? "none"
                : "height 0.22s cubic-bezier(0.22, 1, 0.36, 1)",
              overflow: "hidden",
            }}
          >
            {/* Horizontal resize handle */}
            {!consoleMaximized && (
              <div
                onMouseDown={startConsoleResize}
                onDoubleClick={() => setConsoleHeight(DEFAULT_CONSOLE_HEIGHT)}
                onMouseEnter={() => setHoveringSplitter(true)}
                onMouseLeave={() => setHoveringSplitter(false)}
                style={{
                  height: 8,
                  marginTop: -4,
                  cursor: "row-resize",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  position: "relative",
                  zIndex: 5,
                }}
              >
                <div
                  style={{
                    width: draggingConsole || hoveringSplitter ? 48 : 0,
                    height: 3,
                    borderRadius: 2,
                    background: draggingConsole
                      ? token.colorPrimary
                      : token.colorBorder,
                    opacity: draggingConsole || hoveringSplitter ? 1 : 0,
                    transition:
                      "width 0.16s ease, opacity 0.16s ease, background-color 0.16s ease",
                  }}
                />
              </div>
            )}

            {/* Console Tab bar + status summary + window controls */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "0 14px 0 8px",
                background: token.colorFillAlter,
                borderBottom: `1px solid ${token.colorBorderSecondary}`,
                flexShrink: 0,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                {renderTabButton(
                  "results",
                  t("playbooks.verify.tabResults"),
                  verificationResult && totalCount > 0 ? (
                    <Tag
                      color={passedCount === totalCount ? "success" : "error"}
                      style={{
                        marginInlineEnd: 0,
                        fontSize: 11,
                        lineHeight: "16px",
                        padding: "0 5px",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {passedCount}/{totalCount}
                    </Tag>
                  ) : null,
                )}
                {renderTabButton(
                  "logs",
                  t("playbooks.verify.tabLogs"),
                  verificationResult && !verificationResult.staticCheck.ok ? (
                    <Tag
                      color="error"
                      style={{
                        marginInlineEnd: 0,
                        fontSize: 11,
                        lineHeight: "16px",
                        padding: "0 5px",
                      }}
                    >
                      {verificationResult.staticCheck.issues.length}
                    </Tag>
                  ) : null,
                )}
              </div>

              <Space size={8}>
                {verifying ? (
                  <Space size={6}>
                    <LoadingOutlined
                      style={{ color: token.colorPrimary, fontSize: 12 }}
                    />
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {t("playbooks.verify.running")}
                    </Text>
                  </Space>
                ) : (
                  verificationResult &&
                  (verificationStale ? (
                    <Space size={6}>
                      <ExclamationCircleFilled
                        style={{ color: token.colorWarning, fontSize: 13 }}
                      />
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {t("playbooks.verify.stale")}
                      </Text>
                      {canWrite && (
                        <Button
                          size="small"
                          icon={<PlayCircleOutlined />}
                          disabled={generating || Boolean(pendingDiff)}
                          onClick={onRunVerify}
                          style={{ marginLeft: 4 }}
                        >
                          {t("playbooks.verify.rerun")}
                        </Button>
                      )}
                    </Space>
                  ) : (
                    <Space size={6}>
                      {verificationResult.ok ? (
                        <CheckCircleFilled
                          style={{ color: token.colorSuccess, fontSize: 13 }}
                        />
                      ) : (
                        <CloseCircleFilled
                          style={{ color: token.colorError, fontSize: 13 }}
                        />
                      )}
                      <Text strong style={{ fontSize: 12 }}>
                        {verificationResult.ok
                          ? t("playbooks.verify.passed")
                          : t("playbooks.verify.failed")}
                      </Text>
                      {verificationResult.totalDurationMs > 0 && (
                        <Text
                          type="secondary"
                          style={{
                            fontSize: 12,
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          · {verificationResult.totalDurationMs} ms
                        </Text>
                      )}
                      {canWrite && !verificationResult.ok && !pendingDiff && (
                        <Button
                          size="small"
                          icon={<AiSparkleIcon size={13} tone="gradient" />}
                          loading={aiFixing}
                          disabled={generating}
                          onClick={onAiFix}
                          style={{ marginLeft: 4 }}
                        >
                          {t("playbooks.verify.aiFix")}
                        </Button>
                      )}
                    </Space>
                  ))
                )}

                <Tooltip
                  title={
                    consoleMaximized
                      ? t("playbooks.verify.restore")
                      : t("playbooks.verify.maximize")
                  }
                >
                  <Button
                    type="text"
                    size="small"
                    icon={
                      consoleMaximized ? (
                        <FullscreenExitOutlined style={{ fontSize: 12 }} />
                      ) : (
                        <FullscreenOutlined style={{ fontSize: 12 }} />
                      )
                    }
                    onClick={() => setConsoleMaximized((v) => !v)}
                  />
                </Tooltip>
                {!verifying && (
                  <Button
                    type="text"
                    size="small"
                    icon={<CloseOutlined style={{ fontSize: 11 }} />}
                    onClick={onDismissVerification}
                  />
                )}
              </Space>
            </div>

            {/* Console content body */}
            <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
              {verifying ? (
                <div
                  style={{
                    height: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Space size={10}>
                    <Spin size="small" />
                    <Text type="secondary" style={{ fontSize: 13 }}>
                      {t("playbooks.verify.running")}
                    </Text>
                  </Space>
                </div>
              ) : activeTab === "results" ? (
                totalCount === 0 ? (
                  <div
                    style={{
                      padding: "28px 20px",
                      textAlign: "center",
                    }}
                  >
                    <Text type="secondary" style={{ fontSize: 13 }}>
                      {t("playbooks.verify.noTests")}
                    </Text>
                  </div>
                ) : (
                  <Table<CodeTestCaseRunResult>
                    rowKey="id"
                    size="small"
                    pagination={false}
                    tableLayout="fixed"
                    dataSource={verificationResult?.testResults ?? []}
                    columns={resultColumns}
                    onRow={(record) => ({
                      style: { cursor: "pointer" },
                      onClick: () =>
                        setExpandedCaseId((prev) =>
                          prev === record.id ? null : record.id,
                        ),
                    })}
                    expandable={{
                      showExpandColumn: false,
                      expandedRowKeys: expandedCaseId ? [expandedCaseId] : [],
                      expandedRowRender: (item) => (
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "1fr 1fr",
                            margin: "-8px -8px",
                            background: token.colorFillAlter,
                          }}
                        >
                          <div
                            style={{
                              minWidth: 0,
                              padding: "10px 16px",
                              borderRight: `1px solid ${token.colorBorderSecondary}`,
                            }}
                          >
                            <Text
                              type="secondary"
                              style={{
                                fontSize: 11,
                                display: "block",
                                marginBottom: 6,
                              }}
                            >
                              {t("playbooks.verify.expectedOutput")}
                            </Text>
                            <pre
                              style={{
                                margin: 0,
                                fontSize: 12,
                                lineHeight: 1.6,
                                fontFamily: CODE_FONT_FAMILY,
                                whiteSpace: "pre-wrap",
                                wordBreak: "break-word",
                              }}
                            >
                              {JSON.stringify(item.expectedOutput, null, 2)}
                            </pre>
                          </div>
                          <div style={{ minWidth: 0, padding: "10px 16px" }}>
                            <Text
                              type="secondary"
                              style={{
                                fontSize: 11,
                                display: "block",
                                marginBottom: 6,
                              }}
                            >
                              {t("playbooks.verify.actualOutput")}
                            </Text>
                            <pre
                              style={{
                                margin: 0,
                                fontSize: 12,
                                lineHeight: 1.6,
                                fontFamily: CODE_FONT_FAMILY,
                                whiteSpace: "pre-wrap",
                                wordBreak: "break-word",
                                color: item.passed
                                  ? token.colorText
                                  : token.colorError,
                              }}
                            >
                              {JSON.stringify(
                                item.actualOutput ?? null,
                                null,
                                2,
                              )}
                            </pre>
                          </div>
                        </div>
                      ),
                    }}
                  />
                )
              ) : (
                <div
                  style={{
                    padding: "12px 18px",
                    fontFamily: CODE_FONT_FAMILY,
                    fontSize: 12,
                    lineHeight: "22px",
                  }}
                >
                  {verificationResult?.logs.map((entry, idx) => (
                    <div
                      key={`${entry.timestamp}-${idx}`}
                      style={{
                        display: "flex",
                        gap: 12,
                        color:
                          entry.level === "error"
                            ? token.colorError
                            : entry.level === "success"
                              ? token.colorSuccess
                              : token.colorText,
                      }}
                    >
                      <span
                        style={{
                          color: token.colorTextQuaternary,
                          flexShrink: 0,
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        [{entry.timestamp}]
                      </span>
                      <span style={{ wordBreak: "break-word" }}>
                        {entry.message}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
