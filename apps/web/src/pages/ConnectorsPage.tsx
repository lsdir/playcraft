import {
  ApiOutlined,
  AppstoreOutlined,
  CheckCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  FilterOutlined,
  LoadingOutlined,
  MoreOutlined,
  PlusOutlined,
  SafetyOutlined,
  SearchOutlined,
  StopOutlined,
} from "@ant-design/icons";
import { PageContainer } from "@ant-design/pro-components";
import type { AgentBuildJobDetail } from "@pc/shared";
import {
  App as AntdApp,
  Button,
  Card,
  Dropdown,
  Input,
  type MenuProps,
  Pagination,
  Popover,
  Space,
  Tag,
  Typography,
  theme,
} from "antd";
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import {
  type ConnectorDetail,
  type ConnectorItem,
  type ConnectorType,
  createMockConnector,
  deleteMockConnector,
  getMockConnector,
  listMockConnectors,
  updateMockConnectorDraft,
  updateMockConnectorGrants,
} from "../api/connectors.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import {
  type AgentBuildBaseFormValues,
  AgentBuildModal,
} from "../components/AgentBuildModal.tsx";
import { AgentBuildProgressDrawer } from "../components/AgentBuildProgressDrawer.tsx";
import { ConnectorGrantsDrawer } from "../components/ConnectorDrawers.tsx";
import { PlaybookIconAvatar } from "../components/PlaybookIconPicker.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import {
  buildCleanSearchParams,
  parseEnumParam,
  parsePositiveInt,
  withTenantQuery,
} from "../utils/urlQuery.ts";
import { GridColumnsIcon } from "./PlaybooksPage.tsx";

const { Text, Title } = Typography;
const STATUS_VALUES = ["enabled", "disabled", "draft"] as const;
const TYPE_VALUES = ["http"] as const;
const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 12;
const DEFAULT_COLUMNS = 3;
const COLUMN_OPTIONS = [2, 3, 4] as const;
const COLUMNS_STORAGE_KEY = "pc:connectors:grid-columns";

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

