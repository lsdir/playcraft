import { Table, Tag, Typography, theme } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useMemo } from "react";
import { useI18n } from "../../preferences/I18nContext.tsx";
import {
  type SchemaFieldNode,
  jsonSchemaToFieldNodes,
} from "../../utils/jsonSchemaTree.ts";
import { CODE_FONT_FAMILY } from "../../utils/monacoTheme.ts";

const { Text } = Typography;

export const DETAIL_LAYOUT_CSS = `
.pc-detail-overview-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
  gap: 16px;
  align-items: stretch;
}
.pc-detail-right-col {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  height: 100%;
}
@media (max-width: 1120px) {
  .pc-detail-overview-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
`;

export function ensureDetailLayoutStyle(): void {
  if (typeof document === "undefined") return;
  let style = document.querySelector<HTMLStyleElement>(
    "style[data-pc-detail-layout]",
  );
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("data-pc-detail-layout", "true");
    document.head.appendChild(style);
  }
  style.textContent = DETAIL_LAYOUT_CSS;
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

export function CodeTagIcon({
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

function collectAllNodeIds(nodes: SchemaFieldNode[]): string[] {
  const keys: string[] = [];
  const walk = (list: SchemaFieldNode[]) => {
    for (const node of list) {
      if (node.children && node.children.length > 0) {
        keys.push(node.id);
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return keys;
}

export function ReadonlySchemaSection({
  title,
  schema,
  showTopBorder,
}: {
  title: string;
  schema: Record<string, unknown>;
  showTopBorder?: boolean;
}) {
  const { t } = useI18n();
  const { token } = theme.useToken();
  const nodes = useMemo(() => jsonSchemaToFieldNodes(schema), [schema]);
  const defaultExpanded = useMemo(() => collectAllNodeIds(nodes), [nodes]);

  const columns: ColumnsType<SchemaFieldNode> = [
    {
      title: t("playbooks.schema.col.name"),
      dataIndex: "name",
      width: 220,
      render: (name: string) => (
        <Text
          style={{
            fontFamily: CODE_FONT_FAMILY,
            fontSize: 12.5,
            fontWeight: 500,
          }}
        >
          {name}
        </Text>
      ),
    },
    {
      title: t("playbooks.schema.col.type"),
      dataIndex: "type",
      width: 140,
      render: (type: string) => (
        <Tag
          style={{
            marginInlineEnd: 0,
            fontFamily: CODE_FONT_FAMILY,
            fontSize: 11.5,
            borderRadius: 4,
          }}
        >
          {type}
        </Tag>
      ),
    },
    {
      title: t("playbooks.schema.col.required"),
      dataIndex: "required",
      width: 82,
      render: (required: boolean) => (
        <Tag
          color={required ? "blue" : "default"}
          style={{
            marginInlineEnd: 0,
            fontSize: 11.5,
            borderRadius: 4,
          }}
        >
          {required
            ? t("playbooks.detail.requiredYes")
            : t("playbooks.detail.requiredNo")}
        </Tag>
      ),
    },
    {
      title: t("playbooks.schema.col.description"),
      dataIndex: "description",
      render: (desc: string) => (
        <Text type="secondary" style={{ fontSize: 13 }}>
          {desc || "—"}
        </Text>
      ),
    },
  ];

  return (
    <div
      style={{
        borderTop: showTopBorder
          ? `1px solid ${token.colorBorderSecondary}`
          : undefined,
      }}
    >
      <div
        style={{
          padding: "10px 20px",
          background: token.colorFillAlter,
          borderBottom: `1px solid ${token.colorBorderSecondary}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <Text strong style={{ fontSize: 13 }}>
          {title}
        </Text>
      </div>
      {nodes.length === 0 ? (
        <div style={{ padding: "18px 20px" }}>
          <Text type="secondary" style={{ fontSize: 13 }}>
            {t("playbooks.schema.empty")}
          </Text>
        </div>
      ) : (
        <Table<SchemaFieldNode>
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={nodes}
          columns={columns}
          expandable={{ defaultExpandedRowKeys: defaultExpanded }}
        />
      )}
    </div>
  );
}
