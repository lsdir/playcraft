import { DeleteOutlined, DownOutlined, PlusOutlined } from "@ant-design/icons";
import {
  type ActionType,
  PageContainer,
  type ProColumns,
  type ProFormInstance,
  ProTable,
} from "@ant-design/pro-components";
import {
  type CreateRoleRequest,
  PERMISSION_CATALOG,
  type PermissionCode,
  type RoleItem,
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
  Space,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import {
  createRole,
  deleteRole,
  fetchPermissions,
  fetchRoles,
  updateRole,
} from "../api/admin.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { AUTH_ME_QUERY_KEY, useAuth } from "../auth/AuthContext.tsx";
import {
  type LocalizedPermissionGroup,
  PermissionSelector,
} from "../components/PermissionSelector.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import type { MessageKey } from "../preferences/messages.ts";
import { buildCleanSearchParams, parsePositiveInt } from "../utils/urlQuery.ts";

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 20;

const { Text } = Typography;

export function RolesPage() {
  const { hasPermission } = useAuth();
  const { t } = useI18n();
  const { message, modal } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const actionRef = useRef<ActionType | undefined>(undefined);
  const searchFormRef = useRef<ProFormInstance | undefined>(undefined);
  const [searchParams, setSearchParams] = useSearchParams();

  const urlQuery = useMemo(
    () => ({
      code: searchParams.get("code")?.trim() || undefined,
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
    });
  }, [urlQuery.code]);

  const updateUrlQuery = (patch: {
    code?: string;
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

  const canWrite = hasPermission("role:write");

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<RoleItem | null>(null);
  const [form] = Form.useForm<CreateRoleRequest>();

  const permissionsQuery = useQuery({
    queryKey: ["admin", "permissions"],
    queryFn: fetchPermissions,
  });

  const permissionGroups = useMemo<LocalizedPermissionGroup[]>(() => {
    const items = permissionsQuery.data ?? [...PERMISSION_CATALOG];
    const map = new Map<string, LocalizedPermissionGroup>();

    for (const item of items) {
      const groupKey: MessageKey = `perm.group.${item.group}` as MessageKey;
      const labelKey: MessageKey = `perm.${item.code}.label`;
      const descKey: MessageKey = `perm.${item.code}.desc`;

      const localizedItem = {
        code: item.code,
        label: t(labelKey),
        description: t(descKey),
      };

      const existing = map.get(item.group);
      if (existing) {
        existing.items.push(localizedItem);
      } else {
        map.set(item.group, {
          group: item.group,
          groupLabel: t(groupKey) ?? item.groupLabel,
          items: [localizedItem],
        });
      }
    }
    return Array.from(map.values());
  }, [permissionsQuery.data, t]);

  const permissionLabelMap = useMemo(() => {
    const items = permissionsQuery.data ?? [...PERMISSION_CATALOG];
    return new Map(
      items.map((item) => [item.code, t(`perm.${item.code}.label`)]),
    );
  }, [permissionsQuery.data, t]);

  const refreshTable = () => {
    void actionRef.current?.reload();
    void queryClient.invalidateQueries({ queryKey: ["admin", "roles"] });
    void queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
    void queryClient.invalidateQueries({ queryKey: AUTH_ME_QUERY_KEY });
  };

  const closeDrawer = () => {
    setDrawerOpen(false);
    setEditingRole(null);
  };

  const saveMutation = useMutation({
    mutationFn: async (values: CreateRoleRequest) => {
      if (editingRole) {
        return updateRole(editingRole.id, values);
      }
      return createRole(values);
    },
    onSuccess() {
      message.success(
        editingRole
          ? t("roles.msg.updateSuccess")
          : t("roles.msg.createSuccess"),
      );
      closeDrawer();
      form.resetFields();
      refreshTable();
    },
    onError(error) {
      message.error(resolveApiErrorMessage(error, t, "roles.msg.saveFailed"));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteRole,
    onSuccess() {
      message.success(t("roles.msg.deleteSuccess"));
      refreshTable();
    },
    onError(error) {
      message.error(resolveApiErrorMessage(error, t, "roles.msg.deleteFailed"));
    },
  });

  const openCreateDrawer = () => {
    setEditingRole(null);
    form.setFieldsValue({ code: "", description: "", permissions: [] });
    setDrawerOpen(true);
  };

  const openEditDrawer = (role: RoleItem) => {
    setEditingRole(role);
    form.setFieldsValue({
      code: role.code,
      description: role.description,
      permissions: role.permissions,
    });
    setDrawerOpen(true);
  };

  const columns: ProColumns<RoleItem>[] = [
    {
      title: t("roles.col.code"),
      dataIndex: "code",
    },
    {
      title: t("roles.col.description"),
      dataIndex: "description",
      search: false,
      render: (_, record) =>
        record.description || <Text type="secondary">-</Text>,
    },
    {
      title: t("roles.col.permissions"),
      dataIndex: "permissions",
      search: false,
      render: (_, record) =>
        record.permissions.length === 0 ? (
          <Tag>{t("roles.tag.noPermission")}</Tag>
        ) : (
          <Space wrap>
            {record.permissions.map((code: PermissionCode) => (
              <Tooltip key={code} title={code}>
                <Tag color="geekblue">
                  {permissionLabelMap.get(code) ?? code}
                </Tag>
              </Tooltip>
            ))}
          </Space>
        ),
    },
    {
      title: t("roles.col.userCount"),
      dataIndex: "userCount",
      search: false,
    },
    {
      title: t("roles.col.updatedAt"),
      dataIndex: "updatedAt",
      valueType: "dateTime",
      search: false,
    },
  ];

  if (canWrite) {
    columns.push({
      title: t("roles.col.actions"),
      valueType: "option",
      key: "option",
      fixed: "right",
      width: 140,
      render: (_, record) => {
        const moreItems: MenuProps["items"] = [
          {
            key: "delete",
            icon: <DeleteOutlined />,
            label: t("roles.action.delete"),
            danger: true,
            onClick: () => {
              modal.confirm({
                title:
                  record.userCount > 0
                    ? t("roles.confirm.deleteWithUsers", {
                        count: record.userCount,
                      })
                    : t("roles.confirm.delete"),
                okButtonProps: { danger: true },
                onOk: () => deleteMutation.mutateAsync(record.id),
              });
            },
          },
        ];

        return [
          <Button
            key="edit"
            type="link"
            size="small"
            onClick={() => openEditDrawer(record)}
          >
            {t("roles.action.edit")}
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
      <ProTable<RoleItem>
        rowKey="id"
        actionRef={actionRef}
        formRef={searchFormRef}
        columns={columns}
        scroll={{ x: "max-content" }}
        search={{ labelWidth: "auto" }}
        params={{
          code: urlQuery.code,
          page: urlQuery.page,
          pageSize: urlQuery.pageSize,
        }}
        form={{
          initialValues: {
            code: urlQuery.code,
          },
        }}
        onSubmit={(values) => {
          updateUrlQuery({
            code: typeof values.code === "string" ? values.code : undefined,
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
              page,
              pageSize,
            });
          },
        }}
        request={async (params) => {
          try {
            const result = await fetchRoles({
              code: typeof params.code === "string" ? params.code : undefined,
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
              resolveApiErrorMessage(error, t, "roles.msg.loadFailed"),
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
                  onClick={openCreateDrawer}
                >
                  {t("roles.create")}
                </Button>,
              ]
            : []
        }
      />

      <Drawer
        title={
          editingRole
            ? t("roles.modal.editTitle", { code: editingRole.code })
            : t("roles.modal.createTitle")
        }
        open={drawerOpen}
        onClose={closeDrawer}
        width={600}
        destroyOnClose
        footer={
          <Space style={{ width: "100%", justifyContent: "flex-end" }}>
            <Button onClick={closeDrawer}>{t("common.cancel")}</Button>
            <Button
              type="primary"
              loading={saveMutation.isPending}
              onClick={() => form.submit()}
            >
              {t("common.save")}
            </Button>
          </Space>
        }
      >
        <Form<CreateRoleRequest>
          form={form}
          layout="vertical"
          onFinish={(values) => saveMutation.mutate(values)}
        >
          <Form.Item
            label={t("roles.col.code")}
            name="code"
            rules={[
              { required: true, message: t("roles.field.codeRequired") },
              {
                pattern: /^[a-zA-Z0-9._:-]{1,64}$/,
                message: t("roles.field.codePattern"),
              },
            ]}
          >
            <Input placeholder={t("roles.field.codePlaceholder")} />
          </Form.Item>

          <Form.Item label={t("roles.col.description")} name="description">
            <Input.TextArea
              rows={2}
              placeholder={t("roles.field.descPlaceholder")}
            />
          </Form.Item>

          <Form.Item label={t("roles.field.permissions")} name="permissions">
            <PermissionSelector groups={permissionGroups} />
          </Form.Item>
        </Form>
      </Drawer>
    </PageContainer>
  );
}
