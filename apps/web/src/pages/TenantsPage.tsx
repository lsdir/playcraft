import {
  CheckCircleOutlined,
  DownOutlined,
  EditOutlined,
  PlusOutlined,
  StopOutlined,
} from "@ant-design/icons";
import {
  type ActionType,
  PageContainer,
  type ProColumns,
  type ProFormInstance,
  ProTable,
} from "@ant-design/pro-components";
import {
  DEFAULT_TENANT_CODE,
  TENANT_STATUSES,
  type TenantItem,
  type TenantMemberItem,
  type TenantStatus,
} from "@pc/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Drawer,
  Dropdown,
  Form,
  Input,
  type MenuProps,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import {
  addTenantMember,
  createTenant,
  fetchTenantMembers,
  fetchTenants,
  fetchUserOptions,
  removeTenantMember,
  updateTenant,
} from "../api/admin.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { AUTH_ME_QUERY_KEY, useAuth } from "../auth/AuthContext.tsx";
import { UserAvatar } from "../components/UserAvatar.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import {
  buildCleanSearchParams,
  parseEnumParam,
  parsePositiveInt,
} from "../utils/urlQuery.ts";

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 20;
const TENANT_CODE_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

const { Text } = Typography;

interface CreateTenantFormValues {
  code: string;
  name: string;
  description?: string;
}

