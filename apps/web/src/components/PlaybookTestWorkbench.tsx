import {
  CheckCircleFilled,
  CloseCircleFilled,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  ExperimentOutlined,
  LoadingOutlined,
  MinusCircleOutlined,
  PlayCircleOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import Editor, { DiffEditor, type DiffOnMount } from "@monaco-editor/react";
import type { PlaybookTestCase } from "@pc/shared";
import {
  App as AntdApp,
  Button,
  Card,
  Drawer,
  Empty,
  Input,
  Space,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CodeTestCaseRunResult,
  CodeVerificationLogEntry,
  CodeVerificationResult,
} from "../api/playbooks.ts";
import { useI18n } from "../preferences/I18nContext.tsx";
import { useThemeMode } from "../preferences/ThemeContext.tsx";
import { buildSampleFromJsonSchema } from "../utils/jsonSchemaTree.ts";
import {
  CODE_FONT_FAMILY,
  MONACO_GUTTER_OPTIONS,
  getPlaycraftMonacoTheme,
  registerPlaycraftMonacoThemes,
} from "../utils/monacoTheme.ts";
import { AiSparkleIcon } from "./AiSparkleIcon.tsx";

const { Text } = Typography;

const STATIC_CHECK_ITEM_ID = "__static_check__";
const LEFT_WIDTH_STORAGE_KEY = "pc.testWorkbench.leftWidth";
const DEFAULT_LEFT_WIDTH = 272;
const MIN_LEFT_WIDTH = 210;
const MAX_LEFT_WIDTH = 440;

type WorkbenchTab = "compare" | "logs";
type DrawerMode = "create" | "edit" | null;

export type TestFailureFixPayload =
  | { kind: "static" }
  | {
      kind: "case";
      testCase: PlaybookTestCase;
      result: CodeTestCaseRunResult;
    };

export interface PlaybookTestWorkbenchProps {
  readonly testCases: PlaybookTestCase[];
  readonly inputSchemaText: string;
  readonly outputSchemaText: string;
  readonly verificationResult: CodeVerificationResult | null;
  readonly canWrite: boolean;
  readonly runningAll: boolean;
  readonly runningCaseId: string | null;
  readonly hasPendingCodeDiff?: boolean;
  readonly onRunAll: () => void;
  readonly onRunSingleCase: (
    caseId: string,
    overrideCases?: PlaybookTestCase[],
  ) => void;
  readonly onChangeTestCases: (next: PlaybookTestCase[]) => void;
  readonly onFixInDevelop?: (payload: TestFailureFixPayload) => void;
}

function parseJsonObjectSafe(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export function PlaybookTestWorkbench({
  testCases,
  inputSchemaText,
  outputSchemaText,
  verificationResult,
  canWrite,
  runningAll,
  runningCaseId,
  hasPendingCodeDiff = false,
  onRunAll,
  onRunSingleCase,
  onChangeTestCases,
  onFixInDevelop,
}: PlaybookTestWorkbenchProps) {
  const { t } = useI18n();
  const { mode } = useThemeMode();
  const { token } = theme.useToken();
  const { message } = AntdApp.useApp();
  const monacoTheme = getPlaycraftMonacoTheme(mode);

  const lastResultRef = useRef<CodeVerificationResult | null>(null);
  const diffEditorRef = useRef<Parameters<DiffOnMount>[0] | null>(null);

  const [leftWidth, setLeftWidth] = useState<number>(() => {
    if (typeof window === "undefined") return DEFAULT_LEFT_WIDTH;
    const saved = Number(window.localStorage.getItem(LEFT_WIDTH_STORAGE_KEY));
    if (
      Number.isFinite(saved) &&
      saved >= MIN_LEFT_WIDTH &&
      saved <= MAX_LEFT_WIDTH
    ) {
      return saved;
    }
    return DEFAULT_LEFT_WIDTH;
  });
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [hoveringSplit, setHoveringSplit] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(() =>
    verificationResult && !verificationResult.staticCheck.ok
      ? STATIC_CHECK_ITEM_ID
      : (testCases[0]?.id ?? null),
  );
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<WorkbenchTab>("compare");

  // Slide-over Drawer state for creating/editing test case definitions
  const [drawerMode, setDrawerMode] = useState<DrawerMode>(null);
  const [drawerTargetId, setDrawerTargetId] = useState<string | null>(null);
  const [drawerName, setDrawerName] = useState("");
  const [drawerInputDraft, setDrawerInputDraft] = useState("{}");
  const [drawerExpectedDraft, setDrawerExpectedDraft] = useState("{}");
  const [drawerInputInvalid, setDrawerInputInvalid] = useState(false);
  const [drawerExpectedInvalid, setDrawerExpectedInvalid] = useState(false);

  // Detach DiffEditor models cleanly before component unmount (prevents @monaco-editor/react React 19 dispose race).
  useEffect(() => {
    return () => {
      try {
        diffEditorRef.current?.setModel(null);
      } catch {
        // Ignore disposal cleanup errors
      }
      diffEditorRef.current = null;
    };
  }, []);

  const resultMap = useMemo(() => {
    const map = new Map<string, CodeTestCaseRunResult>();
    for (const r of verificationResult?.testResults ?? []) {
      map.set(r.id, r);
    }
    return map;
  }, [verificationResult]);

  const hasStaticFailure = Boolean(
    verificationResult && !verificationResult.staticCheck.ok,
  );

  // Auto-focus when a new verification result arrives.
  useEffect(() => {
    if (!verificationResult || verificationResult === lastResultRef.current) {
      return;
    }
    lastResultRef.current = verificationResult;
    if (!verificationResult.staticCheck.ok) {
      setSelectedId(STATIC_CHECK_ITEM_ID);
      return;
    }
    if (
      selectedId &&
      selectedId !== STATIC_CHECK_ITEM_ID &&
      verificationResult.testResults.some((r) => r.id === selectedId)
    ) {
      setActiveTab("compare");
      return;
    }
    const firstFailed = verificationResult.testResults.find((r) => !r.passed);
    if (firstFailed && testCases.some((c) => c.id === firstFailed.id)) {
      setSelectedId(firstFailed.id);
      setActiveTab("compare");
      return;
    }
    if (testCases[0]) {
      setSelectedId(testCases[0].id);
      setActiveTab("compare");
    }
  }, [verificationResult, testCases, selectedId]);

  // Keep selectedId valid when testCases or static failure state changes.
  useEffect(() => {
    setSelectedId((prev) => {
      if (prev === STATIC_CHECK_ITEM_ID) {
        return hasStaticFailure
          ? STATIC_CHECK_ITEM_ID
          : (testCases[0]?.id ?? null);
      }
      if (prev && testCases.some((c) => c.id === prev)) return prev;
      if (hasStaticFailure) return STATIC_CHECK_ITEM_ID;
      return testCases[0]?.id ?? null;
    });
  }, [testCases, hasStaticFailure]);

  const selectedCase = useMemo(
    () =>
      selectedId && selectedId !== STATIC_CHECK_ITEM_ID
        ? (testCases.find((c) => c.id === selectedId) ?? null)
        : null,
    [testCases, selectedId],
  );
  const selectedResult = selectedCase
    ? (resultMap.get(selectedCase.id) ?? null)
    : null;

  const { passedCount, failedCount, runCount } = useMemo(() => {
    let passed = 0;
    let failed = 0;
    let run = 0;
    for (const tc of testCases) {
      const res = resultMap.get(tc.id);
      if (!res) continue;
      run += 1;
      if (res.passed) passed += 1;
      else failed += 1;
    }
    return { passedCount: passed, failedCount: failed, runCount: run };
  }, [testCases, resultMap]);

  const selectedCaseLogs = useMemo<CodeVerificationLogEntry[]>(() => {
    if (!selectedCase) return verificationResult?.logs ?? [];
    if (selectedResult?.logs && selectedResult.logs.length > 0) {
      return selectedResult.logs;
    }
    const all = verificationResult?.logs ?? [];
    const prefix = `[${selectedCase.name}] `;
    return all
      .filter((entry) => entry.message.startsWith(prefix))
      .map((entry) => ({
        ...entry,
        message: entry.message.slice(prefix.length),
      }));
  }, [verificationResult, selectedCase, selectedResult]);

  const persistLeftWidth = (width: number) => {
    setLeftWidth(width);
    try {
      window.localStorage.setItem(LEFT_WIDTH_STORAGE_KEY, String(width));
    } catch {
      // Ignore storage errors
    }
  };

  const startSplitDrag = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = leftWidth;
    setDraggingSplit(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const handleMove = (ev: MouseEvent) => {
      const next = Math.round(
        Math.min(
          MAX_LEFT_WIDTH,
          Math.max(MIN_LEFT_WIDTH, startW + (ev.clientX - startX)),
        ),
      );
      persistLeftWidth(next);
    };
    const handleUp = () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setDraggingSplit(false);
    };
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  };

  const handleCopyText = (text: string) => {
    if (!text) return;
    void navigator.clipboard.writeText(text).then(() => {
      message.success(t("playbooks.testWorkbench.copied"));
    });
  };

  const openCreateDrawer = () => {
    const inputSample = buildSampleFromJsonSchema(
      parseJsonObjectSafe(inputSchemaText),
    );
    const outputSample = buildSampleFromJsonSchema(
      parseJsonObjectSafe(outputSchemaText),
    );
    setDrawerMode("create");
    setDrawerTargetId(null);
    setDrawerName(`${t("playbooks.tests.casePrefix")} ${testCases.length + 1}`);
    setDrawerInputDraft(JSON.stringify(inputSample, null, 2));
    setDrawerExpectedDraft(JSON.stringify(outputSample, null, 2));
    setDrawerInputInvalid(false);
    setDrawerExpectedInvalid(false);
  };

  const openEditDrawer = (tc: PlaybookTestCase) => {
    setDrawerMode("edit");
    setDrawerTargetId(tc.id);
    setDrawerName(tc.name);
    setDrawerInputDraft(JSON.stringify(tc.input, null, 2));
    setDrawerExpectedDraft(JSON.stringify(tc.expectedOutput, null, 2));
    setDrawerInputInvalid(false);
    setDrawerExpectedInvalid(false);
  };

  const closeDrawer = () => {
    setDrawerMode(null);
    setDrawerTargetId(null);
  };

  const handleSaveDrawer = (andRun: boolean) => {
    const trimmedName = drawerName.trim();
    if (!trimmedName) {
      message.error(t("playbooks.testWorkbench.nameRequired"));
      return;
    }
    const parsedInput = parseJsonObjectSafe(drawerInputDraft);
    const parsedExpected = parseJsonObjectSafe(drawerExpectedDraft);
    setDrawerInputInvalid(!parsedInput);
    setDrawerExpectedInvalid(!parsedExpected);
    if (!parsedInput || !parsedExpected) {
      message.error(t("playbooks.testWorkbench.jsonInvalid"));
      return;
    }

    let savedId: string;
    let nextCases: PlaybookTestCase[];
    if (drawerMode === "create") {
      savedId = `tc-${Date.now()}`;
      const newCase: PlaybookTestCase = {
        id: savedId,
        name: trimmedName,
        input: parsedInput,
        expectedOutput: parsedExpected,
      };
      nextCases = [...testCases, newCase];
    } else if (drawerMode === "edit" && drawerTargetId) {
      savedId = drawerTargetId;
      nextCases = testCases.map((item) =>
        item.id === drawerTargetId
          ? {
              ...item,
              name: trimmedName,
              input: parsedInput,
              expectedOutput: parsedExpected,
            }
          : item,
      );
    } else {
      return;
    }

    onChangeTestCases(nextCases);
    setSelectedId(savedId);
    closeDrawer();

    if (andRun) {
      setActiveTab("compare");
      onRunSingleCase(savedId, nextCases);
    } else {
      message.success(t("playbooks.testWorkbench.saved"));
    }
  };

  const handleDeleteCase = (caseId: string) => {
    const idx = testCases.findIndex((c) => c.id === caseId);
    const next = testCases.filter((c) => c.id !== caseId);
    onChangeTestCases(next);
    if (selectedId === caseId) {
      const fallback = next[Math.min(idx, next.length - 1)] ?? next[0] ?? null;
      setSelectedId(
        fallback?.id ?? (hasStaticFailure ? STATIC_CHECK_ITEM_ID : null),
      );
    }
  };

  const renderStatusIcon = (
    status: "running" | "passed" | "failed" | "idle",
    size = 14,
  ) => {
    if (status === "running") {
      return (
        <LoadingOutlined
          spin
          style={{ fontSize: size, color: token.colorPrimary, flexShrink: 0 }}
        />
      );
    }
    if (status === "passed") {
      return (
        <CheckCircleFilled
          style={{ fontSize: size, color: token.colorSuccess, flexShrink: 0 }}
        />
      );
    }
    if (status === "failed") {
      return (
        <CloseCircleFilled
          style={{ fontSize: size, color: token.colorError, flexShrink: 0 }}
        />
      );
    }
    return (
      <MinusCircleOutlined
        style={{
          fontSize: size,
          color: token.colorTextQuaternary,
          flexShrink: 0,
        }}
      />
    );
  };

  const renderTabButton = (tabKey: WorkbenchTab, label: string) => {
    const active = activeTab === tabKey;
    return (
      <button
        key={tabKey}
        type="button"
        onClick={() => setActiveTab(tabKey)}
        style={{
          height: 44,
          padding: "0 12px",
          border: "none",
          borderBottom: `2px solid ${active ? token.colorPrimary : "transparent"}`,
          background: "transparent",
          color: active ? token.colorText : token.colorTextSecondary,
          fontSize: 13,
          fontWeight: active ? 600 : 400,
          cursor: "pointer",
          display: "inline-flex",
          alignItems: "center",
          marginBottom: -1,
        }}
      >
        {label}
      </button>
    );
  };

  const drawerEditorOptions = {
    readOnly: !canWrite,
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
  };

  const renderLogEntries = (entries: readonly CodeVerificationLogEntry[]) =>
    entries.map((entry, idx) => (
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
          {entry.timestamp}
        </span>
        <span style={{ wordBreak: "break-word" }}>{entry.message}</span>
      </div>
    ));

  const renderJsonDraftEditor = (
    title: string,
    value: string,
    invalid: boolean,
    height: string,
    onChange: (next: string) => void,
  ) => (
    <div
      style={{
        border: `1px solid ${
          invalid ? token.colorErrorBorder : token.colorBorderSecondary
        }`,
        borderRadius: token.borderRadius,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          height: 32,
          padding: "0 10px 0 12px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          background: token.colorFillAlter,
          borderBottom: `1px solid ${
            invalid ? token.colorErrorBorder : token.colorBorderSecondary
          }`,
        }}
      >
        <Text strong style={{ fontSize: 12 }}>
          {title}
        </Text>
        <Space size={4}>
          {invalid && (
            <Tag
              bordered={false}
              color="error"
              style={{ marginInlineEnd: 0, fontSize: 11 }}
            >
              JSON
            </Tag>
          )}
          <Tooltip title={t("playbooks.testWorkbench.copyTooltip")}>
            <Button
              type="text"
              size="small"
              icon={<CopyOutlined style={{ fontSize: 12 }} />}
              onClick={() => handleCopyText(value)}
              style={{ width: 22, height: 22, padding: 0 }}
            />
          </Tooltip>
        </Space>
      </div>
      <Editor
        height={height}
        language="json"
        theme={monacoTheme}
        beforeMount={registerPlaycraftMonacoThemes}
        value={value}
        onChange={(val) => onChange(val ?? "")}
        options={drawerEditorOptions}
      />
    </div>
  );

  const allCoveredAndPassed =
    testCases.length > 0 &&
    passedCount === testCases.length &&
    !hasStaticFailure;

  const expectedDiffText = selectedResult
    ? JSON.stringify(selectedResult.expectedOutput ?? {}, null, 2)
    : "{}";
  const actualDiffText = selectedResult
    ? JSON.stringify(selectedResult.actualOutput ?? null, null, 2)
    : "null";
  const hasRuntimeException = Boolean(
    selectedResult &&
      !selectedResult.passed &&
      selectedResult.error &&
      selectedResult.runtimeError,
  );

  return (
    <>
      <Card
        title={
          <Space size={8}>
            <Space size={6}>
              <ExperimentOutlined
                style={{ fontSize: 14, color: token.colorTextSecondary }}
              />
              <span>{t("playbooks.testWorkbench.title")}</span>
            </Space>
            {verificationResult &&
              (hasStaticFailure ? (
                <Tag
                  bordered={false}
                  color="error"
                  style={{ marginInlineEnd: 0, fontWeight: 500 }}
                >
                  {t("playbooks.check.failed")}
                </Tag>
              ) : testCases.length === 0 ? (
                <Tag
                  bordered={false}
                  color="success"
                  style={{ marginInlineEnd: 0, fontWeight: 500 }}
                >
                  {t("playbooks.check.passed")}
                </Tag>
              ) : runCount > 0 ? (
                <>
                  <Tag
                    bordered={false}
                    color={
                      allCoveredAndPassed
                        ? "success"
                        : failedCount > 0
                          ? "error"
                          : "default"
                    }
                    style={{
                      marginInlineEnd: 0,
                      fontWeight: 500,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {t("playbooks.testWorkbench.passedBadge", {
                      passed: passedCount,
                      total: testCases.length,
                    })}
                  </Tag>
                  {verificationResult.totalDurationMs > 0 && (
                    <Text
                      type="secondary"
                      style={{
                        fontSize: 12,
                        fontWeight: 400,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {verificationResult.totalDurationMs} ms
                    </Text>
                  )}
                </>
              ) : null)}
          </Space>
        }
        extra={
          <Space size={8}>
            {canWrite && (
              <Button icon={<PlusOutlined />} onClick={openCreateDrawer}>
                {t("playbooks.tests.add")}
              </Button>
            )}
            <Button
              type="primary"
              icon={<PlayCircleOutlined />}
              loading={runningAll}
              disabled={!canWrite || Boolean(runningCaseId)}
              onClick={onRunAll}
            >
              {t("playbooks.testWorkbench.runAll")}
            </Button>
          </Space>
        }
        style={{
          borderRadius: token.borderRadiusLG,
          overflow: "hidden",
        }}
        styles={{
          header: {
            height: 48,
            minHeight: 48,
            padding: "0 24px",
            marginBottom: 0,
          },
          body: { padding: 0 },
        }}
      >
        <div
          style={{
            display: "flex",
            height: "calc(100vh - 260px)",
            minHeight: 480,
          }}
        >
          {/* Left Navigation Column */}
          <div
            style={{
              width: leftWidth,
              flexShrink: 0,
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
            }}
          >
            <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
              {/* Pinned static check failure entry */}
              {hasStaticFailure && verificationResult && (
                <button
                  type="button"
                  onClick={() => setSelectedId(STATIC_CHECK_ITEM_ID)}
                  style={{
                    width: "100%",
                    height: 42,
                    padding: "0 12px 0 14px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    cursor: "pointer",
                    border: "none",
                    borderBottom: `1px solid ${token.colorBorderSecondary}`,
                    borderLeft: `2px solid ${
                      selectedId === STATIC_CHECK_ITEM_ID
                        ? token.colorError
                        : "transparent"
                    }`,
                    background:
                      selectedId === STATIC_CHECK_ITEM_ID
                        ? token.colorErrorBg
                        : "transparent",
                    textAlign: "left",
                  }}
                >
                  <Space size={8} style={{ minWidth: 0 }}>
                    {renderStatusIcon("failed", 14)}
                    <Text
                      strong
                      style={{ fontSize: 13, color: token.colorError }}
                    >
                      {t("playbooks.testWorkbench.staticCheck")}
                    </Text>
                  </Space>
                  <Tag
                    bordered={false}
                    color="error"
                    style={{
                      marginInlineEnd: 0,
                      fontSize: 11,
                      lineHeight: "18px",
                      padding: "0 6px",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {verificationResult.staticCheck.issues.length}
                  </Tag>
                </button>
              )}

              {testCases.map((tc) => {
                const res = resultMap.get(tc.id);
                const isCaseRunning = runningCaseId === tc.id;
                const status: "running" | "passed" | "failed" | "idle" =
                  isCaseRunning
                    ? "running"
                    : !res
                      ? "idle"
                      : res.passed
                        ? "passed"
                        : "failed";
                const selected = tc.id === selectedId;
                const hovered = tc.id === hoveredId;

                return (
                  <div
                    key={tc.id}
                    onMouseEnter={() => setHoveredId(tc.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    style={{
                      height: 42,
                      padding: "0 10px 0 0",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      borderBottom: `1px solid ${token.colorBorderSecondary}`,
                      borderLeft: `2px solid ${
                        selected ? token.colorPrimary : "transparent"
                      }`,
                      background: selected
                        ? token.colorPrimaryBg
                        : hovered
                          ? token.colorFillAlter
                          : "transparent",
                      transition: "background-color 0.15s ease",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedId(tc.id)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        minWidth: 0,
                        flex: 1,
                        height: "100%",
                        padding: "0 0 0 14px",
                        border: "none",
                        background: "transparent",
                        cursor: "pointer",
                        textAlign: "left",
                      }}
                    >
                      {renderStatusIcon(status, 14)}
                      <Text
                        strong={selected}
                        ellipsis
                        style={{
                          fontSize: 13,
                          color: selected
                            ? token.colorText
                            : token.colorTextSecondary,
                        }}
                      >
                        {tc.name}
                      </Text>
                    </button>

                    {canWrite && hovered ? (
                      /* Destructive action first per structured-table-taste */
                      <Space size={2} style={{ flexShrink: 0 }}>
                        <Tooltip
                          title={t("playbooks.testWorkbench.deleteTooltip")}
                        >
                          <Button
                            type="text"
                            size="small"
                            danger
                            icon={<DeleteOutlined style={{ fontSize: 12 }} />}
                            onClick={() => handleDeleteCase(tc.id)}
                            style={{ width: 22, height: 22, padding: 0 }}
                          />
                        </Tooltip>
                        <Tooltip
                          title={t("playbooks.testWorkbench.editTooltip")}
                        >
                          <Button
                            type="text"
                            size="small"
                            icon={<EditOutlined style={{ fontSize: 12 }} />}
                            onClick={() => openEditDrawer(tc)}
                            style={{ width: 22, height: 22, padding: 0 }}
                          />
                        </Tooltip>
                        <Tooltip
                          title={t("playbooks.testWorkbench.runTooltip")}
                        >
                          <Button
                            type="text"
                            size="small"
                            disabled={runningAll || Boolean(runningCaseId)}
                            icon={
                              <PlayCircleOutlined style={{ fontSize: 12 }} />
                            }
                            onClick={() => onRunSingleCase(tc.id)}
                            style={{ width: 22, height: 22, padding: 0 }}
                          />
                        </Tooltip>
                      </Space>
                    ) : res ? (
                      <Text
                        type="secondary"
                        style={{
                          fontSize: 11.5,
                          fontFamily: CODE_FONT_FAMILY,
                          fontVariantNumeric: "tabular-nums",
                          flexShrink: 0,
                        }}
                      >
                        {res.durationMs}ms
                      </Text>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Flush 1px Draggable Vertical Divider */}
          <div
            aria-hidden="true"
            onMouseDown={startSplitDrag}
            onMouseEnter={() => setHoveringSplit(true)}
            onMouseLeave={() => setHoveringSplit(false)}
            onDoubleClick={() => persistLeftWidth(DEFAULT_LEFT_WIDTH)}
            style={{
              width: 9,
              margin: "0 -4px",
              zIndex: 5,
              cursor: "col-resize",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              position: "relative",
            }}
          >
            <div
              style={{
                width: 1,
                height: "100%",
                background: draggingSplit
                  ? token.colorPrimary
                  : token.colorBorderSecondary,
              }}
            />
            <div
              style={{
                position: "absolute",
                width: 3,
                height: draggingSplit || hoveringSplit ? 36 : 0,
                borderRadius: 2,
                background: draggingSplit
                  ? token.colorPrimary
                  : token.colorBorder,
                opacity: draggingSplit || hoveringSplit ? 1 : 0,
                transition:
                  "height 0.16s ease, opacity 0.16s ease, background-color 0.16s ease",
              }}
            />
          </div>

          {/* Right Audit Workspace */}
          <div
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
            }}
          >
            {selectedId === STATIC_CHECK_ITEM_ID &&
            hasStaticFailure &&
            verificationResult ? (
              <>
                <div
                  style={{
                    height: 44,
                    padding: "0 16px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    borderBottom: `1px solid ${token.colorBorderSecondary}`,
                    flexShrink: 0,
                  }}
                >
                  <Space size={8}>
                    {renderStatusIcon("failed", 15)}
                    <Text strong style={{ fontSize: 13.5 }}>
                      {t("playbooks.testWorkbench.staticCheck")}
                    </Text>
                  </Space>
                  {canWrite && onFixInDevelop && !hasPendingCodeDiff && (
                    <Button
                      size="small"
                      icon={<AiSparkleIcon size={13} tone="gradient" />}
                      onClick={() => onFixInDevelop({ kind: "static" })}
                    >
                      {t("playbooks.testWorkbench.fixInDevelop")}
                    </Button>
                  )}
                </div>
                <div
                  style={{
                    flex: 1,
                    minHeight: 0,
                    overflowY: "auto",
                    padding: "14px 18px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
                  {verificationResult.staticCheck.issues.map((issue, idx) => (
                    <div
                      key={`${issue.rule}-${issue.line ?? 0}-${idx}`}
                      style={{
                        display: "flex",
                        alignItems: "baseline",
                        gap: 10,
                        fontFamily: CODE_FONT_FAMILY,
                        fontSize: 12.5,
                        lineHeight: 1.6,
                      }}
                    >
                      <Tag
                        bordered={false}
                        color={issue.severity === "error" ? "error" : "warning"}
                        style={{ marginInlineEnd: 0, flexShrink: 0 }}
                      >
                        {issue.line !== undefined
                          ? `L${issue.line}${issue.column !== undefined ? `:${issue.column}` : ""}`
                          : issue.rule}
                      </Tag>
                      <Text
                        type="secondary"
                        style={{ fontSize: 12, flexShrink: 0 }}
                      >
                        [{issue.rule}]
                      </Text>
                      <Text
                        style={{
                          fontSize: 12.5,
                          color:
                            issue.severity === "error"
                              ? token.colorError
                              : token.colorText,
                        }}
                      >
                        {issue.message}
                      </Text>
                    </div>
                  ))}
                </div>
              </>
            ) : selectedCase ? (
              <>
                {/* Flush 44px Audit Header: plain text title + status + tabs + actions */}
                <div
                  style={{
                    height: 44,
                    padding: "0 16px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    borderBottom: `1px solid ${token.colorBorderSecondary}`,
                    flexShrink: 0,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      minWidth: 0,
                      flex: 1,
                    }}
                  >
                    {renderStatusIcon(
                      runningCaseId === selectedCase.id
                        ? "running"
                        : !selectedResult
                          ? "idle"
                          : selectedResult.passed
                            ? "passed"
                            : "failed",
                      15,
                    )}
                    <Text strong ellipsis style={{ fontSize: 13.5 }}>
                      {selectedCase.name}
                    </Text>
                    {selectedResult ? (
                      <Space size={6} style={{ flexShrink: 0 }}>
                        <Tag
                          bordered={false}
                          color={selectedResult.passed ? "success" : "error"}
                          style={{ marginInlineEnd: 0 }}
                        >
                          {selectedResult.passed
                            ? t("playbooks.testWorkbench.casePassed")
                            : t("playbooks.testWorkbench.caseFailed")}
                        </Tag>
                        <Text
                          type="secondary"
                          style={{
                            fontSize: 12,
                            fontFamily: CODE_FONT_FAMILY,
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {selectedResult.durationMs} ms
                        </Text>
                      </Space>
                    ) : (
                      <Tag bordered={false} style={{ marginInlineEnd: 0 }}>
                        {t("playbooks.testWorkbench.casePending")}
                      </Tag>
                    )}
                  </div>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      flexShrink: 0,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center" }}>
                      {renderTabButton(
                        "compare",
                        t("playbooks.testWorkbench.tabCompare"),
                      )}
                      {renderTabButton(
                        "logs",
                        t("playbooks.testWorkbench.tabLogs"),
                      )}
                    </div>

                    <div
                      style={{
                        width: 1,
                        height: 16,
                        background: token.colorBorderSecondary,
                      }}
                    />

                    <Space size={6}>
                      {canWrite && (
                        <Button
                          size="small"
                          icon={<EditOutlined />}
                          onClick={() => openEditDrawer(selectedCase)}
                        >
                          {t("playbooks.testWorkbench.editCase")}
                        </Button>
                      )}
                      <Button
                        size="small"
                        icon={<PlayCircleOutlined />}
                        loading={runningCaseId === selectedCase.id}
                        disabled={
                          !canWrite ||
                          runningAll ||
                          (Boolean(runningCaseId) &&
                            runningCaseId !== selectedCase.id)
                        }
                        onClick={() => onRunSingleCase(selectedCase.id)}
                      >
                        {t("playbooks.testWorkbench.runSingle")}
                      </Button>
                      {canWrite &&
                        onFixInDevelop &&
                        !hasPendingCodeDiff &&
                        selectedResult &&
                        !selectedResult.passed && (
                          <Button
                            size="small"
                            icon={<AiSparkleIcon size={13} tone="gradient" />}
                            onClick={() =>
                              onFixInDevelop({
                                kind: "case",
                                testCase: selectedCase,
                                result: selectedResult,
                              })
                            }
                          >
                            {t("playbooks.testWorkbench.fixInDevelop")}
                          </Button>
                        )}
                    </Space>
                  </div>
                </div>

                {/* Keep DiffEditor mounted via display toggle for instant tab switch & clean lifecycle */}
                <div
                  style={{
                    flex: 1,
                    minHeight: 0,
                    display: activeTab === "compare" ? "flex" : "none",
                    flexDirection: "column",
                  }}
                >
                  {selectedResult ? (
                    <>
                      {/* Runtime Exception Callout Strip */}
                      {hasRuntimeException && (
                        <div
                          style={{
                            padding: "8px 14px",
                            display: "flex",
                            alignItems: "baseline",
                            gap: 8,
                            background: token.colorErrorBg,
                            borderBottom: `1px solid ${token.colorErrorBorder}`,
                            flexShrink: 0,
                          }}
                        >
                          <CloseCircleFilled
                            style={{ color: token.colorError, fontSize: 13 }}
                          />
                          <Text
                            style={{
                              fontSize: 12.5,
                              fontFamily: CODE_FONT_FAMILY,
                              color: token.colorError,
                              wordBreak: "break-word",
                            }}
                          >
                            {selectedResult.error}
                          </Text>
                        </div>
                      )}

                      {/* Column Titles Aligned Above 50/50 Side-by-Side DiffEditor */}
                      <div
                        style={{
                          height: 30,
                          display: "grid",
                          gridTemplateColumns: "1fr 1fr",
                          background: token.colorFillAlter,
                          borderBottom: `1px solid ${token.colorBorderSecondary}`,
                          flexShrink: 0,
                        }}
                      >
                        <div
                          style={{
                            padding: "0 10px 0 14px",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            borderRight: `1px solid ${token.colorBorderSecondary}`,
                          }}
                        >
                          <Text strong style={{ fontSize: 12 }}>
                            {t("playbooks.verify.expectedOutput")}
                          </Text>
                          <Tooltip
                            title={t("playbooks.testWorkbench.copyTooltip")}
                          >
                            <Button
                              type="text"
                              size="small"
                              icon={<CopyOutlined style={{ fontSize: 12 }} />}
                              onClick={() => handleCopyText(expectedDiffText)}
                              style={{ width: 22, height: 22, padding: 0 }}
                            />
                          </Tooltip>
                        </div>
                        <div
                          style={{
                            padding: "0 10px 0 14px",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                          }}
                        >
                          <Text
                            strong
                            style={{
                              fontSize: 12,
                              color: selectedResult.passed
                                ? token.colorText
                                : token.colorError,
                            }}
                          >
                            {t("playbooks.verify.actualOutput")}
                          </Text>
                          <Tooltip
                            title={t("playbooks.testWorkbench.copyTooltip")}
                          >
                            <Button
                              type="text"
                              size="small"
                              icon={<CopyOutlined style={{ fontSize: 12 }} />}
                              onClick={() => handleCopyText(actualDiffText)}
                              style={{ width: 22, height: 22, padding: 0 }}
                            />
                          </Tooltip>
                        </div>
                      </div>

                      {/* Flush Monaco DiffEditor */}
                      <div style={{ flex: 1, minHeight: 0 }}>
                        <DiffEditor
                          height="100%"
                          language="json"
                          theme={monacoTheme}
                          beforeMount={registerPlaycraftMonacoThemes}
                          onMount={(editor) => {
                            diffEditorRef.current = editor;
                          }}
                          original={expectedDiffText}
                          modified={actualDiffText}
                          options={{
                            readOnly: true,
                            renderSideBySide: true,
                            useInlineViewWhenSpaceIsLimited: false,
                            renderOverviewRuler: false,
                            enableSplitViewResizing: false,
                            contextmenu: false,
                            fixedOverflowWidgets: true,
                            minimap: { enabled: false },
                            ...MONACO_GUTTER_OPTIONS,
                            fontFamily: CODE_FONT_FAMILY,
                            fontSize: 13,
                            lineHeight: 22,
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
                    </>
                  ) : (
                    <div
                      style={{
                        flex: 1,
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 12,
                      }}
                    >
                      <Text type="secondary" style={{ fontSize: 13 }}>
                        {t("playbooks.testWorkbench.notRunHint")}
                      </Text>
                      {canWrite && (
                        <Button
                          icon={<PlayCircleOutlined />}
                          loading={runningCaseId === selectedCase.id}
                          disabled={runningAll || Boolean(runningCaseId)}
                          onClick={() => onRunSingleCase(selectedCase.id)}
                        >
                          {t("playbooks.testWorkbench.runSingle")}
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                {activeTab === "logs" && (
                  <div
                    style={{
                      flex: 1,
                      minHeight: 0,
                      display: "flex",
                      flexDirection: "column",
                    }}
                  >
                    <div
                      style={{
                        height: 30,
                        padding: "0 10px 0 14px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        background: token.colorFillAlter,
                        borderBottom: `1px solid ${token.colorBorderSecondary}`,
                        flexShrink: 0,
                      }}
                    >
                      <Text strong style={{ fontSize: 12 }}>
                        {t("playbooks.testWorkbench.tabLogs")}
                      </Text>
                      {selectedCaseLogs.length > 0 && (
                        <Tooltip
                          title={t("playbooks.testWorkbench.copyTooltip")}
                        >
                          <Button
                            type="text"
                            size="small"
                            icon={<CopyOutlined style={{ fontSize: 12 }} />}
                            onClick={() =>
                              handleCopyText(
                                selectedCaseLogs
                                  .map((l) => `[${l.timestamp}] ${l.message}`)
                                  .join("\n"),
                              )
                            }
                            style={{ width: 22, height: 22, padding: 0 }}
                          />
                        </Tooltip>
                      )}
                    </div>
                    <div
                      style={{
                        flex: 1,
                        minHeight: 0,
                        overflowY: "auto",
                        padding: "12px 16px",
                        fontFamily: CODE_FONT_FAMILY,
                        fontSize: 12.5,
                        lineHeight: "22px",
                      }}
                    >
                      {selectedCaseLogs.length === 0 ? (
                        <div style={{ paddingTop: 64 }}>
                          <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description={false}
                          />
                        </div>
                      ) : (
                        renderLogEntries(selectedCaseLogs)
                      )}
                    </div>
                  </div>
                )}
              </>
            ) : testCases.length === 0 &&
              verificationResult &&
              verificationResult.logs.length > 0 ? (
              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  overflowY: "auto",
                  padding: "14px 18px",
                  fontFamily: CODE_FONT_FAMILY,
                  fontSize: 12.5,
                  lineHeight: "22px",
                }}
              >
                {renderLogEntries(verificationResult.logs)}
              </div>
            ) : (
              <div
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 12,
                }}
              >
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={false}
                />
                {canWrite && (
                  <Button icon={<PlusOutlined />} onClick={openCreateDrawer}>
                    {t("playbooks.tests.add")}
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* Slide-Over Drawer for Creating & Editing Test Case Definitions */}
      <Drawer
        title={
          drawerMode === "create"
            ? t("playbooks.tests.add")
            : t("playbooks.testWorkbench.editCase")
        }
        open={drawerMode !== null}
        width={640}
        onClose={closeDrawer}
        destroyOnHidden
        footer={
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <Space size={8}>
              <Button onClick={closeDrawer}>{t("common.cancel")}</Button>
              <Button
                disabled={!canWrite}
                onClick={() => handleSaveDrawer(false)}
              >
                {t("playbooks.testWorkbench.save")}
              </Button>
              <Button
                type="primary"
                icon={<PlayCircleOutlined />}
                disabled={!canWrite || runningAll || Boolean(runningCaseId)}
                onClick={() => handleSaveDrawer(true)}
              >
                {t("playbooks.testWorkbench.saveAndRun")}
              </Button>
            </Space>
          </div>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <Text strong style={{ fontSize: 12.5 }}>
              {t("playbooks.tests.col.name")}
            </Text>
            <Input
              maxLength={100}
              disabled={!canWrite}
              value={drawerName}
              onChange={(e) => setDrawerName(e.target.value)}
            />
          </div>

          {renderJsonDraftEditor(
            t("playbooks.schema.inputTitle"),
            drawerInputDraft,
            drawerInputInvalid,
            "220px",
            (next) => {
              setDrawerInputDraft(next);
              setDrawerInputInvalid(!parseJsonObjectSafe(next));
            },
          )}

          {renderJsonDraftEditor(
            t("playbooks.tests.col.expected"),
            drawerExpectedDraft,
            drawerExpectedInvalid,
            "240px",
            (next) => {
              setDrawerExpectedDraft(next);
              setDrawerExpectedInvalid(!parseJsonObjectSafe(next));
            },
          )}
        </div>
      </Drawer>
    </>
  );
}
