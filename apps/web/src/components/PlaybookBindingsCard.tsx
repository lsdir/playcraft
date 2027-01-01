import {
  DeleteOutlined,
  FunctionOutlined,
  PlusOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import type { PlaybookDependencyBinding, PlaybookItem } from "@pc/shared";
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
import { fetchPlaybooks, updatePlaybookDraft } from "../api/playbooks.ts";
import { useI18n } from "../preferences/I18nContext.tsx";

const { Text } = Typography;

export interface PlaybookBindingsCardProps {
  playbookId: string;
  bindings: PlaybookDependencyBinding[];
  canWrite: boolean;
  onChangeBindings: (next: PlaybookDependencyBinding[]) => void;
  embedded?: boolean;
}

export function PlaybookBindingsCard({
  playbookId,
  bindings,
  canWrite,
  onChangeBindings,
  embedded = false,
}: PlaybookBindingsCardProps) {
  const { t } = useI18n();
  const { message } = AntdApp.useApp();
  const { token } = theme.useToken();

  const [available, setAvailable] = useState<PlaybookItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [addRowHovered, setAddRowHovered] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadingList(true);
    void fetchPlaybooks({
      status: "published",
      page: 1,
      pageSize: 100,
    })
      .then((res) => {
        if (!active) return;
        setAvailable(
          res.items.filter(
            (p) => p.activeVersionId !== null && p.activeVersion !== null,
          ),
        );
      })
      .finally(() => {
        if (active) setLoadingList(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const availableById = useMemo(
    () => new Map(available.map((p) => [p.id, p])),
    [available],
  );

  const boundIds = useMemo(
    () => new Set(bindings.map((b) => b.playbookId)),
    [bindings],
  );

  const filteredCandidates = useMemo(() => {
    const kw = searchText.trim().toLowerCase();
    return available.filter((p) => {
      if (boundIds.has(p.id)) return false;
      if (!kw) return true;
      return (
        p.name.toLowerCase().includes(kw) || p.code.toLowerCase().includes(kw)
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

  const persistBindings = async (next: PlaybookDependencyBinding[]) => {
    setSaving(true);
    try {
      await updatePlaybookDraft(playbookId, {
        design: { dependencies: { playbooks: next } },
      });
      onChangeBindings(next);
    } finally {
      setSaving(false);
    }
  };

  const resetPicker = () => {
    setPendingIds(new Set());
    setSearchText("");
    setPickerOpen(false);
  };

  const handleConfirmAdd = async () => {
    if (pendingIds.size === 0) return;
    const toAdd: PlaybookDependencyBinding[] = [];
    for (const targetId of pendingIds) {
      const pb = availableById.get(targetId);
      if (!pb || !pb.activeVersionId || pb.activeVersion === null) {
        continue;
      }
      toAdd.push({
        alias: pb.code,
        playbookId: pb.id,
        playbookVersionId: pb.activeVersionId,
        playbookCode: pb.code,
        playbookName: pb.name,
        playbookVersion: pb.activeVersion,
      });
    }
    if (toAdd.length > 0) {
      await persistBindings([...bindings, ...toAdd]);
      message.success(t("playbooks.deps.msgAdded", { count: toAdd.length }));
    }
    resetPicker();
  };

  const handleRemove = async (targetPlaybookId: string) => {
    const next = bindings.filter((b) => b.playbookId !== targetPlaybookId);
    await persistBindings(next);
    message.success(t("playbooks.deps.msgRemoved"));
  };

  const handleUpgrade = async (
    binding: PlaybookDependencyBinding,
    latestPb: PlaybookItem,
  ) => {
    if (!latestPb.activeVersionId || latestPb.activeVersion === null) {
      message.error(t("playbooks.deps.msgMissingVersion"));
      return;
    }
    const next = bindings.map((b) =>
      b.playbookId === binding.playbookId
        ? {
            ...b,
            playbookVersionId: latestPb.activeVersionId as string,
            playbookVersion: latestPb.activeVersion as number,
            playbookName: latestPb.name,
            playbookCode: latestPb.code,
          }
        : b,
    );
    await persistBindings(next);
    message.success(
      t("playbooks.deps.msgUpgraded", {
        version: latestPb.activeVersion,
      }),
    );
  };

  const columns: ColumnsType<PlaybookDependencyBinding> = [
    {
      title: t("playbooks.deps.colName"),
      dataIndex: "playbookName",
      render: (_val, record) => {
        const latest = availableById.get(record.playbookId);
        return (
          <Text strong style={{ fontSize: 13 }}>
            {record.playbookName ??
              latest?.name ??
              record.playbookCode ??
              record.alias}
          </Text>
        );
      },
    },
    {
      title: t("playbooks.deps.colCode"),
      dataIndex: "playbookCode",
      render: (_val, record) => {
        const latest = availableById.get(record.playbookId);
        return (
          <Text type="secondary" style={{ fontSize: 13 }}>
            {record.playbookCode ?? latest?.code ?? record.alias}
          </Text>
        );
      },
    },
    {
      title: t("playbooks.deps.colVersion"),
      dataIndex: "playbookVersion",
      width: 220,
      render: (_val, record) => {
        const latest = availableById.get(record.playbookId);
        const currentVer =
          record.playbookVersion ??
          (latest && latest.activeVersionId === record.playbookVersionId
            ? (latest.activeVersion ?? undefined)
            : undefined);
        const hasUpgrade =
          latest !== undefined &&
          latest.activeVersion !== null &&
          currentVer !== undefined &&
          latest.activeVersion > currentVer;
        if (hasUpgrade && latest && latest.activeVersion !== null) {
          return (
            <Space size={6}>
              <Tooltip title={t("playbooks.deps.newVersionTooltip")}>
                <Tag color="warning" style={{ marginInlineEnd: 0 }}>
                  v{currentVer} → v{latest.activeVersion}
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
                  {t("playbooks.deps.upgradeTo", {
                    version: latest.activeVersion,
                  })}
                </Button>
              )}
            </Space>
          );
        }
        return currentVer !== undefined ? (
          <Tag style={{ marginInlineEnd: 0 }}>v{currentVer}</Tag>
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
            render: (_: unknown, record: PlaybookDependencyBinding) => (
              <Button
                type="text"
                size="small"
                danger
                loading={saving}
                icon={<DeleteOutlined />}
                onClick={() => void handleRemove(record.playbookId)}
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
        placeholder={t("playbooks.deps.searchPlaceholder")}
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
              {t("playbooks.deps.loading")}
            </Text>
          </div>
        ) : filteredCandidates.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t("playbooks.deps.empty")}
            style={{ marginBlock: 12 }}
          />
        ) : (
          filteredCandidates.map((pb) => {
            const checked = pendingIds.has(pb.id);
            return (
              <button
                key={pb.id}
                type="button"
                onClick={() => togglePending(pb.id)}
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
                      {pb.name}
                    </Text>
                    <Text
                      type="secondary"
                      ellipsis
                      style={{ display: "block", fontSize: 11.5 }}
                    >
                      {pb.code}
                    </Text>
                  </div>
                </Space>
                <Tag style={{ marginInlineEnd: 0, flexShrink: 0 }}>
                  v{pb.activeVersion}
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
          {t("playbooks.deps.selectedCount", { count: pendingIds.size })}
        </Text>
        <Space size={6}>
          <Button size="small" onClick={resetPicker}>
            {t("common.cancel")}
          </Button>
          <Button
            size="small"
            type="primary"
            loading={saving}
            disabled={pendingIds.size === 0}
            onClick={() => void handleConfirmAdd()}
          >
            {t("playbooks.deps.confirmAdd")}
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
      <Table<PlaybookDependencyBinding>
        className={
            bindings.length === 0
              ? "pc-schema-table pc-schema-table-empty"
              : "pc-schema-table"
          }
          rowKey="playbookId"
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
              <span>{t("playbooks.deps.addButton")}</span>
            </button>
          </Popover>
        )}
      </div>
  );

  if (embedded) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <Space size={6}>
          <FunctionOutlined
            style={{ fontSize: 13, color: token.colorTextSecondary }}
          />
          <Text strong style={{ fontSize: 13 }}>
            {t("playbooks.deps.title")}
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
          <FunctionOutlined
            style={{ fontSize: 13, color: token.colorTextSecondary }}
          />
          <span>{t("playbooks.deps.title")}</span>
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
