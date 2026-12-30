import {
  AppstoreOutlined,
  CheckCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  EyeOutlined,
  FilterOutlined,
  LoadingOutlined,
  MoreOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  SearchOutlined,
  StopOutlined,
} from "@ant-design/icons";
import { PageContainer } from "@ant-design/pro-components";
import {
  type AgentBuildJobDetail,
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
  Input,
  type MenuProps,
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
  type AgentBuildBaseFormValues,
  AgentBuildModal,
} from "../components/AgentBuildModal.tsx";
import { AgentBuildProgressDrawer } from "../components/AgentBuildProgressDrawer.tsx";
import { PlaybookIconAvatar } from "../components/PlaybookIconPicker.tsx";
import { PlaybookRunDrawer } from "../components/PlaybookRunDrawer.tsx";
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
  const [retryJob, setRetryJob] = useState<AgentBuildJobDetail | null>(null);
  const [buildDrawer, setBuildDrawer] = useState<{
    jobId: string;
    name: string;
    code: string;
    description: string;
  } | null>(null);
  const [hoveredCardId, setHoveredCardId] = useState<string | null>(null);
  const [columns, setColumns] = useState<number>(loadStoredColumns);
  const [layoutPopoverOpen, setLayoutPopoverOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [hoveredColumn, setHoveredColumn] = useState<number | null>(null);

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
  const [runTarget, setRunTarget] = useState<PlaybookItem | null>(null);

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
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      return items.some(
        (item) =>
          item.latestBuildJob?.status === "queued" ||
          item.latestBuildJob?.status === "running",
      )
        ? 2500
        : false;
    },
  });

  const invalidateList = () => {
    void queryClient.invalidateQueries({ queryKey: ["playbooks-list"] });
  };

  const createMutation = useMutation({
    mutationFn: createPlaybook,
    onSuccess(created) {
      message.success(t("playbooks.msg.createSuccess"));
      setCreateOpen(false);
      invalidateList();
      navigate(
        withTenantQuery(
          `/workspace/playbooks/edit?id=${encodeURIComponent(created.id)}&step=sop`,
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
    mutationFn: deletePlaybook,
    onSuccess() {
      message.success(t("playbooks.msg.deleteSuccess"));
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
        `/workspace/playbooks/detail?id=${encodeURIComponent(record.id)}`,
        activeTenantCode,
      ),
    );
  };

  const openWorkbench = (record: PlaybookItem) => {
    navigate(
      withTenantQuery(
        `/workspace/playbooks/edit?id=${encodeURIComponent(record.id)}`,
        activeTenantCode,
      ),
    );
  };

  const buildCardMenu = (record: PlaybookItem): MenuProps["items"] => {
    const items: NonNullable<MenuProps["items"]> = [];
    if (record.publishedVersionId) {
      items.push(
        {
          key: "view",
          icon: <EyeOutlined />,
          label: t("playbooks.action.view"),
          onClick: ({ domEvent }) => {
            domEvent.stopPropagation();
            openDetail(record);
          },
        },
        {
          key: "run",
          icon: <PlayCircleOutlined />,
          label: t("playbooks.detail.debug"),
          onClick: ({ domEvent }) => {
            domEvent.stopPropagation();
            setRunTarget(record);
          },
        },
      );
    }
    if (!canWrite) return items;

    items.push({
      key: "edit",
      icon: <EditOutlined />,
      label: t("playbooks.action.edit"),
      onClick: ({ domEvent }) => {
        domEvent.stopPropagation();
        openWorkbench(record);
      },
    });
    if (record.status === "disabled" && record.publishedVersionId) {
      items.push({
        key: "enable",
        icon: <CheckCircleOutlined />,
        label: t("playbooks.action.enable"),
        onClick: ({ domEvent }) => {
          domEvent.stopPropagation();
          toggleStatusMutation.mutate({
            id: record.id,
            status: "published",
          });
        },
      });
    }
    items.push({ type: "divider" as const });
    if (record.status === "published") {
      items.push({
        key: "disable",
        icon: <StopOutlined />,
        label: t("playbooks.action.disable"),
        danger: true,
        onClick: ({ domEvent }) => {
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
      });
    }
    items.push({
      key: "delete",
      icon: <DeleteOutlined />,
      label: t("playbooks.action.delete"),
      danger: true,
      onClick: ({ domEvent }) => {
        domEvent.stopPropagation();
        modal.confirm({
          title: t("playbooks.confirm.delete", { name: record.name }),
          okButtonProps: { danger: true },
          onOk: () => deleteMutation.mutateAsync(record.id),
        });
      },
    });
    return items;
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
                const buildJob = record.latestBuildJob;
                const isBuilding =
                  buildJob?.status === "queued" ||
                  buildJob?.status === "running";
                const isBuildFailed = buildJob?.status === "failed";
                return (
                  <Card
                    key={record.id}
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
                      if (record.publishedVersionId) {
                        openDetail(record);
                      } else {
                        openWorkbench(record);
                      }
                    }}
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
                            color={STATUS_TAG_COLOR[record.status]}
                            style={{ marginInlineEnd: 0 }}
                          >
                            {t(
                              `playbooks.status.${record.status}` as MessageKey,
                            )}
                          </Tag>
                        )}
                        {menuItems && menuItems.length > 0 && (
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

      <AgentBuildModal
        open={createOpen}
        entityType="playbook"
        title={t("playbooks.modal.createTitle")}
        nameLabel={t("playbooks.col.name")}
        namePlaceholder={t("playbooks.form.namePlaceholder")}
        codeLabel={t("playbooks.col.code")}
        codePlaceholder={t("playbooks.form.codePlaceholder")}
        codePattern={/^[a-z0-9][a-z0-9-]{1,63}$/}
        codePatternMessage={t("playbooks.form.codePattern")}
        descriptionLabel={t("playbooks.col.description")}
        descriptionPlaceholder={t("agentBuild.modal.playbookDescPlaceholder")}
        blankSubmitting={createMutation.isPending}
        retryJob={retryJob}
        onCancel={() => {
          setCreateOpen(false);
          setRetryJob(null);
        }}
        onBlankCreate={async (values: AgentBuildBaseFormValues) => {
          await createMutation.mutateAsync({
            code: values.code,
            name: values.name,
            description: values.description,
            iconUrl: values.iconUrl ?? null,
          });
        }}
        onBuildStarted={() => {
          setCreateOpen(false);
          setRetryJob(null);
          invalidateList();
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
            invalidateList();
          }
        }}
        onOpenEntity={(entityId) => {
          const item = (listQuery.data?.items ?? []).find(
            (x) => x.id === entityId,
          );
          if (item?.publishedVersionId) {
            openDetail(item);
          } else {
            navigate(
              withTenantQuery(
                `/workspace/playbooks/edit?id=${encodeURIComponent(entityId)}&step=sop`,
                activeTenantCode,
              ),
            );
          }
        }}
      />

      <PlaybookRunDrawer
        open={Boolean(runTarget)}
        playbookId={runTarget?.id ?? null}
        title={runTarget?.name}
        onClose={() => setRunTarget(null)}
      />
    </PageContainer>
  );
}
