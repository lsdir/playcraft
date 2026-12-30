import { PageContainer } from "@ant-design/pro-components";
import { Button, Card, Result } from "antd";
import { Navigate, useLocation, useNavigate } from "react-router";
import { useAuth } from "../auth/AuthContext.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";

export interface HomePageProps {
  readonly scope?: "all" | "ai" | "admin";
}

export function HomePage({ scope = "all" }: HomePageProps) {
  const { user, hasPermission } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const suffix = location.search;

  if (scope !== "admin" && hasPermission("playbook:read")) {
    return <Navigate to={`/ai/playbooks${suffix}`} replace />;
  }

  if (scope !== "admin" && hasPermission("playbook_execution:read")) {
    return <Navigate to={`/ai/executions${suffix}`} replace />;
  }

  if (scope !== "admin" && hasPermission("model:read")) {
    return <Navigate to={`/ai/model-providers${suffix}`} replace />;
  }

  if (scope !== "ai") {
    if (hasPermission("member:read")) {
      return <Navigate to={`/admin/members${suffix}`} replace />;
    }

    if (hasPermission("user:read")) {
      return <Navigate to={`/admin/users${suffix}`} replace />;
    }

    if (hasPermission("tenant:read")) {
      return <Navigate to={`/admin/tenants${suffix}`} replace />;
    }

    if (hasPermission("role:read")) {
      return <Navigate to={`/admin/roles${suffix}`} replace />;
    }

    if (hasPermission("app_credential:read")) {
      return <Navigate to={`/admin/app-credentials${suffix}`} replace />;
    }

    if (hasPermission("job:read")) {
      return <Navigate to={`/admin/jobs${suffix}`} replace />;
    }

    if (hasPermission("operation_log:read")) {
      return <Navigate to={`/admin/operation-logs${suffix}`} replace />;
    }
  }

  return (
    <PageContainer title={false}>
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
