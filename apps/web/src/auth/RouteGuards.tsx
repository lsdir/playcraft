import type { PermissionCode } from "@pc/shared";
import { Button, Result, Spin, theme } from "antd";
import type { ReactNode } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { useI18n } from "../preferences/I18nContext.tsx";
import { resolveSafeRedirect } from "../utils/urlQuery.ts";
import { useAuth } from "./AuthContext.tsx";

function FullPageSpinner() {
  const { token } = theme.useToken();

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: token.colorBgLayout,
      }}
    >
      <Spin size="large" />
    </div>
  );
}

export function RequireAuth({
  children,
  allowResetPassword = false,
}: {
  children: ReactNode;
  allowResetPassword?: boolean;
}) {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <FullPageSpinner />;
  }

  if (!user) {
    const from = `${location.pathname}${location.search}`;
    return <Navigate to="/login" state={{ from }} replace />;
  }

  if (user.resetPassword && !allowResetPassword) {
    const from = `${location.pathname}${location.search}`;
    return <Navigate to="/change-password" state={{ from }} replace />;
  }

  return <>{children}</>;
}

export function RequireGuest({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <FullPageSpinner />;
  }

  if (user) {
    const redirectTo = resolveSafeRedirect(location.state);
    if (user.resetPassword) {
      return (
        <Navigate to="/change-password" state={{ from: redirectTo }} replace />
      );
    }
    return <Navigate to={redirectTo} replace />;
  }

  return <>{children}</>;
}

export function RequirePermission({
  permission,
  children,
}: {
  permission: PermissionCode;
  children: ReactNode;
}) {
  const { hasPermission } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();

  if (!hasPermission(permission)) {
    return (
      <Result
        status="403"
        title={t("guard.forbiddenTitle")}
        subTitle={t("guard.forbiddenSubtitle")}
        extra={
          <Button type="primary" onClick={() => navigate("/")}>
            {t("guard.backHome")}
          </Button>
        }
      />
    );
  }

  return <>{children}</>;
}
