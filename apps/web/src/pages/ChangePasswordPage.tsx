import type { ChangePasswordRequest } from "@af/shared";
import { LockOutlined } from "@ant-design/icons";
import { useMutation } from "@tanstack/react-query";
import {
  Alert,
  App as AntdApp,
  Button,
  Form,
  Input,
  Space,
  Typography,
  theme,
} from "antd";
import { useLocation, useNavigate } from "react-router";
import { changePassword } from "../api/auth.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { PreferenceControls } from "../components/PreferenceControls.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import { resolveSafeRedirect } from "../utils/urlQuery.ts";

const { Title } = Typography;

interface ChangePasswordFormValues extends ChangePasswordRequest {
  confirmPassword: string;
}

export function ChangePasswordPage() {
  const { user, setUser, logout } = useAuth();
  const { t } = useI18n();
  const { token } = theme.useToken();
  const { message } = AntdApp.useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = resolveSafeRedirect(location.state);

  const mustChange = Boolean(user?.resetPassword);

  const mutation = useMutation({
    mutationFn: changePassword,
    onSuccess(data) {
      setUser(data.user);
      message.success(t("changePassword.success"));
      navigate(redirectTo, { replace: true });
    },
    onError(error) {
      message.error(resolveApiErrorMessage(error, t, "changePassword.failed"));
    },
  });

  return (
    <div
      style={{
        minHeight: "100vh",
        position: "relative",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: token.colorBgLayout,
        padding: 16,
      }}
    >
      <div style={{ position: "absolute", top: 16, right: 24 }}>
        <PreferenceControls />
      </div>

      <div
        style={{
          width: 400,
          background: token.colorBgContainer,
          borderRadius: token.borderRadiusLG,
          boxShadow: token.boxShadowSecondary,
          padding: 32,
        }}
      >
        <Title level={3} style={{ textAlign: "center", marginBottom: 20 }}>
          {t("changePassword.title")}
        </Title>

        {mustChange && (
          <Alert
            type="warning"
            showIcon
            message={t("changePassword.forceAlert")}
            style={{ marginBottom: 20 }}
          />
        )}

        <Form<ChangePasswordFormValues>
          layout="vertical"
          onFinish={({ currentPassword, newPassword }) =>
            mutation.mutate({ currentPassword, newPassword })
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
              size="large"
              prefix={<LockOutlined />}
              placeholder={t("changePassword.currentPlaceholder")}
              autoFocus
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
              size="large"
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
              size="large"
              prefix={<LockOutlined />}
              placeholder={t("changePassword.confirmPlaceholder")}
            />
          </Form.Item>

          <Form.Item style={{ marginBottom: 0, marginTop: 24 }}>
            <Space style={{ width: "100%", justifyContent: "space-between" }}>
              {mustChange ? (
                <Button
                  size="large"
                  onClick={async () => {
                    await logout();
                    navigate("/login", { replace: true });
                  }}
                >
                  {t("userMenu.logout")}
                </Button>
              ) : (
                <Button size="large" onClick={() => navigate(-1)}>
                  {t("changePassword.back")}
                </Button>
              )}

              <Button
                type="primary"
                size="large"
                htmlType="submit"
                loading={mutation.isPending}
              >
                {t("changePassword.submit")}
              </Button>
            </Space>
          </Form.Item>
        </Form>
      </div>
    </div>
  );
}
