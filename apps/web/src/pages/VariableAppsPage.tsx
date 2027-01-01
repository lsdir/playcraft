import { DownOutlined, PlusOutlined } from "@ant-design/icons";
import {
  type ActionType,
  PageContainer,
  type ProColumns,
  ProTable,
} from "@ant-design/pro-components";
import {
  RESERVED_VARIABLE_APP_CODES,
  VARIABLE_APP_CODE_PATTERN,
  type VariableAppItem,
} from "@pc/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Dropdown,
  Form,
  Input,
  Modal,
  Space,
  Typography,
} from "antd";
import { useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import {
  createVariableApp,
  deleteVariableApp,
  fetchVariableApps,
  updateVariableApp,
} from "../api/variables.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import { withTenantQuery } from "../utils/urlQuery.ts";

interface AppFormValues {
  code: string;
  name: string;
  description?: string;
}

export function VariableAppsPage() {
  const { hasPermission, user } = useAuth();
  const { t } = useI18n();
  const { message, modal } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const actionRef = useRef<ActionType | undefined>(undefined);
  const [searchParams, setSearchParams] = useSearchParams();
  const [form] = Form.useForm<AppFormValues>();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<VariableAppItem | null>(null);

  const canWrite = hasPermission("variable:write");
  const tenantCode = user?.currentTenant?.code;

  const initialName = searchParams.get("name") ?? "";
  const initialCode = searchParams.get("code") ?? "";
  const initialPage = Math.max(1, Number(searchParams.get("page")) || 1);
  const initialPageSize = Math.min(
    100,
    Math.max(1, Number(searchParams.get("pageSize")) || 20),
  );

  const syncUrlParams = (params: {
    name?: string;
    code?: string;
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

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    setModalOpen(true);
  };

  const openEdit = (item: VariableAppItem) => {
    setEditing(item);
    form.setFieldsValue({
      code: item.code,
      name: item.name,
      description: item.description,
    });
    setModalOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: async (values: AppFormValues) => {
      if (editing) {
        return updateVariableApp(editing.id, {
          name: values.name,
          description: values.description ?? "",
        });
      }
      return createVariableApp({
        code: values.code,
        name: values.name,
        description: values.description ?? "",
      });
    },
    onSuccess: () => {
      message.success(
        editing ? t("variables.msg.updated") : t("variables.msg.created"),
      );
      setModalOpen(false);
      setEditing(null);
      void queryClient.invalidateQueries({ queryKey: ["variableApps"] });
      void actionRef.current?.reload();
    },
    onError: (err) => {
      message.error(resolveApiErrorMessage(err, t, "variables.msg.saveFailed"));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteVariableApp(id),
    onSuccess: () => {
      message.success(t("variables.msg.deleted"));
      void queryClient.invalidateQueries({ queryKey: ["variableApps"] });
      void actionRef.current?.reload();
    },
    onError: (err) => {
      message.error(
        resolveApiErrorMessage(err, t, "variables.msg.deleteFailed"),
      );
    },
  });

  const handleDelete = (item: VariableAppItem) => {
    modal.confirm({
      title: t("variables.app.deleteConfirmTitle"),
      content: t("variables.app.deleteConfirmContent", { name: item.name }),
      okButtonProps: { danger: true },
      onOk: () => deleteMutation.mutateAsync(item.id),
    });
  };

  const columns: ProColumns<VariableAppItem>[] = [
    {
      title: t("variables.app.col.name"),
      dataIndex: "name",
      align: "left",
      initialValue: initialName || undefined,
      render: (_, record) => (
        <Link
          to={withTenantQuery(
            `/integrations/variables/detail?id=${encodeURIComponent(record.id)}`,
            tenantCode,
          )}
        >
          {record.name}
        </Link>
      ),
    },
    {
      title: t("variables.app.col.code"),
      dataIndex: "code",
      align: "left",
      initialValue: initialCode || undefined,
      render: (_, record) => (
        <Typography.Text
          type="secondary"
          style={{
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          }}
        >
          {record.code}
        </Typography.Text>
      ),
    },
    {
      title: t("variables.app.col.description"),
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
        const manageLink = (
          <Link
            to={withTenantQuery(
              `/integrations/variables/detail?id=${encodeURIComponent(record.id)}`,
              tenantCode,
            )}
          >
            {t("variables.app.action.manage")}
          </Link>
        );
        if (!canWrite) return manageLink;
        return (
          <Space size="middle">
            {manageLink}
            <Dropdown
              menu={{
                items: [
                  {
                    key: "edit",
                    label: t("variables.action.edit"),
                    onClick: () => openEdit(record),
                  },
                  { type: "divider" },
                  {
                    key: "delete",
                    label: t("variables.action.delete"),
                    danger: true,
                    onClick: () => handleDelete(record),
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
    <PageContainer title={false}>
      <ProTable<VariableAppItem>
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
          canWrite
            ? [
                <Button
                  key="create"
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={openCreate}
                >
                  {t("variables.app.create")}
                </Button>,
              ]
            : []
        }
        request={async (params) => {
          const name =
            typeof params.name === "string" ? params.name : undefined;
          const code =
            typeof params.code === "string" ? params.code : undefined;
          const page = params.current ?? 1;
          const pageSize = params.pageSize ?? 20;
          syncUrlParams({ name, code, page, pageSize });
          const res = await fetchVariableApps({ name, code, page, pageSize });
          return {
            data: res.items,
            total: res.total,
            success: true,
          };
        }}
      />

      <Modal
        open={modalOpen}
        title={
          editing
            ? t("variables.app.editTitle")
            : t("variables.app.createTitle")
        }
        confirmLoading={saveMutation.isPending}
        onCancel={() => {
          setModalOpen(false);
          setEditing(null);
        }}
        onOk={() => form.submit()}
        destroyOnHidden
      >
        <Form<AppFormValues>
          form={form}
          layout="vertical"
          onFinish={(values) => saveMutation.mutate(values)}
        >
          <Form.Item
            name="code"
            label={t("variables.app.col.code")}
            rules={[
              { required: true, message: t("variables.app.codeRequired") },
              {
                pattern: VARIABLE_APP_CODE_PATTERN,
                message: t("variables.app.codeInvalid"),
              },
              {
                validator: (_, val: string) =>
                  val && RESERVED_VARIABLE_APP_CODES.has(val.trim())
                    ? Promise.reject(new Error(t("variables.app.codeReserved")))
                    : Promise.resolve(),
              },
            ]}
          >
            <Input
              disabled={Boolean(editing)}
              placeholder="feishu"
              style={{
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              }}
            />
          </Form.Item>
          <Form.Item
            name="name"
            label={t("variables.app.col.name")}
            rules={[
              { required: true, message: t("variables.app.nameRequired") },
            ]}
          >
            <Input placeholder={t("variables.app.namePlaceholder")} />
          </Form.Item>
          <Form.Item
            name="description"
            label={t("variables.app.col.description")}
          >
            <Input.TextArea
              rows={3}
              maxLength={500}
              placeholder={t("variables.app.descPlaceholder")}
            />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
}
