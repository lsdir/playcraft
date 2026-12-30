import {
  DeleteOutlined,
  KeyOutlined,
  PlusOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import type { PlaybookAppCredentialGrantItem } from "@pc/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Drawer,
  Empty,
  Input,
  type InputRef,
  Popconfirm,
  Popover,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
  theme,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  fetchAppCredentials,
  fetchPlaybookAppCredentials,
  grantPlaybookAppCredential,
  revokePlaybookAppCredential,
} from "../api/appCredentials.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { useI18n } from "../preferences/I18nContext.tsx";

const { Text } = Typography;

export interface PlaybookAppCredentialsDrawerProps {
  readonly open: boolean;
  readonly playbookId: string;
  readonly canWrite: boolean;
  readonly onClose: () => void;
}

function isExpired(expiresAt: string | null): boolean {
  return expiresAt !== null && new Date(expiresAt).getTime() <= Date.now();
}

export function PlaybookAppCredentialsDrawer({
  open,
  playbookId,
  canWrite,
  onClose,
}: PlaybookAppCredentialsDrawerProps) {
  const { t } = useI18n();
  const { token } = theme.useToken();
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();

  const [filterKeyword, setFilterKeyword] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addQuery, setAddQuery] = useState("");
  const [debouncedAddQuery, setDebouncedAddQuery] = useState("");
  const addInputRef = useRef<InputRef>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedAddQuery(addQuery.trim());
    }, 200);
    return () => clearTimeout(timer);
  }, [addQuery]);

  const grantsQuery = useQuery({
    queryKey: ["playbooks", playbookId, "app-credentials"],
    queryFn: () => fetchPlaybookAppCredentials(playbookId),
    enabled: open && Boolean(playbookId),
  });

  const allCredentialsQuery = useQuery({
    queryKey: ["admin", "app-credentials", "grant-options", debouncedAddQuery],
    queryFn: () =>
      fetchAppCredentials({
        keyword: debouncedAddQuery || undefined,
        page: 1,
        pageSize: 50,
      }),
    enabled: open && canWrite && addOpen,
  });

  useEffect(() => {
    if (addOpen) {
      setTimeout(() => addInputRef.current?.focus(), 0);
    } else {
      setAddQuery("");
    }
  }, [addOpen]);

  const grantMutation = useMutation({
    mutationFn: (credentialId: string) =>
      grantPlaybookAppCredential(playbookId, credentialId),
    onSuccess: (items) => {
      queryClient.setQueryData(
        ["playbooks", playbookId, "app-credentials"],
        items,
      );
      void queryClient.invalidateQueries({
        queryKey: ["admin", "app-credentials"],
      });
      message.success(t("appCredentials.grants.msgAdded"));
      setAddQuery("");
      setAddOpen(false);
    },
    onError: (err) => {
      message.error(resolveApiErrorMessage(err, t, "err.REQUEST_FAILED"));
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (credentialId: string) =>
      revokePlaybookAppCredential(playbookId, credentialId),
    onSuccess: (items) => {
      queryClient.setQueryData(
        ["playbooks", playbookId, "app-credentials"],
        items,
      );
      void queryClient.invalidateQueries({
        queryKey: ["admin", "app-credentials"],
      });
      message.success(t("appCredentials.grants.msgRemoved"));
    },
    onError: (err) => {
      message.error(resolveApiErrorMessage(err, t, "err.REQUEST_FAILED"));
    },
  });

  const grants = grantsQuery.data ?? [];
  const grantedIds = useMemo(
    () => new Set(grants.map((item) => item.credentialId)),
    [grants],
  );

  const filteredGrants = useMemo(() => {
    const q = filterKeyword.trim().toLowerCase();
    if (!q) return grants;
    return grants.filter((item) =>
      `${item.credentialName} ${item.description}`.toLowerCase().includes(q),
    );
  }, [grants, filterKeyword]);

  const candidates = useMemo(() => {
    const all = allCredentialsQuery.data?.items ?? [];
    return all.filter((item) => !grantedIds.has(item.id));
  }, [allCredentialsQuery.data?.items, grantedIds]);

  const columns: ColumnsType<PlaybookAppCredentialGrantItem> = [
    {
      title: t("appCredentials.col.name"),
      dataIndex: "credentialName",
      render: (_, record) => (
        <Space size={8}>
          <KeyOutlined style={{ color: token.colorTextSecondary }} />
          <div>
            <Text strong style={{ display: "block", fontSize: 13 }}>
              {record.credentialName}
            </Text>
            {record.description && (
              <Text type="secondary" style={{ fontSize: 12 }}>
                {record.description}
              </Text>
            )}
          </div>
        </Space>
      ),
    },
    {
      title: t("appCredentials.col.status"),
      dataIndex: "status",
      width: 96,
      render: (_, record) => {
        if (record.status === "disabled") {
          return <Tag>{t("appCredentials.status.disabled")}</Tag>;
        }
        if (isExpired(record.expiresAt)) {
          return (
            <Tag color="warning">{t("appCredentials.status.expired")}</Tag>
          );
        }
        return <Tag color="success">{t("appCredentials.status.active")}</Tag>;
      },
    },
    {
      title: t("appCredentials.col.rpsLimit"),
      dataIndex: "rpsLimit",
      width: 110,
      render: (_, record) =>
        record.rpsLimit !== null
          ? t("appCredentials.rpsLimit.value", { count: record.rpsLimit })
          : t("appCredentials.rpsLimit.unlimited"),
    },
    ...(canWrite
      ? [
          {
            title: t("appCredentials.col.actions"),
            key: "actions",
            fixed: "right" as const,
            width: 80,
            render: (_: unknown, record: PlaybookAppCredentialGrantItem) => (
              <Popconfirm
                title={t("appCredentials.grants.confirmRemove", {
                  name: record.credentialName,
                })}
                okButtonProps={{ danger: true }}
                onConfirm={() => revokeMutation.mutate(record.credentialId)}
              >
                <Button
                  type="text"
                  size="small"
                  danger
                  icon={<DeleteOutlined />}
                  loading={revokeMutation.isPending}
                />
              </Popconfirm>
            ),
          },
        ]
      : []),
  ];

  const addPopoverContent = (
    <div style={{ width: 288 }}>
      <Input
        ref={addInputRef}
        allowClear
        value={addQuery}
        onChange={(e) => setAddQuery(e.target.value)}
        prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
        placeholder={t("appCredentials.grants.searchPlaceholder")}
      />
      <div
        style={{
          marginTop: 8,
          maxHeight: 240,
          overflowY: "auto",
          borderTop: `1px solid ${token.colorBorderSecondary}`,
          paddingTop: 6,
        }}
      >
        {allCredentialsQuery.isFetching ? (
          <div style={{ textAlign: "center", paddingBlock: 16 }}>
            <Spin size="small" />
          </div>
        ) : candidates.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t("appCredentials.grants.noMatch")}
            style={{ marginBlock: 12 }}
          />
        ) : (
          <Space direction="vertical" size={2} style={{ width: "100%" }}>
            {candidates.map((item) => (
              <Button
                key={item.id}
                type="text"
                block
                disabled={grantMutation.isPending}
                onClick={() => grantMutation.mutate(item.id)}
                style={{
                  height: "auto",
                  padding: "6px 8px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  textAlign: "left",
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <Text ellipsis style={{ display: "block", fontSize: 13 }}>
                    {item.name}
                  </Text>
                  {item.description && (
                    <Text
                      type="secondary"
                      ellipsis
                      style={{ display: "block", fontSize: 11 }}
                    >
                      {item.description}
                    </Text>
                  )}
                </div>
                <PlusOutlined
                  style={{ color: token.colorPrimary, fontSize: 12 }}
                />
              </Button>
            ))}
          </Space>
        )}
      </div>
    </div>
  );

  return (
    <Drawer
      title={t("appCredentials.grants.drawerTitle")}
      open={open}
      onClose={onClose}
      width={560}
      destroyOnClose
    >
      <Space direction="vertical" size={14} style={{ width: "100%" }}>
        <div style={{ display: "flex", gap: 8 }}>
          <Input
            allowClear
            style={{ flex: 1, minWidth: 0 }}
            value={filterKeyword}
            onChange={(e) => setFilterKeyword(e.target.value)}
            prefix={
              <SearchOutlined style={{ color: token.colorTextTertiary }} />
            }
            placeholder={t("appCredentials.grants.filterPlaceholder")}
          />
          {canWrite && (
            <Popover
              open={addOpen}
              onOpenChange={setAddOpen}
              trigger="click"
              placement="bottomRight"
              content={addPopoverContent}
            >
              <Button type="primary" icon={<PlusOutlined />}>
                {t("appCredentials.grants.add")}
              </Button>
            </Popover>
          )}
        </div>

        <Table<PlaybookAppCredentialGrantItem>
          rowKey="credentialId"
          size="middle"
          loading={grantsQuery.isLoading}
          scroll={{ x: "max-content" }}
          pagination={false}
          dataSource={filteredGrants}
          columns={columns}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  filterKeyword.trim()
                    ? t("appCredentials.grants.noMatch")
                    : t("appCredentials.grants.empty")
                }
              />
            ),
          }}
        />
      </Space>
    </Drawer>
  );
}
