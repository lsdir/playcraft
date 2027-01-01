import {
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  ExperimentOutlined,
  PlusOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import Editor from "@monaco-editor/react";
import type { PlaybookTestCase } from "@pc/shared";
import {
  App as AntdApp,
  Button,
  Card,
  Input,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useEffect, useRef, useState } from "react";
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
import { CardLoadingOverlay } from "./CardLoadingOverlay.tsx";

const { Text } = Typography;

export interface TestSuiteCardProps {
  testCases: PlaybookTestCase[];
  inputSchemaText: string;
  outputSchemaText: string;
  canWrite: boolean;
  aiGenerating: boolean;
  aiSidebarOpen?: boolean;
  onOpenAiSidebar?: () => void;
  onChangeTestCases: (next: PlaybookTestCase[]) => void;
  onAiGenerate: () => void;
}

const TEST_TABLE_CSS = `
.pc-test-table .ant-table-row {
  cursor: pointer;
}
.pc-test-table .ant-table-expanded-row > td {
  padding: 0 !important;
}
.pc-test-table-empty .ant-table-tbody > tr.ant-table-placeholder {
  display: none !important;
}
`;

function ensureTestTableStyle(): void {
  if (typeof document === "undefined") return;
  let style = document.querySelector<HTMLStyleElement>(
    "style[data-pc-test-table]",
  );
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("data-pc-test-table", "true");
    document.head.appendChild(style);
  }
  style.textContent = TEST_TABLE_CSS;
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

interface ExpandedJsonEditorProps {
  record: PlaybookTestCase;
  canWrite: boolean;
  monacoTheme: string;
  onUpdate: (patch: Partial<PlaybookTestCase>) => void;
}

function ExpandedJsonEditor({
  record,
  canWrite,
  monacoTheme,
  onUpdate,
}: ExpandedJsonEditorProps) {
  const { t } = useI18n();
  const { token } = theme.useToken();

  const [inputDraft, setInputDraft] = useState(() =>
    JSON.stringify(record.input, null, 2),
  );
  const [expectedDraft, setExpectedDraft] = useState(() =>
    JSON.stringify(record.expectedOutput, null, 2),
  );
  const [inputInvalid, setInputInvalid] = useState(false);
  const [expectedInvalid, setExpectedInvalid] = useState(false);

  const editorOptions = {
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

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "1fr 1fr",
        width: "100%",
        background: token.colorBgContainer,
      }}
    >
      {/* Input */}
      <div
        style={{
          minWidth: 0,
          borderRight: `1px solid ${token.colorBorderSecondary}`,
          background: token.colorBgContainer,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "6px 14px",
            background: token.colorFillAlter,
            borderBottom: `1px solid ${
              inputInvalid ? token.colorErrorBorder : token.colorBorderSecondary
            }`,
          }}
        >
          <Text strong style={{ fontSize: 12 }}>
            {t("playbooks.schema.inputTitle")}
          </Text>
          {inputInvalid && (
            <Tag color="error" style={{ marginInlineEnd: 0, fontSize: 11 }}>
              JSON
            </Tag>
          )}
        </div>
        <Editor
          height="210px"
          language="json"
          theme={monacoTheme}
          beforeMount={registerPlaycraftMonacoThemes}
          value={inputDraft}
          onChange={(val) => {
            const next = val ?? "";
            setInputDraft(next);
            const parsed = parseJsonObjectSafe(next);
            setInputInvalid(!parsed);
            if (parsed) {
              onUpdate({ input: parsed });
            }
          }}
          options={editorOptions}
        />
      </div>

      {/* Expected Output */}
      <div
        style={{
          minWidth: 0,
          background: token.colorBgContainer,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "6px 14px",
            background: token.colorFillAlter,
            borderBottom: `1px solid ${
              expectedInvalid
                ? token.colorErrorBorder
                : token.colorBorderSecondary
            }`,
          }}
        >
          <Text strong style={{ fontSize: 12 }}>
            {t("playbooks.tests.col.expected")}
          </Text>
          {expectedInvalid && (
            <Tag color="error" style={{ marginInlineEnd: 0, fontSize: 11 }}>
              JSON
            </Tag>
          )}
        </div>
        <Editor
          height="210px"
          language="json"
          theme={monacoTheme}
          beforeMount={registerPlaycraftMonacoThemes}
          value={expectedDraft}
          onChange={(val) => {
            const next = val ?? "";
            setExpectedDraft(next);
            const parsed = parseJsonObjectSafe(next);
            setExpectedInvalid(!parsed);
            if (parsed) {
              onUpdate({ expectedOutput: parsed });
            }
          }}
          options={editorOptions}
        />
      </div>
    </div>
  );
}

