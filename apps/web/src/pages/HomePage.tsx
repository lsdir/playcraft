import { PageContainer } from "@ant-design/pro-components";
import { Button, Card, Result } from "antd";
import { Navigate, useNavigate } from "react-router";
import { useAuth } from "../auth/AuthContext.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";

export function HomePage() {
  const { user, hasPermission } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();

  if (hasPermission("user:read")) {
    return <Navigate to="/admin/users" replace />;
  }

  if (hasPermission("role:read")) {
    return <Navigate to="/admin/roles" replace />;
  }

  if (hasPermission("job:read")) {
    return <Navigate to="/admin/jobs" replace />;
  }

  if (hasPermission("operation_log:read")) {
    return <Navigate to="/admin/operation-logs" replace />;
  }

  return (
    <PageContainer title={t("home.title")}>
      <Card>
        <Result
          status="info"
          title={t("home.welcome", {
            name: user?.nickName || user?.username || "",
          })}
          subTitle={t("home.noRoleSubtitle")}
          extra={
            <Button type="primary" onClick={() => navigate("/profile")}>
              {t("userMenu.profile")}
            </Button>
          }
        />
      </Card>
    </PageContainer>
  );
}
