import {
  ApiOutlined,
  DeleteOutlined,
  PlusOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import type { PlaybookConnectorBinding } from "@pc/shared";
import {
  App as AntdApp,
  Button,
  Card,
  Checkbox,
  Empty,
  Input,
  Popover,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useEffect, useMemo, useState } from "react";
import { type ConnectorItem, fetchConnectors } from "../api/connectors.ts";
import { updatePlaybookDraft } from "../api/playbooks.ts";
import { useI18n } from "../preferences/I18nContext.tsx";

const { Text } = Typography;

export interface ConnectorBindingsCardProps {
  playbookId: string;
  bindings: PlaybookConnectorBinding[];
  canWrite: boolean;
  onChangeBindings: (next: PlaybookConnectorBinding[]) => void;
  embedded?: boolean;
}

export function ConnectorBindingsCard({
  playbookId,
  bindings,
  canWrite,
  onChangeBindings,
  embedded = false,
}: ConnectorBindingsCardProps) {
  const { t } = useI18n();
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();

  const [available, setAvailable] = useState<ConnectorItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [addRowHovered, setAddRowHovered] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadingList(true);
    void fetchConnectors({
      status: "enabled",
      usableOnly: true,
      page: 1,
      pageSize: 100,
    })
      .then((res) => {
        if (!active) return;
        setAvailable(res.items.filter((c) => c.activeVersion !== null));
      })
      .finally(() => {
        if (active) setLoadingList(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const boundIds = useMemo(
    () => new Set(bindings.map((b) => b.connectorId)),
    [bindings],
  );

  const filteredCandidates = useMemo(() => {
    const kw = searchText.trim().toLowerCase();
    return available.filter((c) => {
      if (boundIds.has(c.id)) return false;
      if (!kw) return true;
      return (
        c.name.toLowerCase().includes(kw) || c.code.toLowerCase().includes(kw)
      );
    });
  }, [available, boundIds, searchText]);

  const togglePending = (id: string) => {
    setPendingIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const persistBindings = async (next: PlaybookConnectorBinding[]) => {
    setSaving(true);
    try {
      await updatePlaybookDraft(playbookId, {
        design: { dependencies: { connectors: next } },
      });
      onChangeBindings(next);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmAdd = async () => {
    if (pendingIds.size === 0) return;
    setSaving(true);
    try {
      const toAdd: PlaybookConnectorBinding[] = [];
      for (const connId of pendingIds) {
        const conn = available.find((c) => c.id === connId);
        if (!conn || !conn.activeVersionId || conn.activeVersion === null) {
          continue;
        }
        toAdd.push({
          alias: conn.code,
          connectorId: conn.id,
          connectorVersionId: conn.activeVersionId,
          connectorCode: conn.code,
          connectorName: conn.name,
          connectorVersion: conn.activeVersion,
          type: conn.type,
        });
      }
      if (toAdd.length > 0) {
        const next = [...bindings, ...toAdd];
        await updatePlaybookDraft(playbookId, {
          design: { dependencies: { connectors: next } },
        });
        onChangeBindings(next);
        message.success(
          t("connectors.bindings.msgAdded", { count: toAdd.length }),
        );
      }
      setPendingIds(new Set());
      setSearchText("");
      setPickerOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (connectorId: string) => {
    const next = bindings.filter((b) => b.connectorId !== connectorId);
    await persistBindings(next);
    message.success(t("connectors.bindings.msgRemoved"));
  };

  const handleUpgrade = async (
    binding: PlaybookConnectorBinding,
    latestConn: ConnectorItem,
  ) => {
    if (!latestConn.activeVersionId || latestConn.activeVersion === null) {
      message.error(t("connectors.bindings.noActiveVersion"));
      return;
    }
    setSaving(true);
    try {
      const next = bindings.map((b) =>
        b.connectorId === binding.connectorId
          ? {
              ...b,
              connectorVersionId: latestConn.activeVersionId as string,
              connectorVersion: latestConn.activeVersion as number,
              connectorName: latestConn.name,
              connectorCode: latestConn.code,
            }
          : b,
      );
      await updatePlaybookDraft(playbookId, {
        design: { dependencies: { connectors: next } },
      });
      onChangeBindings(next);
      message.success(
        t("connectors.bindings.msgUpgraded", {
          version: latestConn.activeVersion,
        }),
      );
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnsType<PlaybookConnectorBinding> = [
    {
      title: t("connectors.col.name"),
      dataIndex: "connectorName",
      render: (_val, record) => (
        <Text strong style={{ fontSize: 13 }}>
          {record.connectorName ?? record.connectorCode ?? record.alias}
        </Text>
      ),
    },
    {
      title: t("connectors.col.code"),
      dataIndex: "connectorCode",
      render: (_val, record) => (
        <Text type="secondary" style={{ fontSize: 13 }}>
          {record.connectorCode ?? record.alias}
        </Text>
      ),
    },
    {
      title: t("connectors.col.version"),
      dataIndex: "connectorVersion",
      width: 220,
      render: (_val, record) => {
        const latest = available.find((c) => c.id === record.connectorId);
        const hasUpgrade =
          latest !== undefined &&
          latest.activeVersion !== null &&
          record.connectorVersion !== undefined &&
          latest.activeVersion > record.connectorVersion;
        if (hasUpgrade && latest && latest.activeVersion !== null) {
          return (
            <Space size={6}>
              <Tooltip title={t("connectors.bindings.newVersionTooltip")}>
                <Tag color="warning" style={{ marginInlineEnd: 0 }}>
                  v{record.connectorVersion} → v{latest.activeVersion}
                </Tag>
              </Tooltip>
              {canWrite && (
                <Button
                  size="small"
                  type="link"
                  loading={saving}
                  style={{ paddingInline: 0 }}
                  onClick={() => void handleUpgrade(record, latest)}
                >
                  {t("connectors.bindings.upgradeTo", {
                    version: latest.activeVersion,
                  })}
                </Button>
              )}
            </Space>
          );
        }
        return record.connectorVersion !== undefined ? (
          <Tag style={{ marginInlineEnd: 0 }}>v{record.connectorVersion}</Tag>
        ) : (
          "-"
        );
      },
    },
    ...(canWrite
      ? [
          {
            title: t("connectors.col.actions"),
            key: "actions",
            fixed: "right" as const,
            width: 80,
            render: (_: unknown, record: PlaybookConnectorBinding) => (
              <Button
                type="text"
                size="small"
                danger
                loading={saving}
                icon={<DeleteOutlined />}
                onClick={() => void handleRemove(record.connectorId)}
              />
            ),
          },
        ]
      : []),
  ];

  const pickerContent = (
    <div style={{ width: 320 }}>
      <Input
        allowClear
        autoFocus
        size="small"
        prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
        value={searchText}
        placeholder={t("connectors.placeholder.search")}
        onChange={(e) => setSearchText(e.target.value)}
        style={{ marginBottom: 8 }}
      />
      <div
        style={{
          maxHeight: 240,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: 2,
        }}
      >
        {loadingList ? (
          <div style={{ padding: "16px 0", textAlign: "center" }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {t("connectors.bindings.loading")}
            </Text>
          </div>
        ) : filteredCandidates.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t("connectors.bindings.empty")}
            style={{ marginBlock: 12 }}
          />
        ) : (
          filteredCandidates.map((conn) => {
            const checked = pendingIds.has(conn.id);
            return (
              <button
                key={conn.id}
                type="button"
                onClick={() => togglePending(conn.id)}
                style={{
                  width: "100%",
                  border: "none",
                  borderRadius: token.borderRadiusSM,
                  background: checked ? token.colorPrimaryBg : "transparent",
                  padding: "7px 8px",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  textAlign: "left",
                }}
              >
                <Space size={8} style={{ minWidth: 0 }}>
                  <Checkbox checked={checked} />
                  <div style={{ minWidth: 0 }}>
                    <Text
                      strong
                      ellipsis
                      style={{ display: "block", fontSize: 13 }}
                    >
                      {conn.name}
                    </Text>
                    <Text
                      type="secondary"
                      ellipsis
                      style={{ display: "block", fontSize: 11.5 }}
                    >
                      {conn.code}
                    </Text>
                  </div>
                </Space>
                <Tag style={{ marginInlineEnd: 0, flexShrink: 0 }}>
                  v{conn.activeVersion}
                </Tag>
              </button>
            );
          })
        )}
      </div>
      <div
        style={{
          marginTop: 8,
          paddingTop: 8,
          borderTop: `1px solid ${token.colorBorderSecondary}`,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <Text type="secondary" style={{ fontSize: 12 }}>
          {t("connectors.bindings.selectedCount", { count: pendingIds.size })}
        </Text>
        <Space size={6}>
          <Button
            size="small"
            onClick={() => {
              setPendingIds(new Set());
              setSearchText("");
              setPickerOpen(false);
            }}
          >
            {t("common.cancel")}
          </Button>
          <Button
            size="small"
            type="primary"
            loading={saving}
            disabled={pendingIds.size === 0}
            onClick={() => void handleConfirmAdd()}
          >
            {t("connectors.bindings.add")}
          </Button>
        </Space>
      </div>
    </div>
  );

  const tableContent = (
    <div
      style={{
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadiusLG,
        overflow: "hidden",
      }}
    >
      <Table<PlaybookConnectorBinding>
        className={
            bindings.length === 0
              ? "pc-schema-table pc-schema-table-empty"
              : "pc-schema-table"
          }
          rowKey="connectorId"
          size="middle"
          scroll={{ x: "max-content" }}
          pagination={false}
          dataSource={bindings}
          columns={columns}
        />
        {canWrite && (
          <Popover
            trigger="click"
            placement="top"
            open={pickerOpen}
            onOpenChange={(nextOpen) => {
              setPickerOpen(nextOpen);
              if (!nextOpen) {
                setPendingIds(new Set());
                setSearchText("");
              }
            }}
            content={pickerContent}
          >
            <button
              type="button"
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
              <span>{t("connectors.bindings.addConnector")}</span>
            </button>
          </Popover>
        )}
      </div>
  );

  if (embedded) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <Space size={6}>
          <ApiOutlined
            style={{ fontSize: 13, color: token.colorTextSecondary }}
          />
          <Text strong style={{ fontSize: 13 }}>
            {t("menu.connectors")}
          </Text>
        </Space>
        {tableContent}
      </div>
    );
  }

  return (
    <Card
      title={
        <Space size={6}>
          <ApiOutlined
            style={{ fontSize: 13, color: token.colorTextSecondary }}
          />
          <span>{t("menu.connectors")}</span>
        </Space>
      }
      style={{ borderRadius: token.borderRadiusLG }}
      styles={{
        header: { height: 48, minHeight: 48, padding: "0 24px" },
        body: { padding: 24 },
      }}
    >
      {tableContent}
    </Card>
  );
}
