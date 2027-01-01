import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import Editor from "@monaco-editor/react";
import {
  Button,
  Card,
  Collapse,
  Input,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tooltip,
  Typography,
  theme,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useI18n } from "../preferences/I18nContext.tsx";
import { useThemeMode } from "../preferences/ThemeContext.tsx";
import {
  type SchemaFieldNode,
  type SchemaFieldType,
  fieldNodesToJsonSchema,
  jsonSchemaToFieldNodes,
} from "../utils/jsonSchemaTree.ts";
import {
  CODE_FONT_FAMILY,
  MONACO_GUTTER_OPTIONS,
  getPlaycraftMonacoTheme,
  registerPlaycraftMonacoThemes,
} from "../utils/monacoTheme.ts";
import { AiSparkleIcon } from "./AiSparkleIcon.tsx";
import { CardLoadingOverlay } from "./CardLoadingOverlay.tsx";

const { Text } = Typography;

export interface SchemaPanelCardProps {
  inputSchemaText: string;
  outputSchemaText: string;
  canWrite: boolean;
  aiExtracting: boolean;
  aiSidebarOpen?: boolean;
  onOpenAiSidebar?: () => void;
  onChangeInputSchemaText: (nextText: string) => void;
  onChangeOutputSchemaText: (nextText: string) => void;
  onAiExtract: () => void;
}

const TYPE_OPTIONS: Array<{ label: string; value: SchemaFieldType }> = [
  { label: "string", value: "string" },
  { label: "number", value: "number" },
  { label: "integer", value: "integer" },
  { label: "boolean", value: "boolean" },
  { label: "object", value: "object" },
  { label: "array<string>", value: "array<string>" },
  { label: "array<number>", value: "array<number>" },
  { label: "array<integer>", value: "array<integer>" },
  { label: "array<boolean>", value: "array<boolean>" },
  { label: "array<object>", value: "array<object>" },
];

const SCHEMA_TABLE_CSS = `
.pc-schema-table .ant-table-tbody > tr > td {
  vertical-align: top;
}
.pc-schema-table .ant-table-tbody > tr > td:first-child {
  white-space: nowrap;
}
.pc-schema-table .ant-table-row-expand-icon {
  margin-top: 4px;
  margin-inline-end: 6px !important;
}
.pc-schema-table .ant-table-container,
.pc-schema-table .ant-table-thead > tr > th:first-child,
.pc-schema-table .ant-table-thead > tr > th:last-child {
  border-radius: 0 !important;
}
.pc-schema-table .ant-table-tbody > tr:last-child > td {
  border-bottom: none;
}
.pc-schema-table-empty .ant-table-tbody > tr.ant-table-placeholder {
  display: none !important;
}
`;

export function ensureSchemaTableStyle(): void {
  if (typeof document === "undefined") return;
  let style = document.querySelector<HTMLStyleElement>(
    "style[data-pc-schema-table]",
  );
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("data-pc-schema-table", "true");
    document.head.appendChild(style);
  }
  style.textContent = SCHEMA_TABLE_CSS;
}

function parseSchemaSafe(raw: string): Record<string, unknown> | null {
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

export function SchemaViewIcon({ mode }: { mode: "visual" | "json" }) {
  if (mode === "visual") {
    return (
      <svg
        width="15"
        height="15"
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        focusable="false"
      >
        <rect
          x="1.5"
          y="2.5"
          width="13"
          height="11"
          rx="2"
          stroke="currentColor"
          strokeWidth="1.25"
        />
        <line
          x1="1.8"
          y1="6"
          x2="14.2"
          y2="6"
          stroke="currentColor"
          strokeWidth="1.15"
        />
        <line
          x1="6"
          y1="6"
          x2="6"
          y2="13.2"
          stroke="currentColor"
          strokeWidth="1.15"
        />
      </svg>
    );
  }
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M5.5 3.2C4.2 3.2 3.8 3.9 3.8 5V6.6C3.8 7.4 3.2 8 2.4 8C3.2 8 3.8 8.6 3.8 9.4V11C3.8 12.1 4.2 12.8 5.5 12.8"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
      <path
        d="M10.5 3.2C11.8 3.2 12.2 3.9 12.2 5V6.6C12.2 7.4 12.8 8 13.6 8C12.8 8 12.2 8.6 12.2 9.4V11C12.2 12.1 11.8 12.8 10.5 12.8"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
    </svg>
  );
}

