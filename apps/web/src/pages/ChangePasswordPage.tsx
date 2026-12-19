import { LockOutlined } from "@ant-design/icons";
import { LoginForm, ProFormText } from "@ant-design/pro-components";
import type { ChangePasswordRequest } from "@pc/shared";
import { useMutation } from "@tanstack/react-query";
import { App as AntdApp, Button, theme } from "antd";
import { useLocation, useNavigate } from "react-router";
import { changePassword } from "../api/auth.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { PreferenceControls } from "../components/PreferenceControls.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import { resolveSafeRedirect } from "../utils/urlQuery.ts";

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
          background: token.colorBgContainer,
          borderRadius: token.borderRadiusLG,
          boxShadow: token.boxShadowSecondary,
          paddingBlock: 24,
        }}
      >
        <LoginForm<ChangePasswordFormValues>
          logo="/logo.svg"
          title={t("app.title")}
          subTitle={
            mustChange
              ? t("changePassword.forceTitle")
              : t("changePassword.title")
          }
          submitter={{
            searchConfig: { submitText: t("changePassword.submit") },
            submitButtonProps: { loading: mutation.isPending },
          }}
          actions={
            <div style={{ textAlign: "center", width: "100%" }}>
              {mustChange ? (
                <Button
                  type="link"
                  onClick={async () => {
                    await logout();
                    navigate("/login", { replace: true });
                  }}
                >
                  {t("userMenu.logout")}
                </Button>
              ) : (
                <Button type="link" onClick={() => navigate(-1)}>
                  {t("changePassword.back")}
                </Button>
              )}
            </div>
          }
          onFinish={async ({ currentPassword, newPassword }) => {
            await mutation.mutateAsync({ currentPassword, newPassword });
            return true;
          }}
        >
          <ProFormText.Password
            name="currentPassword"
            fieldProps={{
              size: "large",
              prefix: <LockOutlined />,
              autoFocus: true,
              autoComplete: "current-password",
            }}
            placeholder={t("changePassword.currentPlaceholder")}
            rules={[
              { required: true, message: t("changePassword.currentRequired") },
            ]}
          />

          <ProFormText.Password
            name="newPassword"
            fieldProps={{
              size: "large",
              prefix: <LockOutlined />,
              autoComplete: "new-password",
            }}
            placeholder={t("changePassword.newPlaceholder")}
            rules={[
              { required: true, message: t("changePassword.newRequired") },
              { min: 8, message: t("validation.passwordMin") },
            ]}
          />

          <ProFormText.Password
            name="confirmPassword"
            dependencies={["newPassword"]}
            fieldProps={{
              size: "large",
              prefix: <LockOutlined />,
              autoComplete: "new-password",
            }}
            placeholder={t("changePassword.confirmPlaceholder")}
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
          />
        </LoginForm>
      </div>
    </div>
  );
}
