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
import type { ColumnsType } from "antd/es/table";
import { useI18n } from "../../preferences/I18nContext.tsx";
import { CODE_FONT_FAMILY } from "../../utils/monacoTheme.ts";

const { Text } = Typography;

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
      render: (_val, record) =>
        record.connectorVersion !== undefined ? (
          <Tag style={{ marginInlineEnd: 0 }}>v{record.connectorVersion}</Tag>
        ) : (
          "—"
        ),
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
      render: (_val, record) =>
        record.playbookVersion !== undefined ? (
          <Tag style={{ marginInlineEnd: 0 }}>v{record.playbookVersion}</Tag>
        ) : (
          "—"
        ),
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

  const cardStyle = {
    borderRadius: token.borderRadiusLG,
    overflow: "hidden" as const,
  };
  const cardStyles = {
    header: {
      minHeight: 48,
      padding: "0 20px",
      marginBottom: 0,
    },
    body: { padding: 0 },
  };

  return (
    <>
      {connectors.length > 0 && (
        <Card
          title={
            <Space size={6}>
              <ApiOutlined
                style={{ fontSize: 13, color: token.colorTextSecondary }}
              />
              <span>{t("menu.connectors")}</span>
            </Space>
          }
          style={cardStyle}
          styles={cardStyles}
        >
          <Table<PlaybookConnectorBinding>
            rowKey={(r) => `${r.connectorId}:${r.alias}`}
            size="small"
            pagination={false}
            scroll={{ x: "max-content" }}
            dataSource={connectors}
            columns={connectorColumns}
          />
        </Card>
      )}

      {playbooks.length > 0 && (
        <Card
          title={
            <Space size={6}>
              <FunctionOutlined
                style={{ fontSize: 13, color: token.colorTextSecondary }}
              />
              <span>{t("playbooks.deps.title")}</span>
            </Space>
          }
          style={cardStyle}
          styles={cardStyles}
        >
          <Table<PlaybookDependencyBinding>
            rowKey={(r) => `${r.playbookId}:${r.alias}`}
            size="small"
            pagination={false}
            scroll={{ x: "max-content" }}
            dataSource={playbooks}
            columns={playbookColumns}
          />
        </Card>
      )}

      {models.length > 0 && (
        <Card
          title={
            <Space size={6}>
              <ThunderboltOutlined
                style={{ fontSize: 13, color: token.colorTextSecondary }}
              />
              <span>{t("playbooks.models.title")}</span>
            </Space>
          }
          style={cardStyle}
          styles={cardStyles}
        >
          <Table<PlaybookModelBinding>
            rowKey="alias"
            size="small"
            pagination={false}
            scroll={{ x: "max-content" }}
            dataSource={models}
            columns={modelColumns}
          />
        </Card>
      )}
    </>
  );
}
