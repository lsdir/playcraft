import {
  ArrowLeftOutlined,
  DownOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import {
  type ActionType,
  PageContainer,
  type ProColumns,
  ProTable,
} from "@ant-design/pro-components";
import {
  VARIABLE_KEY_PATTERN,
  type VariableAppItem,
  type VariableItem,
} from "@pc/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Dropdown,
  Form,
  Input,
  Modal,
  Space,
  Switch,
  Tag,
  Typography,
} from "antd";
import { useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import {
  createVariableItem,
  deleteVariableItem,
  fetchVariableApp,
  fetchVariableItems,
  updateVariableItem,
} from "../api/variables.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import { withTenantQuery } from "../utils/urlQuery.ts";

interface VariableFormValues {
  key: string;
  encrypted: boolean;
  value?: string;
  description?: string;
}

export function VariableEntriesPage() {
  const { hasPermission, user } = useAuth();
  const { t } = useI18n();
  const { message, modal } = AntdApp.useApp();
  const navigate = useNavigate();
  const actionRef = useRef<ActionType | undefined>(undefined);
  const [searchParams, setSearchParams] = useSearchParams();
  const [form] = Form.useForm<VariableFormValues>();

  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<VariableItem | null>(null);
  const encryptedWatch = Form.useWatch("encrypted", form) ?? false;

  const appId = searchParams.get("id")?.trim() ?? "";
  const canWrite = hasPermission("variable:write");
  const tenantCode = user?.currentTenant?.code;

  const initialKey = searchParams.get("key") ?? "";
  const initialEncrypted = searchParams.get("encrypted") ?? "";
  const initialPage = Math.max(1, Number(searchParams.get("page")) || 1);
  const initialPageSize = Math.min(
    100,
    Math.max(1, Number(searchParams.get("pageSize")) || 20),
  );

  const appQuery = useQuery<VariableAppItem>({
    queryKey: ["variableApp", appId],
    queryFn: () => fetchVariableApp(appId),
    enabled: Boolean(appId),
  });

  const syncUrlParams = (params: {
    key?: string;
    encrypted?: string;
    page?: number;
    pageSize?: number;
  }) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(params)) {
      if (
        v === undefined ||
        v === "" ||
        (k === "page" && v === 1) ||
        (k === "pageSize" && v === 20)
      ) {
        next.delete(k);
      } else {
        next.set(k, String(v));
      }
    }
    setSearchParams(next, { replace: true });
  };

  const openCreateItem = () => {
    setEditingItem(null);
    form.resetFields();
    form.setFieldsValue({ encrypted: false });
    setItemModalOpen(true);
  };

  const openEditItem = (item: VariableItem) => {
    setEditingItem(item);
    form.setFieldsValue({
      key: item.key,
      encrypted: item.encrypted,
      value: item.encrypted ? "" : (item.value ?? ""),
      description: item.description,
    });
    setItemModalOpen(true);
  };

  const saveItemMutation = useMutation({
    mutationFn: async (values: VariableFormValues) => {
      if (editingItem) {
        return updateVariableItem(appId, editingItem.id, {
          encrypted: values.encrypted,
          value: values.value,
          description: values.description ?? "",
        });
      }
      return createVariableItem(appId, {
        key: values.key,
        encrypted: values.encrypted,
        value: values.value ?? "",
        description: values.description ?? "",
      });
    },
    onSuccess: () => {
      message.success(
        editingItem ? t("variables.msg.updated") : t("variables.msg.created"),
      );
      setItemModalOpen(false);
      setEditingItem(null);
      void actionRef.current?.reload();
    },
    onError: (err) => {
      message.error(resolveApiErrorMessage(err, t, "variables.msg.saveFailed"));
    },
  });

  const deleteItemMutation = useMutation({
    mutationFn: (id: string) => deleteVariableItem(appId, id),
    onSuccess: () => {
      message.success(t("variables.msg.deleted"));
      void actionRef.current?.reload();
    },
    onError: (err) => {
      message.error(
        resolveApiErrorMessage(err, t, "variables.msg.deleteFailed"),
      );
    },
  });

  const handleDeleteItem = (item: VariableItem) => {
    modal.confirm({
      title: t("variables.item.deleteConfirmTitle"),
      content: t("variables.item.deleteConfirmContent", { key: item.key }),
      okButtonProps: { danger: true },
      onOk: () => deleteItemMutation.mutateAsync(item.id),
    });
  };

  const app = appQuery.data;

  const columns: ProColumns<VariableItem>[] = [
    {
      title: t("variables.item.col.key"),
      dataIndex: "key",
      align: "left",
      initialValue: initialKey || undefined,
      render: (_, record) => (
        <Typography.Text
          strong
          style={{
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          }}
        >
          {record.key}
        </Typography.Text>
      ),
    },
    {
      title: t("variables.item.col.encrypted"),
      dataIndex: "encrypted",
      align: "left",
      width: 110,
      valueType: "select",
      initialValue: initialEncrypted || undefined,
      valueEnum: {
        true: { text: t("variables.bool.yes") },
        false: { text: t("variables.bool.no") },
      },
      render: (_, record) =>
        record.encrypted ? (
          <Tag color="warning">{t("variables.bool.yes")}</Tag>
        ) : (
          <Tag>{t("variables.bool.no")}</Tag>
        ),
    },
    {
      title: t("variables.item.col.value"),
      dataIndex: "value",
      align: "left",
      search: false,
      ellipsis: true,
      render: (_, record) =>
        record.encrypted ? (
          <Typography.Text
            type="secondary"
            style={{
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            }}
          >
            ******
          </Typography.Text>
        ) : (
          <Typography.Text
            style={{
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            }}
          >
            {record.value || "-"}
          </Typography.Text>
        ),
    },
    {
      title: t("variables.item.col.description"),
      dataIndex: "description",
      align: "left",
      search: false,
      ellipsis: true,
      render: (_, record) => record.description || "-",
    },
    {
      title: t("variables.col.updatedAt"),
      dataIndex: "updatedAt",
      valueType: "dateTime",
      align: "left",
      search: false,
      width: 180,
    },
    {
      title: t("variables.col.actions"),
      valueType: "option",
      align: "left",
      fixed: "right",
      width: 150,
      render: (_, record) => {
        if (!canWrite) return null;
        return (
          <Space size="middle">
            <Button
              type="link"
              size="small"
              style={{ paddingInline: 0 }}
              onClick={() => openEditItem(record)}
            >
              {t("variables.action.edit")}
            </Button>
            <Dropdown
              menu={{
                items: [
                  {
                    key: "delete",
                    label: t("variables.action.delete"),
                    danger: true,
                    onClick: () => handleDeleteItem(record),
                  },
                ],
              }}
            >
              <Button type="link" size="small" style={{ paddingInline: 0 }}>
                {t("variables.action.more")} <DownOutlined />
              </Button>
            </Dropdown>
          </Space>
        );
      },
    },
  ];

  return (
    <PageContainer
      loading={appQuery.isLoading}
      title={
        <Space>
          <Button
            type="text"
            icon={<ArrowLeftOutlined />}
            aria-label={t("variables.action.back")}
            onClick={() =>
              navigate(withTenantQuery("/integrations/variables", tenantCode))
            }
          />
          <span>{app?.name ?? t("variables.detailTitle")}</span>
        </Space>
      }
      subTitle={
        app ? (
          <Space size="small">
            <Typography.Text
              type="secondary"
              style={{
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              }}
            >
              {app.code}
            </Typography.Text>
            {app.description ? (
              <Typography.Text type="secondary">
                {app.description}
              </Typography.Text>
            ) : null}
          </Space>
        ) : undefined
      }
    >
      <ProTable<VariableItem>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        search={{ labelWidth: "auto" }}
        scroll={{ x: "max-content" }}
        pagination={{
          defaultCurrent: initialPage,
          defaultPageSize: initialPageSize,
          showSizeChanger: true,
        }}
        toolBarRender={() =>
          canWrite && appId
            ? [
                <Button
                  key="create"
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={openCreateItem}
                >
                  {t("variables.item.create")}
                </Button>,
              ]
            : []
        }
        request={async (params) => {
          if (!appId) {
            return { data: [], total: 0, success: true };
          }
          const key = typeof params.key === "string" ? params.key : undefined;
          const encryptedRaw =
            typeof params.encrypted === "string" ? params.encrypted : undefined;
          const encrypted =
            encryptedRaw === "true"
              ? true
              : encryptedRaw === "false"
                ? false
                : undefined;
          const page = params.current ?? 1;
          const pageSize = params.pageSize ?? 20;
          syncUrlParams({ key, encrypted: encryptedRaw, page, pageSize });
          const res = await fetchVariableItems(appId, {
            key,
            encrypted,
            page,
            pageSize,
          });
          return {
            data: res.items,
            total: res.total,
            success: true,
          };
        }}
      />

      <Modal
        open={itemModalOpen}
        title={
          editingItem
            ? t("variables.item.editTitle")
            : t("variables.item.createTitle")
        }
        confirmLoading={saveItemMutation.isPending}
        onCancel={() => {
          setItemModalOpen(false);
          setEditingItem(null);
        }}
        onOk={() => form.submit()}
        destroyOnHidden
      >
        <Form<VariableFormValues>
          form={form}
          layout="vertical"
          onFinish={(values) => saveItemMutation.mutate(values)}
        >
          <Form.Item
            name="key"
            label={t("variables.item.col.key")}
            rules={[
              { required: true, message: t("variables.item.keyRequired") },
              {
                pattern: VARIABLE_KEY_PATTERN,
                message: t("variables.item.keyInvalid"),
              },
            ]}
          >
            <Input
              disabled={Boolean(editingItem)}
              placeholder="app.secret"
              style={{
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              }}
            />
          </Form.Item>
          <Form.Item
            name="encrypted"
            label={t("variables.item.col.encrypted")}
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
          <Form.Item
            name="value"
            label={t("variables.item.col.value")}
            rules={[
              {
                required:
                  !editingItem || (!encryptedWatch && editingItem.encrypted),
                message: t("variables.item.valueRequired"),
              },
            ]}
          >
            {encryptedWatch ? (
              <Input.Password
                placeholder={editingItem?.encrypted ? "******" : ""}
                style={{
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                }}
              />
            ) : (
              <Input
                style={{
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                }}
              />
            )}
          </Form.Item>
          <Form.Item
            name="description"
            label={t("variables.item.col.description")}
          >
            <Input.TextArea rows={3} maxLength={500} />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
}
