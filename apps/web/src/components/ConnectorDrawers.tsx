import {
  DeleteOutlined,
  DownOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  SearchOutlined,
  TeamOutlined,
  UpOutlined,
  UserOutlined,
} from "@ant-design/icons";
import {
  Avatar,
  Button,
  Drawer,
  Empty,
  Form,
  Input,
  type InputRef,
  Popover,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  theme,
} from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { fetchMembers, fetchRoles } from "../api/admin.ts";
import type {
  ConnectorDetail,
  ConnectorGrantItem,
  ConnectorTestResult,
  GrantSubjectType,
  MockSubjectOption,
} from "../api/connectors.ts";
import { testConnector } from "../api/connectors.ts";
import { useI18n } from "../preferences/I18nContext.tsx";
import type { ConnectorParamDef, HttpConnectorConfig } from "../utils/curl.ts";
import { CODE_FONT_FAMILY } from "../utils/monacoTheme.ts";

const { Text } = Typography;

export interface TestTarget {
  label: string;
  isDraft: boolean;
  config: HttpConnectorConfig;
  params: ConnectorParamDef[];
}

interface TestRunDrawerProps {
  open: boolean;
  connectorId: string;
  connectorName: string;
  target: TestTarget | null;
  onClose: () => void;
}

export function ConnectorTestDrawer({
  open,
  connectorId,
  target,
  onClose,
}: TestRunDrawerProps) {
  const { t } = useI18n();
  const { token } = theme.useToken();
  const [form] = Form.useForm<Record<string, string>>();
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ConnectorTestResult | null>(null);
  const [outputOpen, setOutputOpen] = useState(false);

  useEffect(() => {
    if (!open || !target) return;
    const initial: Record<string, string> = {};
    for (const p of target.params) {
      initial[p.name] = p.defaultValue ?? "";
    }
    form.setFieldsValue(initial);
    setResult(null);
    setOutputOpen(false);
  }, [open, target, form]);

  const handleRun = async () => {
    if (!target) return;
    const values = await form.validateFields();
    setRunning(true);
    try {
      const res = await testConnector(connectorId, target.config, values);
      setResult(res);
      setOutputOpen(true);
    } finally {
      setRunning(false);
    }
  };

  return (
    <Drawer
      title={t("connectors.action.test")}
      open={open}
      onClose={onClose}
      width={560}
      destroyOnClose
      styles={{
        body: {
          padding: 0,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        },
      }}
    >
      {target && (
        <>
          {/* Parameters Section */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              flex: 1,
              minHeight: 0,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "10px 20px",
                background: token.colorFillAlter,
                borderBottom: `1px solid ${token.colorBorderSecondary}`,
                flexShrink: 0,
              }}
            >
              <Text strong style={{ fontSize: 13 }}>
                {t("connectors.test.inputTitle")}
              </Text>
              <Button
                size="small"
                type="primary"
                icon={<PlayCircleOutlined />}
                loading={running}
                onClick={() => void handleRun()}
              >
                {t("connectors.test.run")}
              </Button>
            </div>

            <div style={{ flex: 1, overflowY: "auto", padding: "16px 20px" }}>
              {target.params.length === 0 ? (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={t("connectors.params.empty")}
                />
              ) : (
                <Form form={form} layout="vertical">
                  {target.params.map((param) => (
                    <Form.Item
                      key={param.name}
                      name={param.name}
                      label={param.name}
                      rules={
                        param.required
                          ? [
                              {
                                required: true,
                                message: t("connectors.test.requiredParam", {
                                  name: param.name,
                                }),
                              },
                            ]
                          : undefined
                      }
                      style={{ marginBottom: 14 }}
                    >
                      <Input
                        placeholder={
                          param.description ||
                          t("connectors.test.paramPlaceholder")
                        }
                      />
                    </Form.Item>
                  ))}
                </Form>
              )}
            </div>
          </div>

          {/* Output Result Section — only shown after running, collapsible to bottom */}
          {result && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                flexShrink: 0,
                height: outputOpen ? "45%" : 41,
                borderTop: `1px solid ${token.colorBorderSecondary}`,
                background: token.colorBgContainer,
                transition: "height 0.24s cubic-bezier(0.22, 1, 0.36, 1)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "0 12px 0 20px",
                  height: 40,
                  flexShrink: 0,
                  background: token.colorFillAlter,
                  borderBottom: outputOpen
                    ? `1px solid ${token.colorBorderSecondary}`
                    : "none",
                }}
              >
                <Space size={8}>
                  <Text strong style={{ fontSize: 13 }}>
                    {t("connectors.test.outputTitle")}
                  </Text>
                  <Tag
                    color={result.ok ? "success" : "error"}
                    style={{ marginInlineEnd: 0 }}
                  >
                    {result.ok
                      ? t("connectors.test.success")
                      : t("connectors.test.failed")}
                  </Tag>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {result.durationMs}ms
                  </Text>
                </Space>
                <Button
                  type="text"
                  size="small"
                  icon={outputOpen ? <DownOutlined /> : <UpOutlined />}
                  aria-label={
                    outputOpen
                      ? t("connectors.test.collapseOutput")
                      : t("connectors.test.expandOutput")
                  }
                  onClick={() => setOutputOpen((prev) => !prev)}
                />
              </div>

              <div
                style={{
                  flex: 1,
                  overflowY: "auto",
                  padding: "16px 20px",
                  opacity: outputOpen ? 1 : 0,
                  transition: "opacity 0.18s ease",
                }}
              >
                {result.ok ? (
                  <pre
                    style={{
                      margin: 0,
                      fontFamily: CODE_FONT_FAMILY,
                      fontSize: 12.5,
                      lineHeight: 1.65,
                      overflowX: "auto",
                    }}
                  >
                    {JSON.stringify(result.body, null, 2)}
                  </pre>
                ) : (
                  <Text type="danger">
                    {result.message || t("connectors.test.failed")}
                  </Text>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </Drawer>
  );
}

interface HistoryDrawerProps {
  open: boolean;
  connector: ConnectorDetail | null;
  selectedVersionId: string | null;
  onSelectVersion: (versionId: string) => void;
  onClose: () => void;
}

export function ConnectorHistoryDrawer({
  open,
  connector,
  selectedVersionId,
  onSelectVersion,
  onClose,
}: HistoryDrawerProps) {
  const { t } = useI18n();
  const { token } = theme.useToken();
  const versions = [...(connector?.versions ?? [])].sort(
    (a, b) => b.version - a.version,
  );

  return (
    <Drawer
      title={t("connectors.action.history")}
      open={open}
      onClose={onClose}
      width={420}
    >
      {versions.length === 0 ? (
        <Empty description={t("connectors.versions.empty")} />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {versions.map((ver) => {
            const isSelected = selectedVersionId === ver.id;
            return (
              <button
                key={ver.id}
                type="button"
                onClick={() => {
                  onSelectVersion(ver.id);
                  onClose();
                }}
                style={{
                  width: "100%",
                  textAlign: "left",
                  padding: "12px 14px",
                  borderRadius: token.borderRadiusLG,
                  border: `1px solid ${
                    isSelected
                      ? token.colorPrimaryBorder
                      : token.colorBorderSecondary
                  }`,
                  background: isSelected
                    ? token.colorPrimaryBg
                    : token.colorBgContainer,
                  cursor: "pointer",
                  transition: "background 0.15s ease, border-color 0.15s ease",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <Text strong style={{ fontSize: 14 }}>
                    v{ver.version}
                  </Text>
                  {ver.isActive && (
                    <Tag
                      color="success"
                      style={{ marginInlineEnd: 0, fontSize: 11.5 }}
                    >
                      {t("connectors.tag.active")}
                    </Tag>
                  )}
                </div>
                <Text
                  type="secondary"
                  style={{
                    fontSize: 12.5,
                    display: "block",
                    marginTop: 6,
                  }}
                >
                  {ver.changelog}
                </Text>
                <Text
                  type="secondary"
                  style={{
                    fontSize: 11.5,
                    display: "block",
                    marginTop: 6,
                  }}
                >
                  {ver.createdBy} · {new Date(ver.createdAt).toLocaleString()}
                </Text>
              </button>
            );
          })}
        </div>
      )}
    </Drawer>
  );
}

interface GrantsSectionProps {
  subjectType: GrantSubjectType;
  allOptions: MockSubjectOption[];
  grants: ConnectorGrantItem[];
  busyKey: string | null;
  onAdd: (item: MockSubjectOption) => Promise<void>;
  onRemove: (subjectId: string) => Promise<void>;
}

interface GrantedRow {
  subjectId: string;
  label: string;
  code: string;
}

function GrantsSection({
  subjectType,
  allOptions,
  grants,
  busyKey,
  onAdd,
  onRemove,
}: GrantsSectionProps) {
  const { t } = useI18n();
  const { token } = theme.useToken();
  const [filterKeyword, setFilterKeyword] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addQuery, setAddQuery] = useState("");
  const addInputRef = useRef<InputRef>(null);

  const grantedIds = useMemo(
    () => new Set(grants.map((g) => g.subjectId)),
    [grants],
  );
  const optionMap = useMemo(
    () => new Map(allOptions.map((item) => [item.id, item])),
    [allOptions],
  );

  // Filter ONLY currently granted items
  const tableRows: GrantedRow[] = useMemo(() => {
    const q = filterKeyword.trim().toLowerCase();
    return grants
      .map((grant) => {
        const option = optionMap.get(grant.subjectId);
        return {
          subjectId: grant.subjectId,
          label: option?.label ?? grant.subjectLabel,
          code: option?.code ?? grant.subjectId,
        };
      })
      .filter((row) =>
        q
          ? `${row.label} ${row.code} ${row.subjectId}`
              .toLowerCase()
              .includes(q)
          : true,
      );
  }, [grants, optionMap, filterKeyword]);

  // Progressive typeahead matching for ungranted candidates inside the Popover
  const candidateOptions = useMemo(() => {
    const q = addQuery.trim().toLowerCase();
    return allOptions.filter((item) => {
      if (grantedIds.has(item.id)) return false;
      if (!q) return false;
      return `${item.label} ${item.code} ${item.id}`.toLowerCase().includes(q);
    });
  }, [allOptions, grantedIds, addQuery]);

  useEffect(() => {
    if (addOpen) {
      setTimeout(() => addInputRef.current?.focus(), 0);
    } else {
      setAddQuery("");
    }
  }, [addOpen]);

  const handleSelectCandidate = async (target: MockSubjectOption) => {
    await onAdd(target);
    setAddQuery("");
    setAddOpen(false);
  };

  const renderAvatar = (label: string) =>
    subjectType === "role" ? (
      <Avatar
        size={28}
        shape="square"
        icon={<TeamOutlined />}
        style={{
          borderRadius: token.borderRadiusSM,
          background: token.colorFillSecondary,
          color: token.colorTextSecondary,
          flexShrink: 0,
        }}
      />
    ) : (
      <Avatar
        size={28}
        icon={!label ? <UserOutlined /> : undefined}
        style={{
          background: token.colorPrimaryBg,
          color: token.colorPrimary,
          fontSize: 12,
          fontWeight: 500,
          flexShrink: 0,
        }}
      >
        {label.slice(0, 1)}
      </Avatar>
    );

  const addPopoverContent = (
    <div style={{ width: 288 }}>
      <Input
        ref={addInputRef}
        allowClear
        value={addQuery}
        onChange={(e) => setAddQuery(e.target.value)}
        prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
        placeholder={
          subjectType === "user"
            ? t("connectors.grants.typeaheadUsers")
            : t("connectors.grants.typeaheadRoles")
        }
      />

      {addQuery.trim().length > 0 && (
        <div
          style={{
            marginTop: 8,
            maxHeight: 240,
            overflowY: "auto",
            borderTop: `1px solid ${token.colorBorderSecondary}`,
            paddingTop: 6,
          }}
        >
          {candidateOptions.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("connectors.grants.noMatch")}
              style={{ marginBlock: 12 }}
            />
          ) : (
            <Space direction="vertical" size={2} style={{ width: "100%" }}>
              {candidateOptions.map((item) => (
                <Button
                  key={item.id}
                  type="text"
                  block
                  onClick={() => void handleSelectCandidate(item)}
                  style={{
                    height: "auto",
                    padding: "6px 8px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    textAlign: "left",
                  }}
                >
                  <Space size={8} style={{ minWidth: 0 }}>
                    {renderAvatar(item.label)}
                    <div style={{ minWidth: 0, lineHeight: 1.25 }}>
                      <Text ellipsis style={{ display: "block", fontSize: 13 }}>
                        {item.label}
                      </Text>
                      <Text
                        type="secondary"
                        ellipsis
                        style={{
                          display: "block",
                          fontFamily: "monospace",
                          fontSize: 11,
                        }}
                      >
                        {item.code}
                      </Text>
                    </div>
                  </Space>
                  <PlusOutlined
                    style={{ color: token.colorPrimary, fontSize: 12 }}
                  />
                </Button>
              ))}
            </Space>
          )}
        </div>
      )}
    </div>
  );

  return (
    <Space direction="vertical" size={14} style={{ width: "100%" }}>
      <div style={{ display: "flex", gap: 8 }}>
        <Input
          allowClear
          style={{ flex: 1, minWidth: 0 }}
          value={filterKeyword}
          onChange={(e) => setFilterKeyword(e.target.value)}
          prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
          placeholder={
            subjectType === "user"
              ? t("connectors.grants.filterUsers")
              : t("connectors.grants.filterRoles")
          }
        />
        <Popover
          open={addOpen}
          onOpenChange={setAddOpen}
          trigger="click"
          placement="bottomRight"
          content={addPopoverContent}
        >
          <Button type="primary" icon={<PlusOutlined />}>
            {t("connectors.grants.add")}
          </Button>
        </Popover>
      </div>

      <Table<GrantedRow>
        rowKey="subjectId"
        size="middle"
        scroll={{ x: "max-content" }}
        pagination={false}
        dataSource={tableRows}
        locale={{
          emptyText: (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                filterKeyword.trim()
                  ? t("connectors.grants.noMatch")
                  : t("connectors.grants.empty")
              }
            />
          ),
        }}
        columns={[
          {
            title:
              subjectType === "user"
                ? t("connectors.grants.users")
                : t("connectors.grants.roles"),
            dataIndex: "label",
            render: (_, row) => (
              <Space size={10}>
                {renderAvatar(row.label)}
                <div style={{ lineHeight: 1.3 }}>
                  <Text style={{ display: "block", fontSize: 13 }}>
                    {row.label}
                  </Text>
                  <Text
                    type="secondary"
                    style={{
                      display: "block",
                      fontFamily: "monospace",
                      fontSize: 12,
                    }}
                  >
                    {row.code}
                  </Text>
                </div>
              </Space>
            ),
          },
          {
            title: t("connectors.col.actions"),
            key: "actions",
            fixed: "right" as const,
            width: 88,
            render: (_, row) => (
              <Button
                type="text"
                size="small"
                danger
                loading={busyKey === `${subjectType}:${row.subjectId}`}
                icon={<DeleteOutlined />}
                onClick={() => void onRemove(row.subjectId)}
              >
                {t("connectors.grants.remove")}
              </Button>
            ),
          },
        ]}
      />
    </Space>
  );
}