export function ConnectorsPage() {
  const { t } = useI18n();
  const { user, hasPermission } = useAuth();
  const canWrite = hasPermission("connector:write");
  const { message, modal } = AntdApp.useApp();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [retryJob, setRetryJob] = useState<AgentBuildJobDetail | null>(null);
  const [buildDrawer, setBuildDrawer] = useState<{
    jobId: string;
    name: string;
    code: string;
    description: string;
  } | null>(null);
  const [grantsTarget, setGrantsTarget] = useState<ConnectorDetail | null>(
    null,
  );

  // Card view data state
  const [cardItems, setCardItems] = useState<ConnectorItem[]>([]);
  const [cardTotal, setCardTotal] = useState(0);
  const [cardLoading, setCardLoading] = useState(false);
  const [cardKeyword, setCardKeyword] = useState(
    searchParams.get("keyword") ?? "",
  );
  const [cardStatus, setCardStatus] = useState<
    (typeof STATUS_VALUES)[number] | undefined
  >(() => parseEnumParam(searchParams.get("status"), STATUS_VALUES));
  const [cardType, setCardType] = useState<ConnectorType | undefined>(() =>
    parseEnumParam(searchParams.get("type"), TYPE_VALUES),
  );
  const [filterOpen, setFilterOpen] = useState(false);
  const [cardColumns, setCardColumns] = useState<number>(loadStoredColumns);
  const [layoutPopoverOpen, setLayoutPopoverOpen] = useState(false);
  const [hoveredColumn, setHoveredColumn] = useState<number | null>(null);
  const [cardPage, setCardPage] = useState(
    parsePositiveInt(searchParams.get("page"), DEFAULT_PAGE),
  );
  const [cardPageSize, setCardPageSize] = useState(
    parsePositiveInt(searchParams.get("pageSize"), DEFAULT_PAGE_SIZE),
  );
  const [hoveredCardId, setHoveredCardId] = useState<string | null>(null);

  const activeTenantCode = user?.currentTenant?.code ?? "";

  const syncUrl = useCallback(
    (next: {
      keyword?: string;
      type?: ConnectorType;
      status?: (typeof STATUS_VALUES)[number];
      page?: number;
      pageSize?: number;
    }) => {
      setSearchParams(
        buildCleanSearchParams({
          tenant: activeTenantCode || undefined,
          keyword: next.keyword,
          type: next.type,
          status: next.status,
          page:
            next.page && next.page !== DEFAULT_PAGE
              ? String(next.page)
              : undefined,
          pageSize:
            next.pageSize && next.pageSize !== DEFAULT_PAGE_SIZE
              ? String(next.pageSize)
              : undefined,
        }),
        { replace: true },
      );
    },
    [activeTenantCode, setSearchParams],
  );

  const loadCards = useCallback(async () => {
    setCardLoading(true);
    try {
      const result = await listMockConnectors({
        keyword: cardKeyword.trim() || undefined,
        type: cardType,
        status: cardStatus,
        page: cardPage,
        pageSize: cardPageSize,
      });
      setCardItems(result.items);
      setCardTotal(result.total);
    } finally {
      setCardLoading(false);
    }
  }, [cardKeyword, cardType, cardStatus, cardPage, cardPageSize]);

  useEffect(() => {
    void loadCards();
  }, [loadCards]);

  const reloadActiveView = () => {
    void loadCards();
  };

  const hasActiveBuild = cardItems.some(
    (item) =>
      item.latestBuildJob?.status === "queued" ||
      item.latestBuildJob?.status === "running",
  );

  useEffect(() => {
    if (!hasActiveBuild) return;
    const timer = window.setInterval(() => {
      void loadCards();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [hasActiveBuild, loadCards]);

  const openCreateModal = () => {
    setCreateOpen(true);
  };

  const openConnector = (record: ConnectorItem) => {
    const path =
      record.activeVersion === null
        ? `/integrations/connectors/edit?id=${encodeURIComponent(record.id)}`
        : `/integrations/connectors/detail?id=${encodeURIComponent(record.id)}`;
    navigate(withTenantQuery(path, activeTenantCode));
  };

  const openEditor = (record: ConnectorItem) => {
    navigate(
      withTenantQuery(
        `/integrations/connectors/edit?id=${encodeURIComponent(record.id)}`,
        activeTenantCode,
      ),
    );
  };

  const handleOpenGrants = async (record: ConnectorItem) => {
    const detail = await getMockConnector(record.id);
    setGrantsTarget(detail);
  };

  const handleToggleEnabled = (record: ConnectorItem) => {
    const nextEnabled = !record.enabled;
    modal.confirm({
      title: nextEnabled
        ? t("connectors.confirm.enableTitle")
        : t("connectors.confirm.disableTitle"),
      content: record.name,
      onOk: async () => {
        await updateMockConnectorDraft(record.id, { enabled: nextEnabled });
        message.success(
          nextEnabled
            ? t("connectors.toast.enabled")
            : t("connectors.toast.disabled"),
        );
        reloadActiveView();
      },
    });
  };

  const handleDelete = async (record: ConnectorItem) => {
    const detail = await getMockConnector(record.id);
    if (detail.references.length > 0) {
      modal.warning({
        title: t("connectors.delete.blockedTitle"),
        content: (
          <Space direction="vertical" size={8} style={{ width: "100%" }}>
            <Text>{t("connectors.delete.blockedDesc")}</Text>
            {detail.references.map((ref) => (
              <div
                key={`${ref.playbookId}-${ref.playbookVersion}-${ref.alias}`}
              >
                <Text code>
                  {ref.playbookCode} · {ref.playbookVersion}
                </Text>{" "}
                <Text type="secondary">
                  ({ref.alias} @ v{ref.connectorVersion})
                </Text>
              </div>
            ))}
          </Space>
        ),
      });
      return;
    }

    modal.confirm({
      title: t("connectors.confirm.deleteTitle"),
      content: `${record.name} (${record.code})`,
      okButtonProps: { danger: true },
      onOk: async () => {
        await deleteMockConnector(record.id);
        message.success(t("connectors.toast.deleted"));
        reloadActiveView();
      },
    });
  };

  const handleCreate = async (values: AgentBuildBaseFormValues) => {
    setCreating(true);
    try {
      const created = await createMockConnector({
        code: values.code,
        name: values.name,
        description: values.description,
        iconUrl: values.iconUrl ?? null,
        type: "http",
      });
      message.success(t("connectors.toast.created"));
      setCreateOpen(false);
      navigate(
        withTenantQuery(
          `/integrations/connectors/edit?id=${encodeURIComponent(created.id)}`,
          activeTenantCode,
        ),
      );
    } catch {
      message.error(t("connectors.error.duplicateCode"));
    } finally {
      setCreating(false);
    }
  };

  const buildMoreItems = (record: ConnectorItem): MenuProps["items"] => [
    ...(record.activeVersion !== null
      ? [
          {
            key: "edit",
            icon: <EditOutlined />,
            label: t("connectors.action.edit"),
            onClick: () => openEditor(record),
          },
        ]
      : []),
    {
      key: "grants",
      icon: <SafetyOutlined />,
      label: t("connectors.action.grants"),
      onClick: () => void handleOpenGrants(record),
    },
    ...(record.activeVersion !== null
      ? [
          {
            key: "toggle",
            icon: record.enabled ? <StopOutlined /> : <CheckCircleOutlined />,
            label: record.enabled
              ? t("connectors.action.disable")
              : t("connectors.action.enable"),
            onClick: () => handleToggleEnabled(record),
          },
        ]
      : []),
    { type: "divider" as const },
    {
      key: "delete",
      icon: <DeleteOutlined />,
      label: t("connectors.action.delete"),
      danger: true,
      onClick: () => void handleDelete(record),
    },
  ];

  return (
    <PageContainer title={false}>
      <Card
        loading={cardLoading}
        styles={{
          body: {
            padding: 20,
            display: "flex",
            flexDirection: "column",
            gap: 20,
          },
        }}
        style={{
          background: token.colorBgContainer,
          borderRadius: token.borderRadiusLG,
          overflow: "hidden",
        }}
      >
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
              style={{ width: 260 }}
              value={cardKeyword}
              placeholder={t("connectors.placeholder.search")}
              onChange={(e) => {
                const next = e.target.value;
                setCardKeyword(next);
                setCardPage(1);
                syncUrl({
                  keyword: next.trim() || undefined,
                  type: cardType,
                  status: cardStatus,
                  page: 1,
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
                      {STATUS_VALUES.map((st) => {
                        const active = cardStatus === st;
                        const labelMap = {
                          enabled: t("connectors.status.enabled"),
                          disabled: t("connectors.status.disabled"),
                          draft: t("connectors.status.draft"),
                        };
                        return (
                          <Button
                            key={st}
                            size="small"
                            type={active ? "primary" : "default"}
                            ghost={active}
                            onClick={() => {
                              const next = active ? undefined : st;
                              setCardStatus(next);
                              setCardPage(1);
                              syncUrl({
                                keyword: cardKeyword.trim() || undefined,
                                type: cardType,
                                status: next,
                                page: 1,
                              });
                            }}
                          >
                            {labelMap[st]}
                          </Button>
                        );
                      })}
                    </Space>
                  </div>

                  <div>
                    <Text
                      type="secondary"
                      style={{
                        display: "block",
                        fontSize: 12,
                        marginBottom: 8,
                      }}
                    >
                      {t("connectors.col.type")}
                    </Text>
                    <Space size={6} wrap>
                      {TYPE_VALUES.map((tp) => {
                        const active = cardType === tp;
                        return (
                          <Button
                            key={tp}
                            size="small"
                            type={active ? "primary" : "default"}
                            ghost={active}
                            onClick={() => {
                              const next = active ? undefined : tp;
                              setCardType(next);
                              setCardPage(1);
                              syncUrl({
                                keyword: cardKeyword.trim() || undefined,
                                type: next,
                                status: cardStatus,
                                page: 1,
                              });
                            }}
                          >
                            {tp.toUpperCase()}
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
                      disabled={!cardStatus && !cardType}
                      onClick={() => {
                        setCardStatus(undefined);
                        setCardType(undefined);
                        setCardPage(1);
                        syncUrl({
                          keyword: cardKeyword.trim() || undefined,
                          type: undefined,
                          status: undefined,
                          page: 1,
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
              {(() => {
                const activeFilterCount =
                  (cardStatus ? 1 : 0) + (cardType ? 1 : 0);
                return (
                  <Button
                    icon={<FilterOutlined />}
                    style={
                      activeFilterCount > 0
                        ? {
                            borderColor: token.colorPrimaryBorder,
                            background: token.colorPrimaryBg,
                            color: token.colorPrimary,
                          }
                        : undefined
                    }
                  >
                    <span>{t("connectors.filter.button")}</span>
                    {activeFilterCount > 0 && (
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
                        {activeFilterCount}
                      </span>
                    )}
                  </Button>
                );
              })()}
            </Popover>

            {cardStatus && (
              <Tag
                closable
                onClose={() => {
                  setCardStatus(undefined);
                  setCardPage(1);
                  syncUrl({
                    keyword: cardKeyword.trim() || undefined,
                    type: cardType,
                    status: undefined,
                    page: 1,
                  });
                }}
                style={{
                  marginInlineEnd: 0,
                  borderRadius: 999,
                  paddingInline: 10,
                }}
              >
                {t("connectors.col.status")}：
                {
                  {
                    enabled: t("connectors.status.enabled"),
                    disabled: t("connectors.status.disabled"),
                    draft: t("connectors.status.draft"),
                  }[cardStatus]
                }
              </Tag>
            )}

            {cardType && (
              <Tag
                closable
                onClose={() => {
                  setCardType(undefined);
                  setCardPage(1);
                  syncUrl({
                    keyword: cardKeyword.trim() || undefined,
                    type: undefined,
                    status: cardStatus,
                    page: 1,
                  });
                }}
                style={{
                  marginInlineEnd: 0,
                  borderRadius: 999,
                  paddingInline: 10,
                }}
              >
                {t("connectors.col.type")}：{cardType.toUpperCase()}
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
                  const active = cardColumns === count;
                  const hovered = hoveredColumn === count;
                  return (
                    <button
                      key={count}
                      type="button"
                      aria-label={t("playbooks.columnsOption", { count })}
                      onClick={() => {
                        setCardColumns(count);
                        setLayoutPopoverOpen(false);
                        try {
                          window.localStorage.setItem(
                            COLUMNS_STORAGE_KEY,
                            String(count),
                          );
                        } catch {
                          // Ignore storage errors
                        }
                      }}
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
              aria-label={t("playbooks.columnsOption", {
                count: cardColumns,
              })}
            />
          </Popover>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${cardColumns}, minmax(0, 1fr))`,
            gap: 16,
          }}
        >
          {canWrite && (
            <Card
              hoverable
              onClick={openCreateModal}
              style={{
                height: "100%",
                minHeight: 168,
                background: "transparent",
                border: `1px dashed ${token.colorBorder}`,
                borderRadius: token.borderRadiusLG,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
              styles={{
                body: {
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                },
              }}
            >
              <PlusOutlined
                style={{ fontSize: 20, color: token.colorTextSecondary }}
              />
              <Text type="secondary">{t("connectors.create")}</Text>
            </Card>
          )}

          {cardItems.map((record) => {
            const isHovered = hoveredCardId === record.id;
            const buildJob = record.latestBuildJob;
            const isBuilding =
              buildJob?.status === "queued" || buildJob?.status === "running";
            const isBuildFailed = buildJob?.status === "failed";
            return (
              <Card
                key={record.id}
                hoverable
                onClick={() => {
                  if ((isBuilding || isBuildFailed) && buildJob) {
                    setBuildDrawer({
                      jobId: buildJob.id,
                      name: record.name,
                      code: record.code,
                      description: record.description,
                    });
                    return;
                  }
                  openConnector(record);
                }}
                onMouseEnter={() => setHoveredCardId(record.id)}
                onMouseLeave={() => setHoveredCardId(null)}
                style={{
                  height: "100%",
                  minHeight: 168,
                  background: token.colorBgElevated,
                  border: `1px solid ${isHovered ? token.colorBorder : token.colorBorderSecondary}`,
                  borderRadius: token.borderRadiusLG,
                  boxShadow: isHovered
                    ? token.boxShadowSecondary
                    : token.boxShadowTertiary,
                  transform: isHovered ? "translateY(-1px)" : "none",
                  transition: "all 0.16s ease",
                }}
                styles={{
                  body: {
                    height: "100%",
                    display: "flex",
                    flexDirection: "column",
                    padding: 16,
                  },
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 8,
                  }}
                >
                  <Space size={10} align="start" style={{ minWidth: 0 }}>
                    <PlaybookIconAvatar
                      iconUrl={record.iconUrl}
                      name={record.name}
                      size={38}
                      fallbackIcon={<ApiOutlined />}
                    />
                    <div style={{ minWidth: 0 }}>
                      <Title
                        level={5}
                        ellipsis
                        style={{ margin: 0, fontSize: 15 }}
                      >
                        {record.name}
                      </Title>
                      <Text
                        type="secondary"
                        style={{ fontSize: 12, color: token.colorTextTertiary }}
                      >
                        {record.code}
                      </Text>
                    </div>
                  </Space>
                  <Space
                    size={2}
                    onClick={(e) => e.stopPropagation()}
                    style={{ flexShrink: 0 }}
                  >
                    {isBuilding ? (
                      <Tag
                        color="processing"
                        icon={<LoadingOutlined />}
                        style={{ marginInlineEnd: 0 }}
                      >
                        {t("agentBuild.status.building")}
                      </Tag>
                    ) : isBuildFailed ? (
                      <Tag color="error" style={{ marginInlineEnd: 0 }}>
                        {t("agentBuild.status.failed")}
                      </Tag>
                    ) : (
                      <Tag
                        color={
                          record.status === "draft"
                            ? "warning"
                            : record.status === "enabled"
                              ? "success"
                              : "error"
                        }
                        style={{ marginInlineEnd: 0 }}
                      >
                        {record.status === "draft"
                          ? t("connectors.status.draft")
                          : record.status === "enabled"
                            ? t("connectors.status.enabled")
                            : t("connectors.status.disabled")}
                      </Tag>
                    )}
                    <Dropdown
                      menu={{ items: buildMoreItems(record) }}
                      trigger={["click"]}
                    >
                      <Button
                        type="text"
                        size="small"
                        icon={<MoreOutlined />}
                      />
                    </Dropdown>
                  </Space>
                </div>

                <Text
                  type="secondary"
                  ellipsis={{ tooltip: record.description }}
                  style={{
                    marginTop: 12,
                    marginBottom: 14,
                    minHeight: 40,
                    fontSize: 13,
                    lineHeight: "20px",
                  }}
                >
                  {record.description || "-"}
                </Text>

                <div
                  style={{
                    marginTop: "auto",
                    paddingTop: 10,
                    borderTop: `1px solid ${token.colorBorderSecondary}`,
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Space size={4} wrap>
                    {record.activeVersion !== null ? (
                      <Tag color="processing" style={{ marginInlineEnd: 0 }}>
                        v{record.activeVersion}
                      </Tag>
                    ) : (
                      <Tag color="warning" style={{ marginInlineEnd: 0 }}>
                        {t("connectors.status.draft")}
                      </Tag>
                    )}
                    {record.activeVersion !== null &&
                      record.hasUnpublishedChanges && (
                        <Tag color="warning" style={{ marginInlineEnd: 0 }}>
                          {t("connectors.tag.unpublished")}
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

        <div
          style={{
            paddingTop: 16,
            borderTop: `1px solid ${token.colorBorderSecondary}`,
            display: "flex",
            justifyContent: "flex-end",
          }}
        >
          <Pagination
            current={cardPage}
            total={cardTotal}
            pageSize={cardPageSize}
            showSizeChanger
            pageSizeOptions={[12, 24, 48]}
            onChange={(page, pageSize) => {
              setCardPage(page);
              setCardPageSize(pageSize);
              syncUrl({
                keyword: cardKeyword.trim() || undefined,
                type: cardType,
                status: cardStatus,
                page,
                pageSize,
              });
            }}
          />
        </div>
      </Card>

      <AgentBuildModal
        open={createOpen}
        entityType="connector"
        title={t("connectors.create")}
        nameLabel={t("connectors.col.name")}
        namePlaceholder={t("connectors.placeholder.name")}
        codeLabel={t("connectors.col.code")}
        codePlaceholder={t("connectors.placeholder.code")}
        codePattern={/^[a-z0-9][a-z0-9-]{1,63}$/}
        codePatternMessage={t("connectors.validation.code")}
        descriptionLabel={t("connectors.field.description")}
        descriptionPlaceholder={t("connectors.placeholder.description")}
        fallbackIcon={<ApiOutlined />}
        blankSubmitting={creating}
        retryJob={retryJob}
        onCancel={() => {
          setCreateOpen(false);
          setRetryJob(null);
        }}
        onBlankCreate={handleCreate}
        onBuildStarted={() => {
          setCreateOpen(false);
          setRetryJob(null);
          reloadActiveView();
        }}
      />

      <AgentBuildProgressDrawer
        open={Boolean(buildDrawer)}
        jobId={buildDrawer?.jobId ?? null}
        entityName={buildDrawer?.name}
        initialInput={
          buildDrawer
            ? {
                name: buildDrawer.name,
                code: buildDrawer.code,
                description: buildDrawer.description,
              }
            : null
        }
        canWrite={canWrite}
        onClose={() => setBuildDrawer(null)}
        onRetry={(job) => {
          setBuildDrawer(null);
          setRetryJob(job);
          setCreateOpen(true);
        }}
        onJobUpdated={(job) => {
          if (
            job.status === "succeeded" ||
            job.status === "failed" ||
            job.status === "cancelled"
          ) {
            reloadActiveView();
          }
        }}
        onOpenEntity={(entityId) => {
          const item = cardItems.find((x) => x.id === entityId);
          if (item) {
            openConnector(item);
          } else {
            navigate(
              withTenantQuery(
                `/integrations/connectors/edit?id=${encodeURIComponent(entityId)}`,
                activeTenantCode,
              ),
            );
          }
        }}
      />

      <ConnectorGrantsDrawer
        open={Boolean(grantsTarget)}
        connector={grantsTarget}
        onClose={() => setGrantsTarget(null)}
        onAddGrant={async (grant) => {
          if (!grantsTarget) return;
          const next = [...grantsTarget.grants, grant];
          const updated = await updateMockConnectorGrants(
            grantsTarget.id,
            next,
          );
          setGrantsTarget(updated);
          message.success(t("connectors.toast.grantAdded"));
          reloadActiveView();
        }}
        onRemoveGrant={async (subjectType, subjectId) => {
          if (!grantsTarget) return;
          const next = grantsTarget.grants.filter(
            (g) =>
              !(g.subjectType === subjectType && g.subjectId === subjectId),
          );
          const updated = await updateMockConnectorGrants(
            grantsTarget.id,
            next,
          );
          setGrantsTarget(updated);
          message.success(t("connectors.toast.grantRemoved"));
          reloadActiveView();
        }}
      />
    </PageContainer>
  );
}
