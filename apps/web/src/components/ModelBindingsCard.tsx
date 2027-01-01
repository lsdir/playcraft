import {
  DeleteOutlined,
  PlusOutlined,
  SearchOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import {
  type ModelOptionItem,
  type PlaybookModelBinding,
  formatPlaybookModelAlias,
} from "@pc/shared";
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
  Typography,
  theme,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useEffect, useMemo, useState } from "react";
import { fetchModelOptions } from "../api/admin.ts";
import { updatePlaybookDraft } from "../api/playbooks.ts";
import { useI18n } from "../preferences/I18nContext.tsx";

const { Text } = Typography;

export interface ModelBindingsCardProps {
  playbookId: string;
  bindings: PlaybookModelBinding[];
  canWrite: boolean;
  onChangeBindings: (next: PlaybookModelBinding[]) => void;
  embedded?: boolean;
}

export function ModelBindingsCard({
  playbookId,
  bindings,
  canWrite,
  onChangeBindings,
  embedded = false,
}: ModelBindingsCardProps) {
  const { t } = useI18n();
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();

  const [available, setAvailable] = useState<ModelOptionItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [pendingAliases, setPendingAliases] = useState<Set<string>>(new Set());
  const [addRowHovered, setAddRowHovered] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadingList(true);
    void fetchModelOptions({ modelType: "chat" })
      .then((groups) => {
        if (!active) return;
        const flat = groups.flatMap((g) => g.models);
        setAvailable(flat);
      })
      .finally(() => {
        if (active) setLoadingList(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const availableByAlias = useMemo(
    () =>
      new Map(
        available.map((m) => [
          formatPlaybookModelAlias(m.modelId, m.providerCode),
          m,
        ]),
      ),
    [available],
  );

  const boundAliases = useMemo(
    () => new Set(bindings.map((b) => b.alias)),
    [bindings],
  );

  const filteredCandidates = useMemo(() => {
    const kw = searchText.trim().toLowerCase();
    return available.filter((m) => {
      const alias = formatPlaybookModelAlias(m.modelId, m.providerCode);
      if (boundAliases.has(alias)) return false;
      if (!kw) return true;
      return (
        m.name.toLowerCase().includes(kw) ||
        m.modelId.toLowerCase().includes(kw) ||
        m.providerName.toLowerCase().includes(kw) ||
        m.providerCode.toLowerCase().includes(kw)
      );
    });
  }, [available, boundAliases, searchText]);

  const togglePending = (alias: string) => {
    setPendingAliases((prev) => {
      const next = new Set(prev);
      if (next.has(alias)) next.delete(alias);
      else next.add(alias);
      return next;
    });
  };

  const persistBindings = async (next: PlaybookModelBinding[]) => {
    setSaving(true);
    try {
      await updatePlaybookDraft(playbookId, {
        design: { dependencies: { models: next } },
      });
      onChangeBindings(next);
    } finally {
      setSaving(false);
    }
  };

  const resetPicker = () => {
    setPendingAliases(new Set());
    setSearchText("");
    setPickerOpen(false);
  };

  const handleConfirmAdd = async () => {
    if (pendingAliases.size === 0) return;
    const toAdd: PlaybookModelBinding[] = [];
    for (const alias of pendingAliases) {
      const option = availableByAlias.get(alias);
      if (!option) continue;
      toAdd.push({
        alias,
        providerId: option.providerId,
        modelId: option.modelId,
        providerCode: option.providerCode,
        providerName: option.providerName,
        modelName: option.name,
      });
    }
    if (toAdd.length > 0) {
      await persistBindings([...bindings, ...toAdd]);
      message.success(t("playbooks.models.msgAdded", { count: toAdd.length }));
    }
    resetPicker();
  };

  const handleRemove = async (alias: string) => {
    const next = bindings.filter((b) => b.alias !== alias);
    await persistBindings(next);
    message.success(t("playbooks.models.msgRemoved"));
  };

  const columns: ColumnsType<PlaybookModelBinding> = [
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
      dataIndex: "modelId",
      render: (_val, record) => (
        <Text
          type="secondary"
          style={{ fontSize: 13, fontFamily: "monospace" }}
        >
          {record.alias}
        </Text>
      ),
    },
    ...(canWrite
      ? [
          {
            title: t("connectors.col.actions"),
            key: "actions",
            fixed: "right" as const,
            width: 80,
            render: (_: unknown, record: PlaybookModelBinding) => (
              <Button
                type="text"
                size="small"
                danger
                loading={saving}
                icon={<DeleteOutlined />}
                onClick={() => void handleRemove(record.alias)}
              />
            ),
          },
        ]
      : []),
  ];

  const pickerContent = (
    <div style={{ width: 340 }}>
      <Input
        allowClear
        autoFocus
        size="small"
        prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
        value={searchText}
        placeholder={t("playbooks.models.searchPlaceholder")}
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
              {t("playbooks.models.loading")}
            </Text>
          </div>
        ) : filteredCandidates.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t("playbooks.models.empty")}
            style={{ marginBlock: 12 }}
          />
        ) : (
          filteredCandidates.map((m) => {
            const alias = formatPlaybookModelAlias(m.modelId, m.providerCode);
            const checked = pendingAliases.has(alias);
            return (
              <button
                key={alias}
                type="button"
                onClick={() => togglePending(alias)}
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
                      {m.name}
                    </Text>
                    <Text
                      type="secondary"
                      ellipsis
                      style={{ display: "block", fontSize: 11.5 }}
                    >
                      {m.modelId}
                    </Text>
                  </div>
                </Space>
                <Tag style={{ marginInlineEnd: 0, flexShrink: 0 }}>
                  {m.providerCode}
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
          {t("playbooks.models.selectedCount", { count: pendingAliases.size })}
        </Text>
        <Space size={6}>
          <Button size="small" onClick={resetPicker}>
            {t("common.cancel")}
          </Button>
          <Button
            size="small"
            type="primary"
            loading={saving}
            disabled={pendingAliases.size === 0}
            onClick={() => void handleConfirmAdd()}
          >
            {t("playbooks.models.confirmAdd")}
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
      <Table<PlaybookModelBinding>
        className={
            bindings.length === 0
              ? "pc-schema-table pc-schema-table-empty"
              : "pc-schema-table"
          }
          rowKey="alias"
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
              if (nextOpen) setPickerOpen(true);
              else resetPicker();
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
              <span>{t("playbooks.models.addButton")}</span>
            </button>
          </Popover>
        )}
      </div>
  );

  if (embedded) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <Space size={6}>
          <ThunderboltOutlined
            style={{ fontSize: 13, color: token.colorTextSecondary }}
          />
          <Text strong style={{ fontSize: 13 }}>
            {t("playbooks.models.title")}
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
          <ThunderboltOutlined
            style={{ fontSize: 13, color: token.colorTextSecondary }}
          />
          <span>{t("playbooks.models.title")}</span>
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
