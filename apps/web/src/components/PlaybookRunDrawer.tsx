import {
  CheckCircleFilled,
  CloseCircleFilled,
  DownOutlined,
  PlayCircleOutlined,
  UpOutlined,
} from "@ant-design/icons";
import Editor from "@monaco-editor/react";
import {
  type PlaybookExecutionStatus,
  isPlaybookExecutionTerminal,
} from "@pc/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Alert,
  App as AntdApp,
  Button,
  Drawer,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import {
  type ComponentProps,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import {
  type PlaybookInvokePreviewResult,
  cancelPlaybookExecutionByPlaybook,
  executionDetailToPreviewResult,
  fetchPlaybookDetail,
  fetchPlaybookExecutionByPlaybook,
  submitPlaybookInvocationRemote,
} from "../api/playbooks.ts";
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
import { PlaygroundInputForm } from "./PlaygroundInputForm.tsx";
import { SchemaViewIcon } from "./SchemaPanelCard.tsx";

const { Text } = Typography;

type MonacoEditorOptions = NonNullable<
  ComponentProps<typeof Editor>["options"]
>;

const JSON_EDITOR_OPTIONS: MonacoEditorOptions = {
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
};

const READONLY_JSON_EDITOR_OPTIONS: MonacoEditorOptions = {
  ...JSON_EDITOR_OPTIONS,
  readOnly: true,
};

function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // invalid JSON
  }
  return null;
}

export interface PlaybookRunDrawerProps {
  readonly open: boolean;
  readonly playbookId: string | null;
  readonly title?: string;
  readonly inputSchema?: Record<string, unknown>;
  readonly initialInput?: Record<string, unknown> | null;
  readonly onClose: () => void;
}