interface GrantsDrawerProps {
  open: boolean;
  connector: ConnectorDetail | null;
  onClose: () => void;
  onAddGrant: (grant: ConnectorGrantItem) => Promise<void>;
  onRemoveGrant: (
    subjectType: GrantSubjectType,
    subjectId: string,
  ) => Promise<void>;
}

export function ConnectorGrantsDrawer({
  open,
  connector,
  onClose,
  onAddGrant,
  onRemoveGrant,
}: GrantsDrawerProps) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<GrantSubjectType>("user");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [userOptions, setUserOptions] = useState<MockSubjectOption[]>([]);
  const [roleOptions, setRoleOptions] = useState<MockSubjectOption[]>([]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void Promise.all([
      fetchMembers({ page: 1, pageSize: 100 }).catch(() => ({ items: [] })),
      fetchRoles({ page: 1, pageSize: 100 }).catch(() => ({ items: [] })),
    ]).then(([membersRes, rolesRes]) => {
      if (!active) return;
      setUserOptions(
        membersRes.items.map((m) => ({
          id: m.userId,
          code: m.username,
          label: m.nickName || m.username,
        })),
      );
      setRoleOptions(
        rolesRes.items.map((r) => ({
          id: r.id,
          code: r.code,
          label: r.description || r.code,
        })),
      );
    });
    return () => {
      active = false;
    };
  }, [open]);

  const userGrants = useMemo(
    () => (connector?.grants ?? []).filter((g) => g.subjectType === "user"),
    [connector?.grants],
  );
  const roleGrants = useMemo(
    () => (connector?.grants ?? []).filter((g) => g.subjectType === "role"),
    [connector?.grants],
  );

  const handleAdd = async (
    subjectType: GrantSubjectType,
    item: MockSubjectOption,
  ) => {
    const key = `${subjectType}:${item.id}`;
    setBusyKey(key);
    try {
      await onAddGrant({
        subjectType,
        subjectId: item.id,
        subjectLabel: item.label,
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemove = async (
    subjectType: GrantSubjectType,
    subjectId: string,
  ) => {
    const key = `${subjectType}:${subjectId}`;
    setBusyKey(key);
    try {
      await onRemoveGrant(subjectType, subjectId);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <Drawer
      title={`${t("connectors.action.grants")} · ${connector?.name ?? ""}`}
      open={open}
      onClose={onClose}
      width={500}
      destroyOnClose
      styles={{ body: { paddingTop: 8 } }}
    >
      <Tabs
        activeKey={activeTab}
        onChange={(key) => setActiveTab(key as GrantSubjectType)}
        items={[
          {
            key: "user",
            label: (
              <Space size={6}>
                <UserOutlined />
                <span>{t("connectors.grants.users")}</span>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {userGrants.length}
                </Text>
              </Space>
            ),
            children: (
              <GrantsSection
                subjectType="user"
                allOptions={userOptions}
                grants={userGrants}
                busyKey={busyKey}
                onAdd={(item) => handleAdd("user", item)}
                onRemove={(id) => handleRemove("user", id)}
              />
            ),
          },
          {
            key: "role",
            label: (
              <Space size={6}>
                <TeamOutlined />
                <span>{t("connectors.grants.roles")}</span>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {roleGrants.length}
                </Text>
              </Space>
            ),
            children: (
              <GrantsSection
                subjectType="role"
                allOptions={roleOptions}
                grants={roleGrants}
                busyKey={busyKey}
                onAdd={(item) => handleAdd("role", item)}
                onRemove={(id) => handleRemove("role", id)}
              />
            ),
          },
        ]}
      />
    </Drawer>
  );
}
