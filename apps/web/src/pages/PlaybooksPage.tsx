import {
  AppstoreOutlined,
  FilterOutlined,
  MoreOutlined,
  PlusOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import { PageContainer } from "@ant-design/pro-components";
import {
  PLAYBOOK_STATUSES,
  type PlaybookItem,
  type PlaybookStatus,
} from "@pc/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Card,
  Dropdown,
  Empty,
  Form,
  Input,
  type MenuProps,
  Modal,
  Pagination,
  Popover,
  Space,
  Spin,
  Tag,
  Typography,
  theme,
} from "antd";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import {
  createPlaybook,
  deletePlaybook,
  fetchPlaybooks,
  togglePlaybookStatus,
} from "../api/playbooks.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import {
  PlaybookIconAvatar,
  PlaybookIconPicker,
} from "../components/PlaybookIconPicker.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import type { MessageKey } from "../preferences/messages.ts";
import {
  buildCleanSearchParams,
  parseEnumParam,
  parsePositiveInt,
  withTenantQuery,
} from "../utils/urlQuery.ts";

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 12;
const DEFAULT_COLUMNS = 3;
const COLUMN_OPTIONS = [2, 3, 4] as const;
const COLUMNS_STORAGE_KEY = "pc:playbooks:grid-columns";

function loadStoredColumns(): number {
  try {
    const raw = window.localStorage.getItem(COLUMNS_STORAGE_KEY);
    const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
    if ((COLUMN_OPTIONS as readonly number[]).includes(parsed)) {
      return parsed;
    }
  } catch {
    // Ignore storage access errors
  }
  return DEFAULT_COLUMNS;
}

const { Paragraph, Text, Title } = Typography;

const STATUS_TAG_COLOR: Record<PlaybookStatus, string> = {
  draft: "default",
  published: "success",
  disabled: "error",
};

interface CreatePlaybookFormValues {
  code: string;
  name: string;
  description?: string;
  iconUrl?: string | null;
}

export function GridColumnsIcon({ cols }: { readonly cols: number }) {
  const width = 22;
  const height = 14;
  const gap = 2;
  const rectW = (width - gap * (cols - 1)) / cols;
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      fill="none"
      aria-hidden="true"
      style={{ display: "block" }}
    >
      {[1, 2, 3, 4].slice(0, cols).map((col) => (
        <rect
          key={col}
          x={(col - 1) * (rectW + gap)}
          y={1}
          width={rectW}
          height={height - 2}
          rx={1.5}
          fill="currentColor"
        />
      ))}
    </svg>
  );
}

