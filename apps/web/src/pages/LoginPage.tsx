import type { LoginRequest } from "@af/shared";
import { LockOutlined, UserOutlined } from "@ant-design/icons";
import { LoginForm, ProFormText } from "@ant-design/pro-components";
import { useMutation } from "@tanstack/react-query";
import { App as AntdApp, theme } from "antd";
import { useLocation, useNavigate } from "react-router";
import { login } from "../api/auth.ts";
import { resolveApiErrorMessage } from "../api/errorMessage.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import { PreferenceControls } from "../components/PreferenceControls.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";
import { resolveSafeRedirect } from "../utils/urlQuery.ts";

export function LoginPage() {
  const { setUser } = useAuth();
  const { t } = useI18n();
  const { token } = theme.useToken();
  const { message } = AntdApp.useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = resolveSafeRedirect(location.state);

  const loginMutation = useMutation({
    mutationFn: login,
    onSuccess(data) {
      setUser(data.user);
      if (data.user.resetPassword) {
        message.info(t("login.resetPasswordRequired"));
        navigate("/change-password", {
          replace: true,
          state: { from: redirectTo },
        });
        return;
      }
      message.success(t("login.success"));
      navigate(redirectTo, { replace: true });
    },
    onError(error) {
      message.error(resolveApiErrorMessage(error, t, "login.failed"));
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
        <LoginForm<LoginRequest>
          logo="/logo.svg"
          title={t("app.title")}
          subTitle={t("app.subtitle")}
          submitter={{
            searchConfig: { submitText: t("login.submit") },
            submitButtonProps: { loading: loginMutation.isPending },
          }}
          onFinish={async (values) => {
            await loginMutation.mutateAsync(values);
            return true;
          }}
        >
          <ProFormText
            name="username"
            fieldProps={{
              size: "large",
              prefix: <UserOutlined />,
              autoFocus: true,
            }}
            placeholder={t("login.usernamePlaceholder")}
            rules={[{ required: true, message: t("login.usernameRequired") }]}
          />

          <ProFormText.Password
            name="password"
            fieldProps={{
              size: "large",
              prefix: <LockOutlined />,
            }}
            placeholder={t("login.passwordPlaceholder")}
            rules={[{ required: true, message: t("login.passwordRequired") }]}
          />
        </LoginForm>
      </div>
    </div>
  );
}
