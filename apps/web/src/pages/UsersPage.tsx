import {
  CheckCircleOutlined,
  CopyOutlined,
  DownOutlined,
  KeyOutlined,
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
  type AdminUserItem,
  type CreateUserRequest,
  USER_STATUSES,
  type UserStatus,
} from "@pc/shared";
import { useMutation } from "@tanstack/react-query";
import {
  Alert,
  App as AntdApp,
  Button,
  Descriptions,
  Dropdown,
  Form,
  Input,
  type MenuProps,
  Modal,
  Space,
  Tag,
  Typography,
} from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import {
  createUser,
  fetchUsers,
  resetUserPassword,
  updateUser,
} from "../api/admin.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { UserAvatar } from "../components/UserAvatar.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import {
  buildCleanSearchParams,
  parseEnumParam,
  parsePositiveInt,
} from "../utils/urlQuery.ts";

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 20;

interface RevealedPassword {
  username: string;
  password: string;
  mode: "create" | "reset";
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function UsersPage() {
  const { user: currentUser, hasPermission } = useAuth();
  const { t } = useI18n();
  const { message, modal } = AntdApp.useApp();
  const actionRef = useRef<ActionType | undefined>(undefined);
  const searchFormRef = useRef<ProFormInstance | undefined>(undefined);
  const [searchParams, setSearchParams] = useSearchParams();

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

  const canWrite = hasPermission("user:write");

  const [createOpen, setCreateOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUserItem | null>(null);
  const [revealed, setRevealed] = useState<RevealedPassword | null>(null);

  const [createForm] = Form.useForm<CreateUserRequest>();
  const [editForm] = Form.useForm<{ nickName: string; email: string }>();

  const refreshTable = () => {
    void actionRef.current?.reload();
  };

  const createMutation = useMutation({
    mutationFn: createUser,
    onSuccess(data) {
      setCreateOpen(false);
      createForm.resetFields();
      setRevealed({
        username: data.user.username,
        password: data.temporaryPassword,
        mode: "create",
      });
      refreshTable();
    },
    onError(error) {
      message.error(resolveApiErrorMessage(error, t, "users.msg.createFailed"));
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: { nickName?: string; email?: string; status?: UserStatus };
    }) => updateUser(id, payload),
    onSuccess() {
      message.success(t("users.msg.updateSuccess"));
      setEditingUser(null);
      refreshTable();
    },
    onError(error) {
      message.error(resolveApiErrorMessage(error, t, "users.msg.updateFailed"));
    },
  });

  const resetPasswordMutation = useMutation({
    mutationFn: ({ id }: { id: string; username: string }) =>
      resetUserPassword(id),
    onSuccess(data, variables) {
      setRevealed({
        username: variables.username,
        password: data.temporaryPassword,
        mode: "reset",
      });
      refreshTable();
    },
    onError(error) {
      message.error(resolveApiErrorMessage(error, t, "users.msg.resetFailed"));
    },
  });

  const copyPassword = async (password: string) => {
    try {
      await navigator.clipboard.writeText(password);
      message.success(t("users.msg.passwordCopied"));
    } catch {
      message.error(t("users.msg.copyFailed"));
    }
  };

  const columns: ProColumns<AdminUserItem>[] = [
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
          {record.resetPassword && (
            <Tag color="gold">{t("users.tag.resetPassword")}</Tag>
          )}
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
      title: t("users.col.createdAt"),
      dataIndex: "createdAt",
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
      width: 140,
      render: (_, record) => {
        const isSelf = currentUser?.id === record.id;
        const isActive = record.status === "active";

        const moreItems: MenuProps["items"] = [
          {
            key: "reset",
            icon: <KeyOutlined />,
            label: t("users.action.resetPassword"),
            onClick: () => {
              modal.confirm({
                title: t("users.confirm.resetPassword", {
                  username: record.username,
                }),
                onOk: () =>
                  resetPasswordMutation.mutateAsync({
                    id: record.id,
                    username: record.username,
                  }),
              });
            },
          },
        ];

        if (!isSelf) {
          moreItems.push(
            { type: "divider" },
            {
              key: "status",
              icon: isActive ? <StopOutlined /> : <CheckCircleOutlined />,
              label: isActive
                ? t("users.action.disable")
                : t("users.action.enable"),
              danger: isActive,
              onClick: () => {
                modal.confirm({
                  title: isActive
                    ? t("users.confirm.disable")
                    : t("users.confirm.enable"),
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
          <Button
            key="edit"
            type="link"
            size="small"
            onClick={() => {
              setEditingUser(record);
              editForm.setFieldsValue({
                nickName: record.nickName,
                email: record.email,
              });
            }}
          >
            {t("users.action.edit")}
          </Button>,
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
      <ProTable<AdminUserItem>
        rowKey="id"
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
            const result = await fetchUsers({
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
              resolveApiErrorMessage(error, t, "users.msg.loadFailed"),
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
                  onClick={() => setCreateOpen(true)}
                >
                  {t("users.create")}
                </Button>,
              ]
            : []
        }
      />

      <Modal
        title={t("users.modal.createTitle")}
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={() => createForm.submit()}
        confirmLoading={createMutation.isPending}
        destroyOnHidden
      >
        <Form<CreateUserRequest>
          form={createForm}
          layout="vertical"
          autoComplete="off"
          onFinish={(values) => createMutation.mutate(values)}
        >
          <Form.Item
            label={t("users.col.username")}
            name="username"
            rules={[
              { required: true, message: t("login.usernameRequired") },
              {
                pattern: /^[a-zA-Z0-9._-]{3,64}$/,
                message: t("validation.usernamePattern"),
              },
            ]}
          >
            <Input autoComplete="off" />
          </Form.Item>
          <Form.Item label={t("users.col.nickName")} name="nickName">
            <Input autoComplete="off" maxLength={128} />
          </Form.Item>
          <Form.Item
            label={t("users.col.email")}
            name="email"
            rules={[{ type: "email", message: t("validation.emailInvalid") }]}
          >
            <Input autoComplete="off" maxLength={255} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={
          revealed?.mode === "reset"
            ? t("users.modal.passwordResetTitle")
            : t("users.modal.passwordCreatedTitle")
        }
        open={Boolean(revealed)}
        maskClosable={false}
        onCancel={() => setRevealed(null)}
        footer={[
          <Button
            key="copy"
            type="primary"
            icon={<CopyOutlined />}
            onClick={() => {
              if (revealed) void copyPassword(revealed.password);
            }}
          >
            {t("users.action.copyPassword")}
          </Button>,
          <Button key="done" onClick={() => setRevealed(null)}>
            {t("common.done")}
          </Button>,
        ]}
      >
        {revealed && (
          <Space direction="vertical" size={16} style={{ width: "100%" }}>
            <Alert
              type="warning"
              showIcon
              message={t("users.modal.passwordOnceNotice")}
            />
            <Descriptions column={1} size="small" bordered>
              <Descriptions.Item label={t("users.col.username")}>
                {revealed.username}
              </Descriptions.Item>
              <Descriptions.Item label={t("users.field.tempPassword")}>
                <Typography.Text code>{revealed.password}</Typography.Text>
              </Descriptions.Item>
            </Descriptions>
          </Space>
        )}
      </Modal>

      <Modal
        title={t("users.modal.editTitle", {
          username: editingUser?.username ?? "",
        })}
        open={Boolean(editingUser)}
        onCancel={() => setEditingUser(null)}
        onOk={() => editForm.submit()}
        confirmLoading={updateMutation.isPending}
        destroyOnHidden
      >
        <Form<{ nickName: string; email: string }>
          form={editForm}
          layout="vertical"
          autoComplete="off"
          onFinish={(values) => {
            if (!editingUser) return;
            updateMutation.mutate({ id: editingUser.id, payload: values });
          }}
        >
          <Form.Item label={t("users.col.nickName")} name="nickName">
            <Input autoComplete="off" maxLength={128} />
          </Form.Item>
          <Form.Item
            label={t("users.col.email")}
            name="email"
            rules={[{ type: "email", message: t("validation.emailInvalid") }]}
          >
            <Input autoComplete="off" maxLength={255} />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
}