interface EditTenantFormValues {
  name: string;
  description?: string;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function TenantsPage() {
  const { hasPermission } = useAuth();
  const { t } = useI18n();
  const { message, modal } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const actionRef = useRef<ActionType | undefined>(undefined);
  const searchFormRef = useRef<ProFormInstance | undefined>(undefined);
  const [searchParams, setSearchParams] = useSearchParams();

  const canWrite = hasPermission("tenant:write");

  const [createOpen, setCreateOpen] = useState(false);
  const [editingTenant, setEditingTenant] = useState<TenantItem | null>(null);
  const [membersTenant, setMembersTenant] = useState<TenantItem | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string | undefined>(
    undefined,
  );
  const [userSearch, setUserSearch] = useState("");
  const [createForm] = Form.useForm<CreateTenantFormValues>();
  const [editForm] = Form.useForm<EditTenantFormValues>();

  const urlQuery = useMemo(
    () => ({
      code: searchParams.get("code")?.trim() || undefined,
      name: searchParams.get("name")?.trim() || undefined,
      status: parseEnumParam(searchParams.get("status"), TENANT_STATUSES),
      page: parsePositiveInt(searchParams.get("page"), DEFAULT_PAGE),
      pageSize: parsePositiveInt(
        searchParams.get("pageSize"),
        DEFAULT_PAGE_SIZE,
        100,
      ),
    }),
    [searchParams],
  );

  useEffect(() => {
    searchFormRef.current?.setFieldsValue({
      code: urlQuery.code,
      name: urlQuery.name,
      status: urlQuery.status,
    });
  }, [urlQuery.code, urlQuery.name, urlQuery.status]);

  const updateUrlQuery = (patch: {
    code?: string;
    name?: string;
    status?: TenantStatus;
    page?: number;
    pageSize?: number;
  }) => {
    const next = buildCleanSearchParams(
      patch,
      {
        page: DEFAULT_PAGE,
        pageSize: DEFAULT_PAGE_SIZE,
      },
      searchParams,
    );
    setSearchParams(next, { replace: true });
  };

  const membersQuery = useQuery({
    queryKey: ["tenant-members", membersTenant?.id],
    queryFn: () => fetchTenantMembers(membersTenant?.id ?? ""),
    enabled: Boolean(membersTenant),
  });

  const userOptionsQuery = useQuery({
    queryKey: ["user-options", userSearch],
    queryFn: () => fetchUserOptions(userSearch || undefined),
    enabled: canWrite && Boolean(membersTenant),
  });

  const createMutation = useMutation({
    mutationFn: createTenant,
    onSuccess() {
      message.success(t("tenants.msg.createSuccess"));
      setCreateOpen(false);
      createForm.resetFields();
      void actionRef.current?.reload();
      void queryClient.invalidateQueries({ queryKey: AUTH_ME_QUERY_KEY });
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "tenants.msg.createFailed"),
      );
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: { name?: string; description?: string; status?: TenantStatus };
    }) => updateTenant(id, payload),
    onSuccess() {
      message.success(t("tenants.msg.updateSuccess"));
      setEditingTenant(null);
      void actionRef.current?.reload();
      void queryClient.invalidateQueries({ queryKey: AUTH_ME_QUERY_KEY });
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "tenants.msg.updateFailed"),
      );
    },
  });

  const addMemberMutation = useMutation({
    mutationFn: ({
      tenantId,
      userId,
    }: {
      tenantId: string;
      userId: string;
    }) => addTenantMember(tenantId, { userId }),
    onSuccess(items) {
      message.success(t("tenants.msg.memberAddSuccess"));
      setSelectedUserId(undefined);
      queryClient.setQueryData(["tenant-members", membersTenant?.id], items);
      void actionRef.current?.reload();
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "tenants.msg.memberAddFailed"),
      );
    },
  });

  const removeMemberMutation = useMutation({
    mutationFn: ({
      tenantId,
      userId,
    }: {
      tenantId: string;
      userId: string;
    }) => removeTenantMember(tenantId, userId),
    onSuccess() {
      message.success(t("tenants.msg.memberRemoveSuccess"));
      void queryClient.invalidateQueries({
        queryKey: ["tenant-members", membersTenant?.id],
      });
      void actionRef.current?.reload();
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "tenants.msg.memberRemoveFailed"),
      );
    },
  });

  const columns: ProColumns<TenantItem>[] = [
    {
      title: t("tenants.col.code"),
      dataIndex: "code",
      render: (_, record) => (
        <Text code style={{ whiteSpace: "nowrap" }}>
          {record.code}
        </Text>
      ),
    },
    {
      title: t("tenants.col.name"),
      dataIndex: "name",
    },
    {
      title: t("tenants.col.status"),
      dataIndex: "status",
      valueType: "select",
      width: 110,
      valueEnum: {
        active: { text: t("tenants.status.active"), status: "Success" },
        disabled: { text: t("tenants.status.disabled"), status: "Default" },
      },
      render: (_, record) => (
        <Tag color={record.status === "active" ? "green" : "default"}>
          {record.status === "active"
            ? t("tenants.status.active")
            : t("tenants.status.disabled")}
        </Tag>
      ),
    },
    {
      title: t("tenants.col.memberCount"),
      dataIndex: "memberCount",
      search: false,
      width: 100,
    },
    {
      title: t("tenants.col.description"),
      dataIndex: "description",
      search: false,
      ellipsis: true,
    },
    {
      title: t("tenants.col.createdAt"),
      dataIndex: "createdAt",
      valueType: "dateTime",
      search: false,
      width: 180,
    },
    {
      title: t("tenants.col.actions"),
      valueType: "option",
      key: "option",
      fixed: "right",
      width: canWrite ? 140 : 80,
      render: (_, record) => {
        const membersBtn = (
          <Button
            key="members"
            type="link"
            size="small"
            onClick={() => {
              setMembersTenant(record);
              setSelectedUserId(undefined);
              setUserSearch("");
            }}
          >
            {t("tenants.action.members")}
          </Button>
        );

        if (!canWrite) {
          return [membersBtn];
        }

        const isDefault = record.code === DEFAULT_TENANT_CODE;
        const isActive = record.status === "active";
        const moreItems: MenuProps["items"] = [
          {
            key: "edit",
            icon: <EditOutlined />,
            label: t("tenants.action.edit"),
            onClick: () => {
              setEditingTenant(record);
              editForm.setFieldsValue({
                name: record.name,
                description: record.description,
              });
            },
          },
        ];

        if (!isDefault) {
          moreItems.push(
            { type: "divider" },
            {
              key: "toggle",
              icon: isActive ? <StopOutlined /> : <CheckCircleOutlined />,
              label: isActive
                ? t("tenants.action.disable")
                : t("tenants.action.enable"),
              danger: isActive,
              onClick: () => {
                modal.confirm({
                  title: isActive
                    ? t("tenants.confirm.disable", { name: record.name })
                    : t("tenants.confirm.enable", { name: record.name }),
                  okButtonProps: { danger: isActive },
                  onOk: () =>
                    updateMutation.mutateAsync({
                      id: record.id,
                      payload: { status: isActive ? "disabled" : "active" },
                    }),
                });
              },
            },
          );
        }

        return [
          membersBtn,
          <Dropdown key="more" menu={{ items: moreItems }} trigger={["click"]}>
            <Button type="link" size="small">
              <Space size={4}>
                <span>{t("common.more")}</span>
                <DownOutlined />
              </Space>
            </Button>
          </Dropdown>,
        ];
      },
    },
  ];

  return (
    <PageContainer title={false}>
      <ProTable<TenantItem>
        rowKey="id"
        actionRef={actionRef}
        formRef={searchFormRef}
        columns={columns}
        scroll={{ x: "max-content" }}
        search={{ labelWidth: "auto" }}
        params={{
          code: urlQuery.code,
          name: urlQuery.name,
          status: urlQuery.status,
          page: urlQuery.page,
          pageSize: urlQuery.pageSize,
        }}
        form={{
          initialValues: {
            code: urlQuery.code,
            name: urlQuery.name,
            status: urlQuery.status,
          },
        }}
        onSubmit={(values) => {
          updateUrlQuery({
            code: asString(values.code),
            name: asString(values.name),
            status: parseEnumParam(
              asString(values.status) ?? null,
              TENANT_STATUSES,
            ),
            page: DEFAULT_PAGE,
            pageSize: urlQuery.pageSize,
          });
        }}
        onReset={() => {
          updateUrlQuery({
            page: DEFAULT_PAGE,
            pageSize: urlQuery.pageSize,
          });
        }}
        pagination={{
          current: urlQuery.page,
          pageSize: urlQuery.pageSize,
          showSizeChanger: true,
          onChange: (page, pageSize) => {
            updateUrlQuery({
              code: urlQuery.code,
              name: urlQuery.name,
              status: urlQuery.status,
              page,
              pageSize,
            });
          },
        }}
        request={async (params) => {
          try {
            const result = await fetchTenants({
              code: asString(params.code),
              name: asString(params.name),
              status: parseEnumParam(
                asString(params.status) ?? null,
                TENANT_STATUSES,
              ),
              page:
                typeof params.page === "number"
                  ? params.page
                  : (params.current ?? DEFAULT_PAGE),
              pageSize: params.pageSize ?? DEFAULT_PAGE_SIZE,
            });
            return {
              data: result.items,
              success: true,
              total: result.total,
            };
          } catch (error) {
            message.error(
              resolveApiErrorMessage(error, t, "tenants.msg.loadFailed"),
            );
            return { data: [], success: false, total: 0 };
          }
        }}
        toolBarRender={() =>
          canWrite
            ? [
                <Button
                  key="create"
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={() => {
                    createForm.resetFields();
                    setCreateOpen(true);
                  }}
                >
                  {t("tenants.create")}
                </Button>,
              ]
            : []
        }
      />

      <Modal
        title={t("tenants.modal.createTitle")}
        open={createOpen}
        confirmLoading={createMutation.isPending}
        onCancel={() => setCreateOpen(false)}
        onOk={() => createForm.submit()}
        destroyOnHidden
      >
        <Form<CreateTenantFormValues>
          form={createForm}
          layout="vertical"
          autoComplete="off"
          onFinish={(values) => createMutation.mutate(values)}
        >
          <Form.Item
            name="code"
            label={t("tenants.form.code")}
            rules={[
              { required: true, message: t("tenants.form.codeRequired") },
              {
                pattern: TENANT_CODE_RE,
                message: t("tenants.form.codePattern"),
              },
            ]}
          >
            <Input
              autoComplete="off"
              placeholder={t("tenants.form.codePlaceholder")}
            />
          </Form.Item>
          <Form.Item
            name="name"
            label={t("tenants.form.name")}
            rules={[
              { required: true, message: t("tenants.form.nameRequired") },
            ]}
          >
            <Input autoComplete="off" maxLength={128} />
          </Form.Item>
          <Form.Item name="description" label={t("tenants.form.description")}>
            <Input.TextArea rows={3} maxLength={500} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={
          editingTenant
            ? t("tenants.modal.editTitle", { code: editingTenant.code })
            : ""
        }
        open={Boolean(editingTenant)}
        confirmLoading={updateMutation.isPending}
        onCancel={() => setEditingTenant(null)}
        onOk={() => editForm.submit()}
        destroyOnHidden
      >
        <Form<EditTenantFormValues>
          form={editForm}
          layout="vertical"
          autoComplete="off"
          onFinish={(values) => {
            if (!editingTenant) return;
            updateMutation.mutate({
              id: editingTenant.id,
              payload: values,
            });
          }}
        >
          <Form.Item
            name="name"
            label={t("tenants.form.name")}
            rules={[
              { required: true, message: t("tenants.form.nameRequired") },
            ]}
          >
            <Input autoComplete="off" maxLength={128} />
          </Form.Item>
          <Form.Item name="description" label={t("tenants.form.description")}>
            <Input.TextArea rows={3} maxLength={500} />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        title={
          membersTenant
            ? t("tenants.members.title", { name: membersTenant.name })
            : ""
        }
        open={Boolean(membersTenant)}
        onClose={() => setMembersTenant(null)}
        width={760}
        destroyOnHidden
      >
        {canWrite && membersTenant && (
          <Space.Compact style={{ width: "100%", marginBottom: 16 }}>
            <Select
              showSearch
              allowClear
              filterOption={false}
              style={{ flex: 1 }}
              value={selectedUserId}
              loading={userOptionsQuery.isFetching}
              placeholder={t("tenants.members.addPlaceholder")}
              options={(userOptionsQuery.data ?? []).map((item) => ({
                value: item.id,
                label:
                  item.nickName && item.nickName !== item.username
                    ? `${item.nickName} (${item.username})`
                    : item.username,
              }))}
              onSearch={setUserSearch}
              onChange={(val) => setSelectedUserId(val)}
            />
            <Button
              type="primary"
              disabled={!selectedUserId}
              loading={addMemberMutation.isPending}
              onClick={() => {
                if (!selectedUserId) return;
                addMemberMutation.mutate({
                  tenantId: membersTenant.id,
                  userId: selectedUserId,
                });
              }}
            >
              {t("tenants.members.addButton")}
            </Button>
          </Space.Compact>
        )}

        <Table<TenantMemberItem>
          rowKey="userId"
          size="small"
          loading={membersQuery.isLoading}
          dataSource={membersQuery.data ?? []}
          pagination={false}
          scroll={{ x: "max-content" }}
          columns={[
            {
              title: t("tenants.members.col.username"),
              dataIndex: "username",
              render: (_, record) => (
                <Space size={8}>
                  <UserAvatar
                    src={record.avatar}
                    name={record.nickName || record.username}
                    size="small"
                  />
                  <span>{record.username}</span>
                </Space>
              ),
            },
            {
              title: t("tenants.members.col.nickName"),
              dataIndex: "nickName",
            },
            {
              title: t("tenants.members.col.email"),
              dataIndex: "email",
            },
            {
              title: t("tenants.members.col.status"),
              dataIndex: "status",
              width: 90,
              render: (_, record) => (
                <Tag color={record.status === "active" ? "green" : "default"}>
                  {record.status === "active"
                    ? t("users.status.active")
                    : t("users.status.disabled")}
                </Tag>
              ),
            },
            {
              title: t("tenants.members.col.joinedAt"),
              dataIndex: "joinedAt",
              width: 170,
              render: (value: string) => new Date(value).toLocaleString(),
            },
            ...(canWrite
              ? [
                  {
                    title: t("tenants.members.col.actions"),
                    key: "actions",
                    fixed: "right" as const,
                    width: 80,
                    render: (_: unknown, record: TenantMemberItem) => (
                      <Button
                        type="link"
                        danger
                        size="small"
                        onClick={() => {
                          if (!membersTenant) return;
                          modal.confirm({
                            title: t("tenants.members.confirmRemove", {
                              username: record.username,
                            }),
                            okButtonProps: { danger: true },
                            onOk: () =>
                              removeMemberMutation.mutateAsync({
                                tenantId: membersTenant.id,
                                userId: record.userId,
                              }),
                          });
                        }}
                      >
                        {t("tenants.members.remove")}
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Drawer>
    </PageContainer>
  );
}
