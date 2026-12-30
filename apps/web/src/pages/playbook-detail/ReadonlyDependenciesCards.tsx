import {
  ApiOutlined,
  FunctionOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import type {
  PlaybookConnectorBinding,
  PlaybookDependencyBinding,
  PlaybookModelBinding,
} from "@pc/shared";
import { Card, Space, Table, Tag, Typography, theme } from "antd";
import type { ColumnsType, TableProps } from "antd/es/table";
import type { ReactNode } from "react";
import { useI18n } from "../../preferences/I18nContext.tsx";
import { CODE_FONT_FAMILY } from "../../utils/monacoTheme.ts";

const { Text } = Typography;

function renderVersionTag(version?: number) {
  return version !== undefined ? (
    <Tag style={{ marginInlineEnd: 0 }}>v{version}</Tag>
  ) : (
    "—"
  );
}

interface DependencyCardProps<T extends object> {
  readonly icon: ReactNode;
  readonly title: string;
  readonly rowKey: TableProps<T>["rowKey"];
  readonly dataSource: T[];
  readonly columns: ColumnsType<T>;
}

function DependencyCard<T extends object>({
  icon,
  title,
  rowKey,
  dataSource,
  columns,
}: DependencyCardProps<T>) {
  const { token } = theme.useToken();
  if (dataSource.length === 0) return null;

  return (
    <Card
      title={
        <Space size={6}>
          {icon}
          <span>{title}</span>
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
      <Table<T>
        rowKey={rowKey}
        size="small"
        pagination={false}
        scroll={{ x: "max-content" }}
        dataSource={dataSource}
        columns={columns}
      />
    </Card>
  );
}

export interface ReadonlyDependenciesCardsProps {
  readonly connectors: PlaybookConnectorBinding[];
  readonly playbooks: PlaybookDependencyBinding[];
  readonly models: PlaybookModelBinding[];
}

export function ReadonlyDependenciesCards({
  connectors,
  playbooks,
  models,
}: ReadonlyDependenciesCardsProps) {
  const { t } = useI18n();
  const { token } = theme.useToken();

  const connectorColumns: ColumnsType<PlaybookConnectorBinding> = [
    {
      title: t("connectors.col.name"),
      dataIndex: "connectorName",
      render: (_val, record) => (
        <Text strong style={{ fontSize: 13 }}>
          {record.connectorName ?? record.alias}
        </Text>
      ),
    },
    {
      title: t("connectors.col.code"),
      dataIndex: "connectorCode",
      render: (_val, record) => (
        <Text
          type="secondary"
          style={{ fontSize: 13, fontFamily: CODE_FONT_FAMILY }}
        >
          {record.connectorCode ?? record.alias}
        </Text>
      ),
    },
    {
      title: t("connectors.col.version"),
      dataIndex: "connectorVersion",
      width: 140,
      render: (_val, record) => renderVersionTag(record.connectorVersion),
    },
  ];

  const playbookColumns: ColumnsType<PlaybookDependencyBinding> = [
    {
      title: t("playbooks.col.name"),
      dataIndex: "playbookName",
      render: (_val, record) => (
        <Text strong style={{ fontSize: 13 }}>
          {record.playbookName ?? record.alias}
        </Text>
      ),
    },
    {
      title: t("playbooks.col.code"),
      dataIndex: "playbookCode",
      render: (_val, record) => (
        <Text
          type="secondary"
          style={{ fontSize: 13, fontFamily: CODE_FONT_FAMILY }}
        >
          {record.playbookCode ?? record.alias}
        </Text>
      ),
    },
    {
      title: t("playbooks.deps.colVersion"),
      dataIndex: "playbookVersion",
      width: 140,
      render: (_val, record) => renderVersionTag(record.playbookVersion),
    },
  ];

  const modelColumns: ColumnsType<PlaybookModelBinding> = [
    {
      title: t("playbooks.models.colName"),
      dataIndex: "modelName",
      render: (_val, record) => (
        <Text strong style={{ fontSize: 13 }}>
          {record.modelName ?? record.modelId}
        </Text>
      ),
    },
    {
      title: t("playbooks.models.colProvider"),
      dataIndex: "providerName",
      render: (_val, record) => (
        <Space size={6}>
          <Text style={{ fontSize: 13 }}>
            {record.providerName ?? record.providerCode ?? record.providerId}
          </Text>
          {record.providerCode && (
            <Tag style={{ marginInlineEnd: 0 }}>{record.providerCode}</Tag>
          )}
        </Space>
      ),
    },
    {
      title: t("playbooks.models.colModelId"),
      dataIndex: "alias",
      render: (_val, record) => (
        <Text
          type="secondary"
          style={{ fontSize: 13, fontFamily: CODE_FONT_FAMILY }}
        >
          {record.alias}
        </Text>
      ),
    },
  ];

  const iconStyle = { fontSize: 13, color: token.colorTextSecondary };

  return (
    <>
      <DependencyCard
        icon={<ApiOutlined style={iconStyle} />}
        title={t("menu.connectors")}
        rowKey={(r) => `${r.connectorId}:${r.alias}`}
        dataSource={connectors}
        columns={connectorColumns}
      />

      <DependencyCard
        icon={<FunctionOutlined style={iconStyle} />}
        title={t("playbooks.deps.title")}
        rowKey={(r) => `${r.playbookId}:${r.alias}`}
        dataSource={playbooks}
        columns={playbookColumns}
      />

      <DependencyCard
        icon={<ThunderboltOutlined style={iconStyle} />}
        title={t("playbooks.models.title")}
        rowKey="alias"
        dataSource={models}
        columns={modelColumns}
      />
    </>
  );
}
