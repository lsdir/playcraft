import { DeleteOutlined, DownOutlined, PlusOutlined } from "@ant-design/icons";
import {
  type ActionType,
  PageContainer,
  type ProColumns,
  type ProFormInstance,
  ProTable,
} from "@ant-design/pro-components";
import {
  type TenantMemberItem,
  USER_STATUSES,
  type UserStatus,
} from "@pc/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Dropdown,
  Form,
  type MenuProps,
  Modal,
  Select,
  Space,
  Tag,
} from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import {
  addMember,
  assignMemberRoles,
  fetchMembers,
  fetchRoles,
  fetchUserOptions,
  removeMember,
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

interface AddMemberFormValues {
  userId: string;
  roleIds?: string[];
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function MembersPage() {
  const { user: currentUser, hasPermission } = useAuth();
  const { t } = useI18n();
  const { message, modal } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const actionRef = useRef<ActionType | undefined>(undefined);
  const searchFormRef = useRef<ProFormInstance | undefined>(undefined);
  const [searchParams, setSearchParams] = useSearchParams();

  const canWrite = hasPermission("member:write");
  const canLoadRoles = hasPermission("role:read") || canWrite;

  const [addOpen, setAddOpen] = useState(false);
  const [userSearch, setUserSearch] = useState("");
  const [roleTarget, setRoleTarget] = useState<TenantMemberItem | null>(null);
  const [addForm] = Form.useForm<AddMemberFormValues>();
  const [roleForm] = Form.useForm<{ roleIds: string[] }>();

  const urlQuery = useMemo(
    () => ({
      username: searchParams.get("username")?.trim() || undefined,
      nickName: searchParams.get("nickName")?.trim() || undefined,
      status: parseEnumParam(searchParams.get("status"), USER_STATUSES),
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
      username: urlQuery.username,
      nickName: urlQuery.nickName,
      status: urlQuery.status,
    });
  }, [urlQuery.username, urlQuery.nickName, urlQuery.status]);

  const updateUrlQuery = (patch: {
    username?: string;
    nickName?: string;
    status?: UserStatus;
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

  const rolesQuery = useQuery({
    queryKey: ["roles", "options"],
    queryFn: () => fetchRoles({ page: 1, pageSize: 100 }),
    enabled: canLoadRoles,
  });

  const userOptionsQuery = useQuery({
    queryKey: ["user-options", userSearch],
    queryFn: () => fetchUserOptions(userSearch || undefined),
    enabled: canWrite && addOpen,
  });

  const refreshTable = () => {
    void actionRef.current?.reload();
  };

  const addMutation = useMutation({
    mutationFn: addMember,
    onSuccess() {
      message.success(t("members.msg.addSuccess"));
      setAddOpen(false);
      addForm.resetFields();
      refreshTable();
    },
    onError(error) {
      message.error(resolveApiErrorMessage(error, t, "members.msg.addFailed"));
    },
  });

  const assignRolesMutation = useMutation({
    mutationFn: ({ userId, roleIds }: { userId: string; roleIds: string[] }) =>
      assignMemberRoles(userId, { roleIds }),
    onSuccess(updated) {
      message.success(t("members.msg.assignSuccess"));
      setRoleTarget(null);
      if (updated.userId === currentUser?.id) {
        void queryClient.invalidateQueries({ queryKey: AUTH_ME_QUERY_KEY });
      }
      refreshTable();
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "members.msg.assignFailed"),
      );
    },
  });

  const removeMutation = useMutation({
    mutationFn: removeMember,
    onSuccess() {
      message.success(t("members.msg.removeSuccess"));
      refreshTable();
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "members.msg.removeFailed"),
      );
    },
  });

  const roleOptions = useMemo(
    () =>
      (rolesQuery.data?.items ?? []).map((role) => ({
        value: role.id,
        label: role.description
          ? `${role.code} (${role.description})`
          : role.code,
      })),
    [rolesQuery.data],
  );

  const userSelectOptions = useMemo(
    () =>
      (userOptionsQuery.data ?? []).map((item) => ({
        value: item.id,
        label:
          item.nickName && item.nickName !== item.username
            ? `${item.nickName} (${item.username})`
            : item.username,
      })),
    [userOptionsQuery.data],
  );

  const columns: ProColumns<TenantMemberItem>[] = [
    {
      title: t("users.col.username"),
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
      title: t("users.col.nickName"),
      dataIndex: "nickName",
    },
    {
      title: t("users.col.email"),
      dataIndex: "email",
      search: false,
    },
    {
      title: t("users.col.status"),
      dataIndex: "status",
      valueType: "select",
      width: 100,
      valueEnum: {
        active: { text: t("users.status.active"), status: "Success" },
        disabled: { text: t("users.status.disabled"), status: "Error" },
      },
      render: (_, record) => (
        <Tag color={record.status === "active" ? "green" : "red"}>
          {record.status === "active"
            ? t("users.status.active")
            : t("users.status.disabled")}
        </Tag>
      ),
    },
    {
      title: t("users.col.roles"),
      dataIndex: "roles",
      search: false,
      render: (_, record) =>
        record.roles.length > 0 ? (
          <Space wrap size={[4, 4]}>
            {record.roles.map((role) => (
              <Tag key={role.id} color="blue">
                {role.code}
              </Tag>
            ))}
          </Space>
        ) : (
          <Tag>{t("users.tag.noRole")}</Tag>
        ),
    },
    {
      title: t("members.col.joinedAt"),
      dataIndex: "joinedAt",
      valueType: "dateTime",
      search: false,
      width: 180,
    },
  ];

  if (canWrite) {
    columns.push({
      title: t("users.col.actions"),
      valueType: "option",
      key: "option",
      fixed: "right",
      width: 150,
      render: (_, record) => {
        const isSelf = currentUser?.id === record.userId;
        const assignButton = (
          <Button
            key="roles"
            type="link"
            size="small"
            onClick={() => {
              setRoleTarget(record);
              roleForm.setFieldsValue({
                roleIds: record.roles.map((r) => r.id),
              });
            }}
          >
            {t("members.action.assignRoles")}
          </Button>
        );

        if (isSelf) {
          return [assignButton];
        }

        const moreItems: MenuProps["items"] = [
          {
            key: "remove",
            icon: <DeleteOutlined />,
            label: t("members.action.remove"),
            danger: true,
            onClick: () => {
              modal.confirm({
                title: t("members.confirm.remove", {
                  username: record.username,
                }),
                okButtonProps: { danger: true },
                onOk: () => removeMutation.mutateAsync(record.userId),
              });
            },
          },
        ];

        return [
          assignButton,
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
    });
  }

  return (
    <PageContainer title={false}>
      <ProTable<TenantMemberItem>
        rowKey="userId"
        actionRef={actionRef}
        formRef={searchFormRef}
        columns={columns}
        scroll={{ x: "max-content" }}
        search={{ labelWidth: "auto" }}
        params={{
          username: urlQuery.username,
          nickName: urlQuery.nickName,
          status: urlQuery.status,
          page: urlQuery.page,
          pageSize: urlQuery.pageSize,
        }}
        form={{
          initialValues: {
            username: urlQuery.username,
            nickName: urlQuery.nickName,
            status: urlQuery.status,
          },
        }}
        onSubmit={(values) => {
          updateUrlQuery({
            username: asString(values.username),
            nickName: asString(values.nickName),
            status: parseEnumParam(
              asString(values.status) ?? null,
              USER_STATUSES,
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
              username: urlQuery.username,
              nickName: urlQuery.nickName,
              status: urlQuery.status,
              page,
              pageSize,
            });
          },
        }}
        request={async (params) => {
          try {
            const result = await fetchMembers({
              username: asString(params.username),
              nickName: asString(params.nickName),
              status: parseEnumParam(
                asString(params.status) ?? null,
                USER_STATUSES,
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
              resolveApiErrorMessage(error, t, "members.msg.loadFailed"),
            );
            return { data: [], success: false, total: 0 };
          }
        }}
        toolBarRender={() =>
          canWrite
            ? [
                <Button
                  key="add"
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={() => {
                    addForm.resetFields();
                    setUserSearch("");
                    setAddOpen(true);
                  }}
                >
                  {t("members.add")}
                </Button>,
              ]
            : []
        }
      />

      <Modal
        title={t("members.modal.addTitle")}
        open={addOpen}
        onCancel={() => setAddOpen(false)}
        onOk={() => addForm.submit()}
        confirmLoading={addMutation.isPending}
        destroyOnHidden
      >
        <Form<AddMemberFormValues>
          form={addForm}
          layout="vertical"
          onFinish={(values) => addMutation.mutate(values)}
        >
          <Form.Item
            label={t("members.field.user")}
            name="userId"
            rules={[
              { required: true, message: t("members.field.userRequired") },
            ]}
          >
            <Select
              showSearch
              filterOption={false}
              loading={userOptionsQuery.isFetching}
              placeholder={t("tenants.members.addPlaceholder")}
              options={userSelectOptions}
              onSearch={setUserSearch}
            />
          </Form.Item>
          <Form.Item label={t("users.field.roleList")} name="roleIds">
            <Select
              mode="multiple"
              allowClear
              placeholder={t("users.field.selectRoles")}
              options={roleOptions}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={t("members.modal.assignRolesTitle", {
          username: roleTarget?.username ?? "",
        })}
        open={Boolean(roleTarget)}
        onCancel={() => setRoleTarget(null)}
        onOk={() => roleForm.submit()}
        confirmLoading={assignRolesMutation.isPending}
        destroyOnHidden
      >
        <Form<{ roleIds: string[] }>
          form={roleForm}
          layout="vertical"
          onFinish={(values) => {
            if (!roleTarget) return;
            assignRolesMutation.mutate({
              userId: roleTarget.userId,
              roleIds: values.roleIds ?? [],
            });
          }}
        >
          <Form.Item label={t("users.field.roleList")} name="roleIds">
            <Select
              mode="multiple"
              allowClear
              placeholder={t("users.field.selectUserRoles")}
              options={roleOptions}
            />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
}
