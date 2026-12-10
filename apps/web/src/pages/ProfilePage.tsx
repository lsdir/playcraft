import {
  type ChangePasswordRequest,
  type PermissionCode,
  type UpdateProfileRequest,
  isSystemAdmin,
} from "@af/shared";
import { LockOutlined, UploadOutlined } from "@ant-design/icons";
import { PageContainer } from "@ant-design/pro-components";
import { useMutation } from "@tanstack/react-query";
import {
  App as AntdApp,
  Button,
  Card,
  Divider,
  Form,
  Input,
  Space,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  Upload,
} from "antd";
import { useEffect } from "react";
import { useSearchParams } from "react-router";
import { changePassword, updateProfile, uploadAvatar } from "../api/auth.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { UserAvatar } from "../components/UserAvatar.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import type { MessageKey } from "../preferences/messages.ts";
import { buildCleanSearchParams, parseEnumParam } from "../utils/urlQuery.ts";

const PROFILE_TABS = ["basic", "security"] as const;
type ProfileTab = (typeof PROFILE_TABS)[number];

const ALLOWED_AVATAR_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

const { Text } = Typography;

interface SecurityFormValues extends ChangePasswordRequest {
  confirmPassword: string;
}

export function ProfilePage() {
  const { user, setUser } = useAuth();
  const { t } = useI18n();
  const { message } = AntdApp.useApp();
  const [searchParams, setSearchParams] = useSearchParams();

  const activeTab: ProfileTab =
    parseEnumParam(searchParams.get("tab"), PROFILE_TABS) ?? "basic";

  const [basicForm] = Form.useForm<UpdateProfileRequest>();
  const [securityForm] = Form.useForm<SecurityFormValues>();

  useEffect(() => {
    if (user) {
      basicForm.setFieldsValue({
        nickName: user.nickName,
        email: user.email,
      });
    }
  }, [user, basicForm]);

  const profileMutation = useMutation({
    mutationFn: updateProfile,
    onSuccess(data) {
      setUser(data.user);
      message.success(t("profile.msg.saveSuccess"));
    },
    onError(error) {
      message.error(resolveApiErrorMessage(error, t, "profile.msg.saveFailed"));
    },
  });

  const avatarMutation = useMutation({
    mutationFn: uploadAvatar,
    onSuccess(data) {
      setUser(data.user);
      message.success(t("profile.msg.avatarSuccess"));
    },
    onError(error) {
      message.error(
        resolveApiErrorMessage(error, t, "profile.msg.avatarFailed"),
      );
    },
  });

  const passwordMutation = useMutation({
    mutationFn: changePassword,
    onSuccess(data) {
      setUser(data.user);
      securityForm.resetFields();
      message.success(t("changePassword.success"));
    },
    onError(error) {
      message.error(resolveApiErrorMessage(error, t, "changePassword.failed"));
    },
  });

  const handleTabChange = (key: string) => {
    const next = buildCleanSearchParams({ tab: key }, { tab: "basic" });
    setSearchParams(next, { replace: true });
  };

  if (!user) return null;

  const isAdmin = isSystemAdmin(user.username);

  const basicContent = (
    <div style={{ maxWidth: 720, paddingLeft: 8 }}>
      <div
        style={{
          display: "flex",
          gap: 48,
          alignItems: "flex-start",
          flexWrap: "wrap-reverse",
        }}
      >
        <div style={{ flex: "1 1 320px", maxWidth: 420 }}>
          <Form<UpdateProfileRequest>
            form={basicForm}
            layout="vertical"
            onFinish={(values) => profileMutation.mutate(values)}
          >
            <Form.Item label={t("users.col.username")}>
              <Input value={user.username} disabled />
            </Form.Item>

            <Form.Item
              label={t("users.col.nickName")}
              name="nickName"
              rules={[{ max: 128 }]}
            >
              <Input maxLength={128} />
            </Form.Item>

            <Form.Item
              label={t("users.col.email")}
              name="email"
              rules={[
                {
                  type: "email",
                  message: t("validation.emailInvalid"),
                },
              ]}
            >
              <Input
                placeholder={t("profile.emailPlaceholder")}
                maxLength={255}
              />
            </Form.Item>

            <Form.Item style={{ marginBottom: 0 }}>
              <Button
                type="primary"
                htmlType="submit"
                loading={profileMutation.isPending}
              >
                {t("common.save")}
              </Button>
            </Form.Item>
          </Form>
        </div>

        <Space
          direction="vertical"
          align="center"
          size={16}
          style={{ minWidth: 160, paddingTop: 12 }}
        >
          <UserAvatar
            size={96}
            src={user.avatar}
            name={user.nickName || user.username}
            previewable
            previewLabel={t("profile.viewAvatar")}
          />
          <Upload
            accept="image/png,image/jpeg,image/webp"
            showUploadList={false}
            beforeUpload={(file) => {
              if (!ALLOWED_AVATAR_TYPES.has(file.type)) {
                message.error(t("profile.msg.avatarTypeInvalid"));
                return Upload.LIST_IGNORE;
              }
              if (file.size > MAX_AVATAR_BYTES) {
                message.error(t("profile.msg.avatarTooLarge"));
                return Upload.LIST_IGNORE;
              }
              avatarMutation.mutate(file);
              return false;
            }}
          >
            <Button
              icon={<UploadOutlined />}
              loading={avatarMutation.isPending}
            >
              {t("profile.changeAvatar")}
            </Button>
          </Upload>
        </Space>
      </div>

      <Divider />

      <Space direction="vertical" size={12} style={{ width: "100%" }}>
        <div>
          <Text type="secondary" style={{ display: "block", marginBottom: 8 }}>
            {t("users.col.roles")}
          </Text>
          {isAdmin ? (
            <Tag color="gold">{t("profile.systemAdmin")}</Tag>
          ) : user.roles.length === 0 ? (
            <Tag>{t("users.tag.noRole")}</Tag>
          ) : (
            <Space wrap>
              {user.roles.map((role) => (
                <Tag key={role.id} color="blue">
                  {role.code}
                </Tag>
              ))}
            </Space>
          )}
        </div>

        <div>
          <Text type="secondary" style={{ display: "block", marginBottom: 8 }}>
            {t("roles.col.permissions")}
          </Text>
          {user.permissions.length === 0 ? (
            <Tag>{t("roles.tag.noPermission")}</Tag>
          ) : (
            <Space wrap>
              {user.permissions.map((code: PermissionCode) => (
                <Tooltip key={code} title={code}>
                  <Tag color="geekblue">
                    {t(`perm.${code}.label` as MessageKey) ?? code}
                  </Tag>
                </Tooltip>
              ))}
            </Space>
          )}
        </div>
      </Space>
    </div>
  );

  const securityContent = (
    <div style={{ maxWidth: 420, paddingLeft: 8 }}>
      <Form<SecurityFormValues>
        form={securityForm}
        layout="vertical"
        onFinish={({ currentPassword, newPassword }) =>
          passwordMutation.mutate({ currentPassword, newPassword })
        }
        autoComplete="off"
      >
        <Form.Item
          label={t("changePassword.currentLabel")}
          name="currentPassword"
          rules={[
            { required: true, message: t("changePassword.currentRequired") },
          ]}
        >
          <Input.Password
            prefix={<LockOutlined />}
            placeholder={t("changePassword.currentPlaceholder")}
          />
        </Form.Item>

        <Form.Item
          label={t("changePassword.newLabel")}
          name="newPassword"
          rules={[
            { required: true, message: t("changePassword.newRequired") },
            { min: 8, message: t("validation.passwordMin") },
          ]}
        >
          <Input.Password
            prefix={<LockOutlined />}
            placeholder={t("changePassword.newPlaceholder")}
          />
        </Form.Item>

        <Form.Item
          label={t("changePassword.confirmLabel")}
          name="confirmPassword"
          dependencies={["newPassword"]}
          rules={[
            { required: true, message: t("changePassword.confirmRequired") },
            ({ getFieldValue }) => ({
              validator(_, value) {
                if (!value || getFieldValue("newPassword") === value) {
                  return Promise.resolve();
                }
                return Promise.reject(
                  new Error(t("changePassword.confirmMismatch")),
                );
              },
            }),
          ]}
        >
          <Input.Password
            prefix={<LockOutlined />}
            placeholder={t("changePassword.confirmPlaceholder")}
          />
        </Form.Item>

        <Form.Item style={{ marginBottom: 0 }}>
          <Button
            type="primary"
            htmlType="submit"
            loading={passwordMutation.isPending}
          >
            {t("changePassword.submit")}
          </Button>
        </Form.Item>
      </Form>
    </div>
  );

  return (
    <PageContainer title={t("profile.title")}>
      <Card>
        <Tabs
          tabPosition="left"
          activeKey={activeTab}
          onChange={handleTabChange}
          items={[
            {
              key: "basic",
              label: t("profile.tab.basic"),
              children: basicContent,
            },
            {
              key: "security",
              label: t("profile.tab.security"),
              children: securityContent,
            },
          ]}
        />
      </Card>
    </PageContainer>
  );
}