function updateNodeInTree(
  nodes: SchemaFieldNode[],
  targetId: string,
  updater: (node: SchemaFieldNode) => SchemaFieldNode,
): SchemaFieldNode[] {
  return nodes.map((node) => {
    if (node.id === targetId) {
      return updater(node);
    }
    if (node.children) {
      return {
        ...node,
        children: updateNodeInTree(node.children, targetId, updater),
      };
    }
    return node;
  });
}

function removeNodeInTree(
  nodes: SchemaFieldNode[],
  targetId: string,
): SchemaFieldNode[] {
  return nodes
    .filter((node) => node.id !== targetId)
    .map((node) =>
      node.children
        ? { ...node, children: removeNodeInTree(node.children, targetId) }
        : node,
    );
}

function appendChildInTree(
  nodes: SchemaFieldNode[],
  parentId: string,
  child: SchemaFieldNode,
): SchemaFieldNode[] {
  return nodes.map((node) => {
    if (node.id === parentId) {
      return { ...node, children: [...(node.children ?? []), child] };
    }
    if (node.children) {
      return {
        ...node,
        children: appendChildInTree(node.children, parentId, child),
      };
    }
    return node;
  });
}

function stripEmptyChildren(nodes: SchemaFieldNode[]): SchemaFieldNode[] {
  return nodes.map((node) => {
    if (node.children && node.children.length > 0) {
      return { ...node, children: stripEmptyChildren(node.children) };
    }
    const { children: _, ...rest } = node;
    return rest;
  });
}

function collectExpandableIds(nodes: SchemaFieldNode[]): string[] {
  const ids: string[] = [];
  for (const node of nodes) {
    if (node.children && node.children.length > 0) {
      ids.push(node.id);
      ids.push(...collectExpandableIds(node.children));
    }
  }
  return ids;
}

function getMaxVisibleDepth(
  nodes: SchemaFieldNode[],
  expandedSet: Set<string>,
): number {
  let max = 0;
  for (const node of nodes) {
    if (node.depth > max) max = node.depth;
    if (node.children && node.children.length > 0 && expandedSet.has(node.id)) {
      const childMax = getMaxVisibleDepth(node.children, expandedSet);
      if (childMax > max) max = childMax;
    }
  }
  return max;
}

export interface SchemaSectionProps {
  title: string;
  schemaText: string;
  viewMode: "visual" | "json";
  canWrite: boolean;
  monacoTheme: string;
  onChangeSchemaText: (nextText: string) => void;
  onSwitchToJson: () => void;
  headerExtra?: ReactNode;
  children?: ReactNode;
  flat?: boolean;
}