export function PlaybookRunDrawer({
  open,
  playbookId,
  title,
  inputSchema,
  initialInput,
  onClose,
}: PlaybookRunDrawerProps) {
  const { t } = useI18n();
  const { mode } = useThemeMode();
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();
  const monacoTheme = getPlaycraftMonacoTheme(mode);

  const [inputMode, setInputMode] = useState<"form" | "json">("form");
  const [inputText, setInputText] = useState("{}");
  const [result, setResult] = useState<PlaybookInvokePreviewResult | null>(
    null,
  );
  const [outputTab, setOutputTab] = useState<"output" | "logs">("output");
  const [outputOpen, setOutputOpen] = useState(false);
  // Track open/target session so in-flight invocations or polling from a previous
  // playbook or closed drawer never overwrite state or keep the Run button spinning.
  const sessionRef = useRef(0);
  const [inFlight, setInFlight] = useState<{
    sessionId: number;
    playbookId: string;
  } | null>(null);
  const [activeExecution, setActiveExecution] = useState<{
    sessionId: number;
    playbookId: string;
    id: string;
    traceId: string;
    status: PlaybookExecutionStatus;
  } | null>(null);

  const needsDetailFetch = open && Boolean(playbookId) && !inputSchema;
  const detailQuery = useQuery({
    queryKey: ["playbook-detail", playbookId],
    queryFn: () => fetchPlaybookDetail(playbookId ?? ""),
    enabled: needsDetailFetch,
  });

  const resolvedSchema = useMemo(() => {
    if (inputSchema) return inputSchema;
    const detail = detailQuery.data;
    if (!detail) return {};
    const activeVersion = detail.activeVersionId
      ? detail.versions.find((v) => v.id === detail.activeVersionId)
      : null;
    return activeVersion?.design.inputSchema ?? detail.design.inputSchema ?? {};
  }, [inputSchema, detailQuery.data]);

  const resolvedDefaultInput = useMemo(() => {
    if (initialInput) return initialInput;
    const detail = detailQuery.data;
    if (detail?.test.cases[0]?.input) return detail.test.cases[0].input;
    return buildSampleFromJsonSchema(resolvedSchema);
  }, [initialInput, detailQuery.data, resolvedSchema]);

  useEffect(() => {
    void open;
    void playbookId;
    void initialInput;
    sessionRef.current += 1;
    setInFlight(null);
    setActiveExecution(null);
    setResult(null);
    setOutputOpen(false);
    setOutputTab("output");
  }, [open, playbookId, initialInput]);

  useEffect(() => {
    if (!open || !playbookId) return;
    if (needsDetailFetch && (detailQuery.isLoading || detailQuery.isError)) {
      return;
    }
    setInputText(JSON.stringify(resolvedDefaultInput, null, 2));
  }, [
    open,
    playbookId,
    needsDetailFetch,
    detailQuery.isLoading,
    detailQuery.isError,
    resolvedDefaultInput,
  ]);

  const activeExecId = activeExecution?.id;
  const activeExecPlaybookId = activeExecution?.playbookId;
  const activeExecSessionId = activeExecution?.sessionId;

  useEffect(() => {
    if (!open || !activeExecId || !activeExecPlaybookId) return;
    const sessionId = activeExecSessionId;

    let cancelled = false;
    const poll = async () => {
      try {
        const detail = await fetchPlaybookExecutionByPlaybook(
          activeExecPlaybookId,
          activeExecId,
        );
        if (cancelled || sessionId !== sessionRef.current) return;
        if (isPlaybookExecutionTerminal(detail.status)) {
          const preview = executionDetailToPreviewResult(detail);
          setResult(preview);
          setOutputTab(preview.ok ? "output" : "logs");
          setOutputOpen(true);
          setActiveExecution(null);
        } else {
          setActiveExecution((prev) =>
            prev && prev.id === detail.id
              ? { ...prev, status: detail.status }
              : prev,
          );
        }
      } catch (error) {
        if (cancelled || sessionId !== sessionRef.current) return;
        message.error(
          resolveApiErrorMessage(error, t, "executions.msg.loadDetailFailed"),
        );
        setActiveExecution(null);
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
  }, [
    open,
    activeExecId,
    activeExecPlaybookId,
    activeExecSessionId,
    message,
    t,
  ]);

  const invokeMutation = useMutation({
    mutationFn: async (sessionId: number) => {
      if (!playbookId) throw new Error("Missing playbook");
      const parsed = parseJsonObject(inputText);
      if (!parsed) {
        throw new Error("__INVALID_JSON__");
      }
      const accepted = await submitPlaybookInvocationRemote(playbookId, parsed);
      return { accepted, sessionId, targetPlaybookId: playbookId };
    },
    onMutate(sessionId) {
      if (playbookId) {
        setInFlight({ sessionId, playbookId });
      }
    },
    onSuccess({ accepted, sessionId, targetPlaybookId }) {
      if (sessionId !== sessionRef.current) return;
      setInFlight(null);
      setResult(null);
      setOutputOpen(false);
      setActiveExecution({
        sessionId,
        playbookId: targetPlaybookId,
        id: accepted.executionId,
        traceId: accepted.traceId,
        status: accepted.status,
      });
    },
    onError(error, sessionId) {
      if (sessionId !== sessionRef.current) return;
      setInFlight(null);
      if (error instanceof Error && error.message === "__INVALID_JSON__") {
        message.error(t("playbooks.detail.playgroundInvalidJson"));
        return;
      }
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.msg.saveFailed"),
      );
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async (target: {
      playbookId: string;
      executionId: string;
      sessionId: number;
    }) => {
      const detail = await cancelPlaybookExecutionByPlaybook(
        target.playbookId,
        target.executionId,
      );
      return { detail, sessionId: target.sessionId };
    },
    onSuccess({ detail, sessionId }) {
      if (sessionId !== sessionRef.current) return;
      if (isPlaybookExecutionTerminal(detail.status)) {
        const preview = executionDetailToPreviewResult(detail);
        setResult(preview);
        setOutputTab(preview.ok ? "output" : "logs");
        setOutputOpen(true);
        setActiveExecution(null);
      } else {
        setActiveExecution((prev) =>
          prev && prev.id === detail.id
            ? { ...prev, status: detail.status }
            : prev,
        );
      }
      message.success(t("executions.msg.cancelSuccess"));
    },
    onError(error, target) {
      if (target.sessionId !== sessionRef.current) return;
      message.error(
        resolveApiErrorMessage(error, t, "executions.msg.cancelFailed"),
      );
    },
  });

  const currentExecution =
    open &&
    activeExecution &&
    activeExecution.playbookId === playbookId &&
    activeExecution.sessionId === sessionRef.current
      ? activeExecution
      : null;

  const isRunning = Boolean(
    currentExecution ||
      (open &&
        inFlight &&
        inFlight.playbookId === playbookId &&
        inFlight.sessionId === sessionRef.current &&
        invokeMutation.isPending),
  );

  const parsedFormValue = useMemo(
    () => parseJsonObject(inputText) ?? {},
    [inputText],
  );

  const inputModeToggleLabel =
    inputMode === "form" ? "JSON" : t("playbooks.detail.inputModeForm");

  const logLevelStyles = {
    error: { color: token.colorError, tag: "error" },
    warn: { color: token.colorWarning, tag: "warning" },
    success: { color: token.colorSuccess, tag: "success" },
    info: { color: token.colorText, tag: "blue" },
  } as const;

  return (
    <Drawer
      title={
        title
          ? `${t("playbooks.detail.debug")} · ${title}`
          : t("playbooks.detail.debug")
      }
      open={open}
      width={620}
      onClose={onClose}
      styles={{
        body: {
          padding: 0,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        },
      }}
    >
      {needsDetailFetch && detailQuery.isLoading ? (
        <div
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Spin />
        </div>
      ) : needsDetailFetch && detailQuery.isError ? (
        <div style={{ padding: 20 }}>
          <Alert
            type="error"
            showIcon
            message={resolveApiErrorMessage(
              detailQuery.error,
              t,
              "playbooks.msg.loadFailed",
            )}
            action={
              <Button size="small" onClick={() => void detailQuery.refetch()}>
                {t("agentBuild.action.retry")}
              </Button>
            }
          />
        </div>
      ) : (
        <>
          {/* Parameters Section */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              flex: 1,
              minHeight: 0,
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
                flexShrink: 0,
              }}
            >
              <Text strong style={{ fontSize: 13 }}>
                {t("connectors.test.inputTitle")}
              </Text>
              <Space size={8}>
                {currentExecution && (
                  <>
                    <Tag color="processing" style={{ marginInlineEnd: 0 }}>
                      {t(
                        `executions.status.${currentExecution.status}` as MessageKey,
                      )}
                    </Tag>
                    {currentExecution.status !== "cancelling" && (
                      <Button
                        size="small"
                        danger
                        loading={cancelMutation.isPending}
                        onClick={() =>
                          cancelMutation.mutate({
                            playbookId: currentExecution.playbookId,
                            executionId: currentExecution.id,
                            sessionId: currentExecution.sessionId,
                          })
                        }
                      >
                        {t("executions.action.cancel")}
                      </Button>
                    )}
                  </>
                )}
                <Tooltip title={inputModeToggleLabel}>
                  <Button
                    type="text"
                    size="small"
                    aria-label={inputModeToggleLabel}
                    icon={
                      <SchemaViewIcon
                        mode={inputMode === "form" ? "json" : "visual"}
                      />
                    }
                    onClick={() =>
                      setInputMode((prev) =>
                        prev === "form" ? "json" : "form",
                      )
                    }
                  />
                </Tooltip>
                <Button
                  size="small"
                  type="primary"
                  icon={<PlayCircleOutlined />}
                  loading={isRunning}
                  onClick={() => invokeMutation.mutate(sessionRef.current)}
                >
                  {t("playbooks.detail.playgroundRun")}
                </Button>
              </Space>
            </div>
            <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
              {inputMode === "form" ? (
                <PlaygroundInputForm
                  schema={resolvedSchema}
                  value={parsedFormValue}
                  onChange={(nextObj) =>
                    setInputText(JSON.stringify(nextObj, null, 2))
                  }
                />
              ) : (
                <Editor
                  height="100%"
                  language="json"
                  theme={monacoTheme}
                  beforeMount={registerPlaycraftMonacoThemes}
                  value={inputText}
                  onChange={(val) => setInputText(val ?? "")}
                  options={JSON_EDITOR_OPTIONS}
                />
              )}
            </div>
          </div>

          {/* Output & Logs Section — shown after running, collapsible to bottom */}
          {result && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                flexShrink: 0,
                height: outputOpen ? "48%" : 41,
                borderTop: `1px solid ${token.colorBorderSecondary}`,
                background: token.colorBgContainer,
                transition: "height 0.24s cubic-bezier(0.22, 1, 0.36, 1)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "0 12px 0 12px",
                  height: 40,
                  flexShrink: 0,
                  background: token.colorFillAlter,
                  borderBottom: outputOpen
                    ? `1px solid ${token.colorBorderSecondary}`
                    : "none",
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
                    const active = outputTab === tab.key;
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => {
                          setOutputTab(tab.key);
                          setOutputOpen(true);
                        }}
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
                          transition:
                            "color 0.15s ease, border-color 0.15s ease",
                        }}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
                <Space size={8}>
                  {result.traceId && (
                    <Text
                      type="secondary"
                      code
                      copyable={{ text: result.traceId }}
                      style={{ fontSize: 11.5 }}
                    >
                      {t("executions.drawer.traceId")}: {result.traceId}
                    </Text>
                  )}
                  {result.ok ? (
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
                    {result.durationMs} ms
                  </Text>
                  <Button
                    type="text"
                    size="small"
                    icon={outputOpen ? <DownOutlined /> : <UpOutlined />}
                    aria-label={
                      outputOpen
                        ? t("connectors.test.collapseOutput")
                        : t("connectors.test.expandOutput")
                    }
                    onClick={() => setOutputOpen((prev) => !prev)}
                  />
                </Space>
              </div>
              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  display: "flex",
                  flexDirection: "column",
                  overflowY: "auto",
                  opacity: outputOpen ? 1 : 0,
                  transition: "opacity 0.18s ease",
                }}
              >
                {outputTab === "output" ? (
                  result.ok ? (
                    <Editor
                      height="100%"
                      language="json"
                      theme={monacoTheme}
                      beforeMount={registerPlaycraftMonacoThemes}
                      value={JSON.stringify(result.output ?? {}, null, 2)}
                      options={READONLY_JSON_EDITOR_OPTIONS}
                    />
                  ) : (
                    <div style={{ padding: 20 }}>
                      <Text type="danger" style={{ fontSize: 13 }}>
                        {result.error}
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
                    {result.logs.map((entry, idx) => {
                      const levelStyle = logLevelStyles[entry.level];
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
                )}
              </div>
            </div>
          )}
        </>
      )}
    </Drawer>
  );
}