interface AnimatedExpandWrapperProps {
  open: boolean;
  children: React.ReactNode;
}

function AnimatedExpandWrapper({ open, children }: AnimatedExpandWrapperProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (open) {
      const raf = window.requestAnimationFrame(() => setVisible(true));
      return () => window.cancelAnimationFrame(raf);
    }
    setVisible(false);
    return undefined;
  }, [open]);

  return (
    <div
      style={{
        display: "grid",
        gridTemplateRows: visible ? "1fr" : "0fr",
        opacity: visible ? 1 : 0,
        transition:
          "grid-template-rows 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease",
      }}
    >
      <div style={{ overflow: "hidden" }}>{children}</div>
    </div>
  );
}

export function TestSuiteCard({
  testCases,
  inputSchemaText,
  outputSchemaText,
  canWrite,
  aiGenerating,
  aiSidebarOpen = false,
  onOpenAiSidebar,
  onChangeTestCases,
  onAiGenerate,
}: TestSuiteCardProps) {
  const { t } = useI18n();
  const { mode } = useThemeMode();
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();
  const monacoTheme = getPlaycraftMonacoTheme(mode);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  // Logical open row vs. mounted rows (kept mounted briefly during close animation)
  const [activeRowKey, setActiveRowKey] = useState<string | null>(null);
  const [mountedRowKeys, setMountedRowKeys] = useState<string[]>([]);
  const unmountTimersRef = useRef<Map<string, number>>(new Map());

  const openSingleRow = (nextKey: string | null) => {
    setActiveRowKey((prevKey) => {
      if (prevKey && prevKey !== nextKey) {
        const existingTimer = unmountTimersRef.current.get(prevKey);
        if (existingTimer) window.clearTimeout(existingTimer);
        const timer = window.setTimeout(() => {
          setMountedRowKeys((keys) => keys.filter((k) => k !== prevKey));
          unmountTimersRef.current.delete(prevKey);
        }, 240);
        unmountTimersRef.current.set(prevKey, timer);
      }
      if (nextKey) {
        const existingTimer = unmountTimersRef.current.get(nextKey);
        if (existingTimer) {
          window.clearTimeout(existingTimer);
          unmountTimersRef.current.delete(nextKey);
        }
        setMountedRowKeys((keys) =>
          keys.includes(nextKey) ? keys : [...keys, nextKey],
        );
      }
      return nextKey;
    });
  };

  useEffect(() => {
    ensureTestTableStyle();
    const timers = unmountTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const updateCase = (id: string, patch: Partial<PlaybookTestCase>) => {
    onChangeTestCases(
      testCases.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  };

  const handleAddCase = () => {
    const inputSample = buildSampleFromJsonSchema(
      parseJsonObjectSafe(inputSchemaText),
    );
    const outputSample = buildSampleFromJsonSchema(
      parseJsonObjectSafe(outputSchemaText),
    );
    const newId = `tc-${Date.now()}`;
    const nextCase: PlaybookTestCase = {
      id: newId,
      name: `${t("playbooks.tests.casePrefix")} ${testCases.length + 1}`,
      input: inputSample,
      expectedOutput: outputSample,
    };
    onChangeTestCases([...testCases, nextCase]);
    openSingleRow(newId);
  };

  const handleDuplicateCase = (record: PlaybookTestCase) => {
    const copyId = `tc-${Date.now()}`;
    const copy: PlaybookTestCase = {
      id: copyId,
      name: `${record.name} (copy)`,
      input: structuredClone(record.input),
      expectedOutput: structuredClone(record.expectedOutput),
    };
    const idx = testCases.findIndex((item) => item.id === record.id);
    const nextList = [...testCases];
    nextList.splice(idx >= 0 ? idx + 1 : nextList.length, 0, copy);
    onChangeTestCases(nextList);
    openSingleRow(copyId);
  };

  const handleExport = () => {
    if (testCases.length === 0) return;
    const payload = testCases.map(({ name, input, expectedOutput }) => ({
      name,
      input,
      expectedOutput,
    }));
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "test-cases.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    message.success(
      t("playbooks.tests.exportSuccess", { count: testCases.length }),
    );
  };

  const handleUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result ?? ""));
        if (!Array.isArray(parsed)) {
          message.error(t("playbooks.tests.uploadInvalid"));
          return;
        }
        const imported: PlaybookTestCase[] = parsed
          .filter(
            (item): item is Record<string, unknown> =>
              Boolean(item) && typeof item === "object" && !Array.isArray(item),
          )
          .map((item, index) => ({
            id: `tc-up-${Date.now()}-${index}`,
            name:
              typeof item.name === "string" && item.name.trim()
                ? item.name.trim()
                : `Case ${index + 1}`,
            input:
              item.input &&
              typeof item.input === "object" &&
              !Array.isArray(item.input)
                ? (item.input as Record<string, unknown>)
                : {},
            expectedOutput:
              item.expectedOutput &&
              typeof item.expectedOutput === "object" &&
              !Array.isArray(item.expectedOutput)
                ? (item.expectedOutput as Record<string, unknown>)
                : {},
          }));
        if (imported.length === 0) {
          message.error(t("playbooks.tests.uploadInvalid"));
          return;
        }
        onChangeTestCases([...testCases, ...imported]);
        message.success(
          t("playbooks.tests.uploadSuccess", { count: imported.length }),
        );
      } catch {
        message.error(t("playbooks.tests.uploadInvalid"));
      }
    };
    reader.readAsText(file);
  };

  const columns: ColumnsType<PlaybookTestCase> = [
    {
      title: t("playbooks.tests.col.name"),
      dataIndex: "name",
      width: 260,
      render: (_: string, record) => (
        <Input
          size="small"
          disabled={!canWrite}
          value={record.name}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => updateCase(record.id, { name: e.target.value })}
        />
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
    ...(canWrite
      ? [
          {
            title: t("playbooks.col.actions"),
            key: "actions",
            fixed: "right" as const,
            width: 88,
            render: (_: unknown, record: PlaybookTestCase) => (
              <Space
                size={2}
                style={{ marginLeft: -6 }}
                onClick={(e) => e.stopPropagation()}
              >
                <Button
                  type="text"
                  size="small"
                  danger
                  icon={<DeleteOutlined />}
                  onClick={() => {
                    onChangeTestCases(
                      testCases.filter((item) => item.id !== record.id),
                    );
                    if (activeRowKey === record.id) {
                      setActiveRowKey(null);
                    }
                    setMountedRowKeys((prev) =>
                      prev.filter((k) => k !== record.id),
                    );
                  }}
                />
                <Tooltip title={t("playbooks.tests.duplicateTooltip")}>
                  <Button
                    type="text"
                    size="small"
                    aria-label={t("playbooks.tests.duplicateTooltip")}
                    icon={<CopyOutlined />}
                    onClick={() => handleDuplicateCase(record)}
                  />
                </Tooltip>
              </Space>
            ),
          },
        ]
      : []),
  ];

  const isEmpty = testCases.length === 0;
  const [addRowHovered, setAddRowHovered] = useState(false);

  return (
    <Card
      title={
        <Space size={6}>
          <ExperimentOutlined
            style={{ fontSize: 13, color: token.colorTextSecondary }}
          />
          <span>{t("playbooks.step.tests")}</span>
        </Space>
      }
      extra={
        <Space size={6}>
          <Tooltip title={t("playbooks.tests.exportTooltip")}>
            <Button
              type="text"
              size="small"
              aria-label={t("playbooks.tests.exportTooltip")}
              icon={<DownloadOutlined />}
              disabled={testCases.length === 0}
              onClick={handleExport}
            />
          </Tooltip>
          {canWrite && (
            <>
              <Tooltip title={t("playbooks.tests.uploadTooltip")}>
                <Button
                  type="text"
                  size="small"
                  aria-label={t("playbooks.tests.uploadTooltip")}
                  icon={<UploadOutlined />}
                  onClick={() => uploadInputRef.current?.click()}
                />
              </Tooltip>
              <Tooltip title={t("playbooks.tests.aiGenerateTooltip")}>
                <Button
                  type="text"
                  size="small"
                  aria-label={t("playbooks.tests.aiGenerateTooltip")}
                  icon={<AiSparkleIcon size={16} tone="gradient" />}
                  loading={aiGenerating}
                  onClick={onAiGenerate}
                />
              </Tooltip>
            </>
          )}
        </Space>
      }
      style={{
        position: "relative",
        width: "100%",
        maxWidth: "100%",
        overflow: "hidden",
        borderRadius: token.borderRadiusLG,
      }}
      styles={{
        header: { height: 48, minHeight: 48, padding: "0 24px" },
        body: { padding: 24 },
      }}
    >
      <input
        ref={uploadInputRef}
        type="file"
        accept="application/json,.json"
        style={{ display: "none" }}
        onChange={handleUpload}
      />

      <div
        style={{
          border: `1px solid ${token.colorBorderSecondary}`,
          borderRadius: token.borderRadiusLG,
          overflow: "hidden",
        }}
      >
        <Table<PlaybookTestCase>
          className={
            isEmpty
              ? "pc-test-table pc-test-table-empty pc-schema-table pc-schema-table-empty"
              : "pc-test-table pc-schema-table"
          }
          rowKey="id"
          size="middle"
          tableLayout="fixed"
          scroll={{ x: "max-content" }}
          pagination={false}
          dataSource={testCases}
          columns={columns}
          expandable={{
            expandRowByClick: true,
            expandedRowKeys: mountedRowKeys,
            onExpand: (_expanded, record) => {
              openSingleRow(activeRowKey === record.id ? null : record.id);
            },
            expandedRowRender: (record) => (
              <AnimatedExpandWrapper
                key={record.id}
                open={activeRowKey === record.id}
              >
                <ExpandedJsonEditor
                  record={record}
                  canWrite={canWrite}
                  monacoTheme={monacoTheme}
                  onUpdate={(patch) => updateCase(record.id, patch)}
                />
              </AnimatedExpandWrapper>
            ),
          }}
        />

        {canWrite && (
          <button
            type="button"
            onClick={handleAddCase}
            onMouseEnter={() => setAddRowHovered(true)}
            onMouseLeave={() => setAddRowHovered(false)}
            style={{
              width: "100%",
              height: 38,
              border: "none",
              borderTop: `1px solid ${token.colorBorderSecondary}`,
              background: addRowHovered
                ? token.colorFillAlter
                : token.colorBgContainer,
              color: addRowHovered
                ? token.colorPrimary
                : token.colorTextSecondary,
              fontSize: 13,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              transition: "background-color 0.15s ease, color 0.15s ease",
            }}
          >
            <PlusOutlined style={{ fontSize: 12 }} />
            <span>{t("playbooks.tests.add")}</span>
          </button>
        )}
      </div>
      {aiGenerating && <CardLoadingOverlay />}
    </Card>
  );
}