export function SchemaSection({
  title,
  schemaText,
  viewMode,
  canWrite,
  monacoTheme,
  onChangeSchemaText,
  onSwitchToJson,
  headerExtra,
  children,
  flat = false,
}: SchemaSectionProps) {
  const { t } = useI18n();
  const { token } = theme.useToken();

  const parsedSchema = useMemo(() => parseSchemaSafe(schemaText), [schemaText]);
  const nodes = useMemo(
    () => (parsedSchema ? jsonSchemaToFieldNodes(parsedSchema) : []),
    [parsedSchema],
  );
  const tableData = useMemo(() => stripEmptyChildren(nodes), [nodes]);
  const [expandedRowKeys, setExpandedRowKeys] = useState<string[]>(() =>
    collectExpandableIds(nodes),
  );

  // Auto-expand newly appearing parent rows (e.g. after AI extract or switching Playbook)
  const expandableSignature = useMemo(
    () => collectExpandableIds(nodes).join(","),
    [nodes],
  );
  useEffect(() => {
    if (!expandableSignature) return;
    const ids = expandableSignature.split(",");
    setExpandedRowKeys((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const id of ids) {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      return changed ? Array.from(next) : prev;
    });
  }, [expandableSignature]);

  const commitNodes = (nextNodes: SchemaFieldNode[]) => {
    const nextSchema = fieldNodesToJsonSchema(nextNodes);
    onChangeSchemaText(JSON.stringify(nextSchema, null, 2));
  };

  const handleAddRootField = () => {
    const newField: SchemaFieldNode = {
      id: `field-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      depth: 0,
      name: `field${nodes.length + 1}`,
      type: "string",
      required: true,
      description: "",
    };
    commitNodes([...nodes, newField]);
  };

  const handleAddChildField = (parent: SchemaFieldNode) => {
    const existingCount = parent.children?.length ?? 0;
    const child: SchemaFieldNode = {
      id: `${parent.id}.child-${Date.now()}`,
      depth: parent.depth + 1,
      name: `prop${existingCount + 1}`,
      type: "string",
      required: true,
      description: "",
    };
    setExpandedRowKeys((prev) =>
      prev.includes(parent.id) ? prev : [...prev, parent.id],
    );
    commitNodes(appendChildInTree(nodes, parent.id, child));
  };

  const maxVisibleDepth = useMemo(
    () => getMaxVisibleDepth(nodes, new Set(expandedRowKeys)),
    [nodes, expandedRowKeys],
  );
  // Dynamically widen the Name column when deeply nested so every row stays right-aligned and never overlaps Type
  const nameColWidth = Math.max(360, maxVisibleDepth * 16 + 200);
  const tableScrollX = nameColWidth + 168 + 72 + 260 + (canWrite ? 88 : 0);

  const columns: ColumnsType<SchemaFieldNode> = [
    {
      title: t("playbooks.schema.col.name"),
      dataIndex: "name",
      width: nameColWidth,
      render: (_: string, record) => {
        const leadingOffset = record.depth * 16 + 24;
        return (
          <Input
            size="small"
            disabled={!canWrite}
            value={record.name}
            onChange={(e) =>
              commitNodes(
                updateNodeInTree(nodes, record.id, (prev) => ({
                  ...prev,
                  name: e.target.value,
                })),
              )
            }
            style={{
              width: `calc(100% - ${leadingOffset}px)`,
            }}
          />
        );
      },
    },
    {
      title: t("playbooks.schema.col.type"),
      dataIndex: "type",
      width: 168,
      render: (_: SchemaFieldType, record) => (
        <Select<SchemaFieldType>
          size="small"
          disabled={!canWrite}
          value={record.type}
          options={TYPE_OPTIONS}
          style={{ width: 148 }}
          onChange={(nextType) =>
            commitNodes(
              updateNodeInTree(nodes, record.id, (prev) => ({
                ...prev,
                type: nextType,
                children:
                  nextType === "object" || nextType === "array<object>"
                    ? (prev.children ?? [])
                    : undefined,
              })),
            )
          }
        />
      ),
    },
    {
      title: t("playbooks.schema.col.required"),
      dataIndex: "required",
      width: 72,
      render: (_: boolean, record) => (
        <div style={{ paddingTop: 1 }}>
          <Switch
            size="small"
            disabled={!canWrite}
            checked={record.required}
            onChange={(checked) =>
              commitNodes(
                updateNodeInTree(nodes, record.id, (prev) => ({
                  ...prev,
                  required: checked,
                })),
              )
            }
          />
        </div>
      ),
    },
    {
      title: t("playbooks.schema.col.description"),
      dataIndex: "description",
      render: (_: string, record) => (
        <Input.TextArea
          size="small"
          autoSize={{ minRows: 1, maxRows: 4 }}
          disabled={!canWrite}
          value={record.description}
          onChange={(e) =>
            commitNodes(
              updateNodeInTree(nodes, record.id, (prev) => ({
                ...prev,
                description: e.target.value,
              })),
            )
          }
          style={{ resize: "none" }}
        />
      ),
    },
    ...(canWrite
      ? [
          {
            title: t("playbooks.col.actions"),
            key: "actions",
            fixed: "right" as const,
            width: 88,
            render: (_: unknown, record: SchemaFieldNode) => {
              const canHaveChildren =
                record.type === "object" || record.type === "array<object>";
              return (
                <Space size={2} style={{ marginLeft: -6 }}>
                  <Button
                    type="text"
                    size="small"
                    danger
                    icon={<DeleteOutlined />}
                    onClick={() =>
                      commitNodes(removeNodeInTree(nodes, record.id))
                    }
                  />
                  {canHaveChildren && (
                    <Button
                      type="text"
                      size="small"
                      icon={<PlusOutlined />}
                      onClick={() => handleAddChildField(record)}
                    />
                  )}
                </Space>
              );
            },
          },
        ]
      : []),
  ];

  const [addRowHovered, setAddRowHovered] = useState(false);

  const isEmpty = tableData.length === 0;

  const sectionContent =
    viewMode === "json" ? (
      <Editor
        height="280px"
        language="json"
        theme={monacoTheme}
        beforeMount={registerPlaycraftMonacoThemes}
        value={schemaText}
        onChange={(val) => onChangeSchemaText(val ?? "")}
        options={{
          readOnly: !canWrite,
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
    ) : !parsedSchema ? (
      <div
        style={{
          padding: "24px 16px",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 10,
        }}
      >
        <Text type="danger">{t("playbooks.schema.invalidJson")}</Text>
        <Button size="small" onClick={onSwitchToJson}>
          JSON
        </Button>
      </div>
    ) : (
      <div>
        <Table<SchemaFieldNode>
          className={
            isEmpty
              ? "pc-schema-table pc-schema-table-empty"
              : "pc-schema-table"
          }
          rowKey="id"
          size="middle"
          tableLayout="fixed"
          scroll={{ x: tableScrollX }}
          pagination={false}
          dataSource={tableData}
          columns={columns}
          expandable={{
            indentSize: 16,
            expandedRowKeys,
            onExpandedRowsChange: (keys) =>
              setExpandedRowKeys(keys.map(String)),
          }}
        />
        {canWrite && (
          <button
            type="button"
            onClick={handleAddRootField}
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
            <span>{t("playbooks.schema.addField")}</span>
          </button>
        )}
      </div>
    );

  if (flat) {
    return (
      <div
        style={{
          border: `1px solid ${token.colorBorderSecondary}`,
          borderRadius: token.borderRadiusLG,
          background: token.colorBgContainer,
          overflow: "hidden",
        }}
      >
        {children ?? sectionContent}
      </div>
    );
  }

  return (
    <Collapse
      defaultActiveKey={["section"]}
      style={{
        borderRadius: token.borderRadiusLG,
        background: token.colorFillAlter,
        borderColor: token.colorBorderSecondary,
        overflow: "hidden",
      }}
      items={[
        {
          key: "section",
          label: (
            <Text strong style={{ fontSize: 14 }}>
              {title}
            </Text>
          ),
          extra: headerExtra,
          styles: {
            header: { padding: "10px 16px" },
            body: {
              padding: 0,
              background: token.colorBgContainer,
            },
          },
          children: children ?? sectionContent,
        },
      ]}
    />
  );
}

export function SchemaIcon({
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
        d="M5.25 2.5C4.15 2.5 3.75 3.1 3.75 4.25v2c0 .9-.45 1.5-1.5 1.75 1.05.25 1.5.85 1.5 1.75v2c0 1.15.4 1.75 1.5 1.75M10.75 2.5c1.1 0 1.5.6 1.5 1.75v2c0 .9.45 1.5 1.5 1.75-1.05.25-1.5.85-1.5 1.75v2c0 1.15-.4 1.75-1.5 1.75"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M6.25 6.25h3.5M6.25 9.75h2.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function SchemaPanelCard({
  inputSchemaText,
  outputSchemaText,
  canWrite,
  aiExtracting,
  aiSidebarOpen = false,
  onOpenAiSidebar,
  onChangeInputSchemaText,
  onChangeOutputSchemaText,
  onAiExtract,
}: SchemaPanelCardProps) {
  const { t } = useI18n();
  const { mode } = useThemeMode();
  const { token } = theme.useToken();
  const monacoTheme = getPlaycraftMonacoTheme(mode);

  const [viewMode, setViewMode] = useState<"visual" | "json">("visual");
  const [hoveredView, setHoveredView] = useState<"visual" | "json" | null>(
    null,
  );

  useEffect(() => {
    ensureSchemaTableStyle();
  }, []);

  return (
    <Card
      title={
        <Space size={6}>
          <SchemaIcon size={14} color={token.colorTextSecondary} />
          <span>{t("playbooks.step.schema")}</span>
        </Space>
      }
      extra={
        <Space size={8}>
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
              const isActive = viewMode === m;
              const isHovered = hoveredView === m;
              return (
                <button
                  key={m}
                  type="button"
                  aria-label={m === "visual" ? "Visual editor" : "JSON Schema"}
                  aria-pressed={isActive}
                  onMouseEnter={() => setHoveredView(m)}
                  onMouseLeave={() => setHoveredView(null)}
                  onClick={() => setViewMode(m)}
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
                    boxShadow: isActive ? token.boxShadowTertiary : "none",
                    transform:
                      isHovered && !isActive ? "scale(1.06)" : "scale(1)",
                    transition:
                      "background-color 0.15s ease, color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease",
                  }}
                >
                  <SchemaViewIcon mode={m} />
                </button>
              );
            })}
          </div>
          {canWrite && (
            <Tooltip title="重新生成">
              <Button
                type="text"
                size="small"
                aria-label="重新生成"
                icon={<AiSparkleIcon size={16} tone="gradient" />}
                loading={aiExtracting}
                onClick={onAiExtract}
              />
            </Tooltip>
          )}
        </Space>
      }
      style={{
        position: "relative",
        borderRadius: token.borderRadiusLG,
        overflow: "hidden",
      }}
      styles={{
        header: { height: 48, minHeight: 48, padding: "0 24px" },
        body: { padding: "0 24px 24px" },
      }}
    >
      <Tabs
        defaultActiveKey="input"
        items={[
          {
            key: "input",
            label: t("playbooks.schema.inputTitle"),
            children: (
              <SchemaSection
                flat
                title={t("playbooks.schema.inputTitle")}
                schemaText={inputSchemaText}
                viewMode={viewMode}
                canWrite={canWrite}
                monacoTheme={monacoTheme}
                onChangeSchemaText={onChangeInputSchemaText}
                onSwitchToJson={() => setViewMode("json")}
              />
            ),
          },
          {
            key: "output",
            label: t("playbooks.schema.outputTitle"),
            children: (
              <SchemaSection
                flat
                title={t("playbooks.schema.outputTitle")}
                schemaText={outputSchemaText}
                viewMode={viewMode}
                canWrite={canWrite}
                monacoTheme={monacoTheme}
                onChangeSchemaText={onChangeOutputSchemaText}
                onSwitchToJson={() => setViewMode("json")}
              />
            ),
          },
        ]}
      />
      {aiExtracting && <CardLoadingOverlay />}
    </Card>
  );
}