export function PlaybooksPage() {
  const { user, hasPermission } = useAuth();
  const { t } = useI18n();
  const { message, modal } = AntdApp.useApp();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const canWrite = hasPermission("playbook:write");
  const activeTenantCode = user?.currentTenant?.code ?? "";

  const [createOpen, setCreateOpen] = useState(false);
  const [codeManuallyEdited, setCodeManuallyEdited] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PlaybookItem | null>(null);
  const [deleteForm] = Form.useForm<{ reason: string }>();
  const [hoveredCardId, setHoveredCardId] = useState<string | null>(null);
  const [columns, setColumns] = useState<number>(loadStoredColumns);
  const [layoutPopoverOpen, setLayoutPopoverOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [hoveredColumn, setHoveredColumn] = useState<number | null>(null);
  const [createForm] = Form.useForm<CreatePlaybookFormValues>();

  const handleColumnsChange = (nextColumns: number) => {
    setColumns(nextColumns);
    setLayoutPopoverOpen(false);
    try {
      window.localStorage.setItem(COLUMNS_STORAGE_KEY, String(nextColumns));
    } catch {
      // Ignore storage access errors
    }
  };

  const urlQuery = useMemo(
    () => ({
      keyword: searchParams.get("keyword")?.trim() || undefined,
      status: parseEnumParam(searchParams.get("status"), PLAYBOOK_STATUSES),
      page: parsePositiveInt(searchParams.get("page"), DEFAULT_PAGE),
      pageSize: parsePositiveInt(
        searchParams.get("pageSize"),
        DEFAULT_PAGE_SIZE,
        100,
      ),
    }),
    [searchParams],
  );

  const [searchInput, setSearchInput] = useState(urlQuery.keyword ?? "");

  useEffect(() => {
    setSearchInput(urlQuery.keyword ?? "");
  }, [urlQuery.keyword]);

  const updateUrlQuery = (patch: {
    keyword?: string;
    status?: PlaybookStatus;
    page?: number;
    pageSize?: number;
  }) => {
    const next = buildCleanSearchParams(
      patch,
      { page: DEFAULT_PAGE, pageSize: DEFAULT_PAGE_SIZE },
      searchParams,
    );
    setSearchParams(next, { replace: true });
  };

  const listQuery = useQuery({
    queryKey: ["playbooks-list", urlQuery],
    queryFn: () => fetchPlaybooks(urlQuery),
  });

  const invalidateList = () => {
    void queryClient.invalidateQueries({ queryKey: ["playbooks-list"] });
  };

  const createMutation = useMutation({
    mutationFn: createPlaybook,
    onSuccess(created) {
      message.success(t("playbooks.msg.createSuccess"));
      setCreateOpen(false);
      createForm.resetFields();
      invalidateList();
      navigate(
        withTenantQuery(
          `/ai/playbooks/edit?id=${encodeURIComponent(created.id)}&step=sop`,
          activeTenantCode,
        ),
      );
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.msg.createFailed"),
      );
    },
  });

  const toggleStatusMutation = useMutation({
    mutationFn: ({
      id,
      status,
    }: {
      id: string;
      status: "published" | "disabled";
    }) => togglePlaybookStatus(id, status),
    onSuccess() {
      message.success(t("playbooks.msg.statusUpdated"));
      invalidateList();
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.msg.saveFailed"),
      );
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      deletePlaybook(id, reason),
    onSuccess() {
      message.success(t("playbooks.msg.deleteSuccess"));
      setDeleteTarget(null);
      deleteForm.resetFields();
      invalidateList();
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "playbooks.msg.deleteFailed"),
      );
    },
  });

  const openDetail = (record: PlaybookItem) => {
    navigate(
      withTenantQuery(
        `/ai/playbooks/detail?id=${encodeURIComponent(record.id)}&tab=overview`,
        activeTenantCode,
      ),
    );
  };

  const openWorkbench = (record: PlaybookItem) => {
    navigate(
      withTenantQuery(
        `/ai/playbooks/edit?id=${encodeURIComponent(record.id)}`,
        activeTenantCode,
      ),
    );
  };

  const buildCardMenu = (record: PlaybookItem): MenuProps["items"] => {
    if (!canWrite) return [];
    return [
      ...(record.publishedVersionId
        ? [
            {
              key: "view",
              label: t("playbooks.action.view"),
              onClick: ({ domEvent }: { domEvent: React.SyntheticEvent }) => {
                domEvent.stopPropagation();
                openDetail(record);
              },
            },
          ]
        : []),
      {
        key: "edit",
        label: t("playbooks.action.edit"),
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          openWorkbench(record);
        },
      },
      ...(record.status === "disabled" && record.publishedVersionId
        ? [
            {
              key: "enable",
              label: t("playbooks.action.enable"),
              onClick: ({ domEvent }: { domEvent: React.SyntheticEvent }) => {
                domEvent.stopPropagation();
                toggleStatusMutation.mutate({
                  id: record.id,
                  status: "published",
                });
              },
            },
          ]
        : []),
      { type: "divider" as const },
      ...(record.status === "published"
        ? [
            {
              key: "disable",
              label: t("playbooks.action.disable"),
              danger: true,
              onClick: ({ domEvent }: { domEvent: React.SyntheticEvent }) => {
                domEvent.stopPropagation();
                modal.confirm({
                  title: t("playbooks.confirm.disable", { name: record.name }),
                  okButtonProps: { danger: true },
                  onOk: () =>
                    toggleStatusMutation.mutateAsync({
                      id: record.id,
                      status: "disabled",
                    }),
                });
              },
            },
          ]
        : []),
      {
        key: "delete",
        label: t("playbooks.action.delete"),
        danger: true,
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          deleteForm.resetFields();
          setDeleteTarget(record);
        },
      },
    ];
  };

  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;

  return (
    <PageContainer title={false}>
      <Card
        styles={{
          body: {
            padding: 20,
            display: "flex",
            flexDirection: "column",
            gap: 20,
          },
        }}
      >
        {/* Top search + filter popover + column switcher inside unified container */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            paddingBottom: 16,
            borderBottom: `1px solid ${token.colorBorderSecondary}`,
            flexWrap: "wrap",
          }}
        >
          <Space size={8} wrap>
            <Input
              allowClear
              prefix={
                <SearchOutlined style={{ color: token.colorTextQuaternary }} />
              }
              placeholder={t("playbooks.searchPlaceholder")}
              value={searchInput}
              style={{ width: 260 }}
              onChange={(e) => {
                const nextVal = e.target.value;
                setSearchInput(nextVal);
                updateUrlQuery({
                  keyword: nextVal.trim() || undefined,
                  status: urlQuery.status,
                  page: DEFAULT_PAGE,
                  pageSize: urlQuery.pageSize,
                });
              }}
            />

            <Popover
              trigger="click"
              placement="bottomLeft"
              open={filterOpen}
              onOpenChange={setFilterOpen}
              styles={{ body: { padding: 16, width: 280 } }}
              content={
                <Space direction="vertical" size={14} style={{ width: "100%" }}>
                  <div>
                    <Text
                      type="secondary"
                      style={{
                        display: "block",
                        fontSize: 12,
                        marginBottom: 8,
                      }}
                    >
                      {t("connectors.col.status")}
                    </Text>
                    <Space size={6} wrap>
                      {PLAYBOOK_STATUSES.map((st) => {
                        const active = urlQuery.status === st;
                        return (
                          <Button
                            key={st}
                            size="small"
                            type={active ? "primary" : "default"}
                            ghost={active}
                            onClick={() => {
                              updateUrlQuery({
                                keyword: urlQuery.keyword,
                                status: active ? undefined : st,
                                page: DEFAULT_PAGE,
                                pageSize: urlQuery.pageSize,
                              });
                            }}
                          >
                            {t(`playbooks.status.${st}` as MessageKey)}
                          </Button>
                        );
                      })}
                    </Space>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingTop: 10,
                      borderTop: `1px solid ${token.colorBorderSecondary}`,
                    }}
                  >
                    <Button
                      type="link"
                      size="small"
                      style={{ paddingInline: 0 }}
                      disabled={!urlQuery.status}
                      onClick={() => {
                        updateUrlQuery({
                          keyword: urlQuery.keyword,
                          status: undefined,
                          page: DEFAULT_PAGE,
                          pageSize: urlQuery.pageSize,
                        });
                      }}
                    >
                      {t("connectors.filter.reset")}
                    </Button>
                    <Button size="small" onClick={() => setFilterOpen(false)}>
                      {t("connectors.filter.done")}
                    </Button>
                  </div>
                </Space>
              }
            >
              <Button
                icon={<FilterOutlined />}
                style={
                  urlQuery.status
                    ? {
                        borderColor: token.colorPrimaryBorder,
                        background: token.colorPrimaryBg,
                        color: token.colorPrimary,
                      }
                    : undefined
                }
              >
                <span>{t("connectors.filter.button")}</span>
                {urlQuery.status && (
                  <span
                    style={{
                      marginInlineStart: 6,
                      padding: "0 6px",
                      borderRadius: 999,
                      background: token.colorPrimary,
                      color: token.colorWhite,
                      fontSize: 11,
                      lineHeight: "16px",
                      display: "inline-block",
                    }}
                  >
                    1
                  </span>
                )}
              </Button>
            </Popover>

            {urlQuery.status && (
              <Tag
                closable
                onClose={() => {
                  updateUrlQuery({
                    keyword: urlQuery.keyword,
                    status: undefined,
                    page: DEFAULT_PAGE,
                    pageSize: urlQuery.pageSize,
                  });
                }}
                style={{
                  marginInlineEnd: 0,
                  borderRadius: 999,
                  paddingInline: 10,
                }}
              >
                {t("connectors.col.status")}：
                {t(`playbooks.status.${urlQuery.status}` as MessageKey)}
              </Tag>
            )}
          </Space>

          <Popover
            trigger="click"
            placement="bottomRight"
            open={layoutPopoverOpen}
            onOpenChange={setLayoutPopoverOpen}
            styles={{ body: { padding: 6 } }}
            content={
              <Space size={4}>
                {COLUMN_OPTIONS.map((count) => {
                  const active = columns === count;
                  const hovered = hoveredColumn === count;
                  return (
                    <button
                      key={count}
                      type="button"
                      aria-label={t("playbooks.columnsOption", { count })}
                      onClick={() => handleColumnsChange(count)}
                      onMouseEnter={() => setHoveredColumn(count)}
                      onMouseLeave={() =>
                        setHoveredColumn((prev) =>
                          prev === count ? null : prev,
                        )
                      }
                      style={{
                        padding: "7px 8px",
                        borderRadius: token.borderRadius,
                        border: `1px solid ${
                          active ? token.colorPrimary : "transparent"
                        }`,
                        background: active
                          ? token.colorPrimaryBg
                          : hovered
                            ? token.colorFillSecondary
                            : "transparent",
                        color: active
                          ? token.colorPrimary
                          : hovered
                            ? token.colorText
                            : token.colorTextSecondary,
                        transform:
                          hovered && !active ? "scale(1.06)" : undefined,
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        transition:
                          "background-color 0.15s ease, color 0.15s ease, transform 0.15s ease",
                      }}
                    >
                      <GridColumnsIcon cols={count} />
                    </button>
                  );
                })}
              </Space>
            }
          >
            <Button
              icon={<AppstoreOutlined />}
              aria-label={t("playbooks.columnsOption", { count: columns })}
            />
          </Popover>
        </div>

        {/* Card grid */}
        <Spin spinning={listQuery.isLoading}>
          {items.length === 0 && !listQuery.isLoading && !canWrite ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("playbooks.empty")}
              style={{ paddingBlock: 48 }}
            />
          ) : (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                gap: 16,
              }}
            >
              {canWrite && (
                <Card
                  hoverable
                  onClick={() => {
                    createForm.resetFields();
                    setCreateOpen(true);
                  }}
                  style={{
                    borderStyle: "dashed",
                    borderColor: token.colorBorder,
                    background: "transparent",
                    height: "100%",
                  }}
                  styles={{
                    body: {
                      padding: 18,
                      minHeight: 176,
                      height: "100%",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                      color: token.colorTextSecondary,
                    },
                  }}
                >
                  <PlusOutlined style={{ fontSize: 22 }} />
                  <span style={{ fontSize: 14 }}>{t("playbooks.create")}</span>
                </Card>
              )}
              {items.map((record) => {
                const menuItems = buildCardMenu(record);
                const isHovered = hoveredCardId === record.id;
                return (
                  <Card
                    key={record.id}
                    onClick={() =>
                      record.publishedVersionId
                        ? openDetail(record)
                        : openWorkbench(record)
                    }
                    onMouseEnter={() => setHoveredCardId(record.id)}
                    onMouseLeave={() =>
                      setHoveredCardId((prev) =>
                        prev === record.id ? null : prev,
                      )
                    }
                    style={{
                      background: token.colorBgElevated,
                      borderColor: isHovered
                        ? token.colorBorder
                        : token.colorBorderSecondary,
                      boxShadow: isHovered
                        ? token.boxShadowSecondary
                        : token.boxShadowTertiary,
                      transform: isHovered ? "translateY(-1px)" : undefined,
                      cursor: "pointer",
                      transition:
                        "box-shadow 0.2s ease, border-color 0.2s ease, transform 0.2s ease",
                    }}
                    styles={{
                      body: {
                        padding: 18,
                        display: "flex",
                        flexDirection: "column",
                        height: "100%",
                        gap: 12,
                      },
                    }}
                  >
                    {/* Header: icon + name/code + status + menu */}
                    <div
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        justifyContent: "space-between",
                        gap: 12,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "flex-start",
                          gap: 12,
                          minWidth: 0,
                          flex: 1,
                        }}
                      >
                        <PlaybookIconAvatar
                          iconUrl={record.iconUrl}
                          name={record.name}
                          size={38}
                        />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <Title
                            level={5}
                            ellipsis={{ tooltip: record.name }}
                            style={{ margin: 0, lineHeight: 1.35 }}
                          >
                            {record.name}
                          </Title>
                          <Text
                            ellipsis={{ tooltip: record.code }}
                            style={{
                              fontSize: 12,
                              color: token.colorTextTertiary,
                              display: "block",
                              marginTop: 2,
                            }}
                          >
                            {record.code}
                          </Text>
                        </div>
                      </div>

                      <Space
                        size={4}
                        style={{ flexShrink: 0 }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Tag
                          color={STATUS_TAG_COLOR[record.status]}
                          style={{ marginInlineEnd: 0 }}
                        >
                          {t(`playbooks.status.${record.status}` as MessageKey)}
                        </Tag>
                        {canWrite && (
                          <Dropdown
                            menu={{ items: menuItems }}
                            trigger={["click"]}
                            placement="bottomRight"
                          >
                            <Button
                              type="text"
                              size="small"
                              icon={<MoreOutlined />}
                            />
                          </Dropdown>
                        )}
                      </Space>
                    </div>

                    {/* Description */}
                    <Paragraph
                      type="secondary"
                      ellipsis={{ rows: 2 }}
                      style={{
                        margin: 0,
                        minHeight: 44,
                        fontSize: 13,
                        flex: 1,
                      }}
                    >
                      {record.description || "-"}
                    </Paragraph>

                    {/* Footer: version + dirty state + updated time */}
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        paddingTop: 12,
                        borderTop: `1px solid ${token.colorBorderSecondary}`,
                      }}
                    >
                      <Space size={6}>
                        {record.publishedVersionNumber ? (
                          <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                            v{record.publishedVersionNumber}
                          </Tag>
                        ) : (
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            {t("playbooks.unpublished")}
                          </Text>
                        )}
                        {record.publishedVersionNumber &&
                          record.hasUnpublishedChanges && (
                            <Tag color="warning" style={{ marginInlineEnd: 0 }}>
                              {t("playbooks.badge.draftDirty")}
                            </Tag>
                          )}
                      </Space>

                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {new Date(record.updatedAt).toLocaleString()}
                      </Text>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </Spin>

        {/* Pagination anchored inside container footer */}
        {total > 0 && (
          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              paddingTop: 16,
              borderTop: `1px solid ${token.colorBorderSecondary}`,
            }}
          >
            <Pagination
              current={urlQuery.page}
              pageSize={urlQuery.pageSize}
              total={total}
              showSizeChanger
              pageSizeOptions={[12, 24, 48]}
              showTotal={(count) => t("playbooks.totalCount", { total: count })}
              onChange={(page, pageSize) => {
                updateUrlQuery({
                  keyword: urlQuery.keyword,
                  status: urlQuery.status,
                  page,
                  pageSize,
                });
              }}
            />
          </div>
        )}
      </Card>

      <Modal
        title={t("playbooks.modal.createTitle")}
        open={createOpen}
        confirmLoading={createMutation.isPending}
        onCancel={() => {
          setCreateOpen(false);
          setCodeManuallyEdited(false);
        }}
        onOk={() => createForm.submit()}
        destroyOnHidden
      >
        <Form<CreatePlaybookFormValues>
          form={createForm}
          layout="vertical"
          autoComplete="off"
          onFinish={(values) => {
            const rawCode = values.code?.trim();
            const finalCode =
              rawCode ||
              (() => {
                const slug = values.name
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")
                  .replace(/^-+|-+$/g, "")
                  .slice(0, 48);
                const suffix = Math.random().toString(36).slice(2, 8);
                return slug.length >= 2 ? slug : `pb-${suffix}`;
              })();
            createMutation.mutate({ ...values, code: finalCode });
          }}
        >
          <Form.Item
            label={`${t("playbooks.form.icon")} & ${t("playbooks.col.name")}`}
            required
            style={{ marginBottom: 16 }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <Form.Item name="iconUrl" noStyle>
                <PlaybookIconPicker size={40} />
              </Form.Item>
              <Form.Item
                name="name"
                noStyle
                rules={[
                  { required: true, message: t("playbooks.form.nameRequired") },
                ]}
              >
                <Input
                  size="large"
                  autoComplete="off"
                  placeholder={t("playbooks.form.namePlaceholder")}
                  maxLength={128}
                  style={{ flex: 1 }}
                  onChange={(e) => {
                    if (codeManuallyEdited) return;
                    const slug = e.target.value
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, "-")
                      .replace(/^-+|-+$/g, "")
                      .slice(0, 48);
                    if (slug.length >= 2) {
                      createForm.setFieldValue("code", slug);
                    } else if (!e.target.value.trim()) {
                      createForm.setFieldValue("code", "");
                    }
                  }}
                />
              </Form.Item>
            </div>
          </Form.Item>
          <Form.Item
            label={`${t("playbooks.col.code")}（留空自动生成）`}
            name="code"
            rules={[
              {
                pattern: /^[a-z0-9][a-z0-9-]{1,63}$/,
                message: t("playbooks.form.codePattern"),
              },
            ]}
          >
            <Input
              autoComplete="off"
              placeholder="可留空自动生成，如 order-summary"
              maxLength={64}
              onChange={() => setCodeManuallyEdited(true)}
            />
          </Form.Item>
          <Form.Item label={t("playbooks.col.description")} name="description">
            <Input.TextArea rows={3} maxLength={500} />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        title={
          deleteTarget
            ? t("playbooks.confirm.delete", { name: deleteTarget.name })
            : t("playbooks.action.delete")
        }
        open={Boolean(deleteTarget)}
        confirmLoading={deleteMutation.isPending}
        okText="确认删除"
        okButtonProps={{ danger: true }}
        onCancel={() => {
          setDeleteTarget(null);
          deleteForm.resetFields();
        }}
        onOk={() => deleteForm.submit()}
        destroyOnHidden
      >
        <Form<{ reason: string }>
          form={deleteForm}
          layout="vertical"
          autoComplete="off"
          onFinish={(values) => {
            if (!deleteTarget) return;
            deleteMutation.mutate({
              id: deleteTarget.id,
              reason: values.reason.trim(),
            });
          }}
        >
          <Form.Item
            label="删除原因"
            name="reason"
            rules={[
              { required: true, message: "请填写删除原因（用于审计留痕）" },
            ]}
          >
            <Input.TextArea
              rows={3}
              maxLength={300}
              showCount
              placeholder="例如：业务流程已废弃 / 已被新版本替代"
            />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
}
