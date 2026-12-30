import { PageContainer } from "@ant-design/pro-components";
import { Button, Card, Result } from "antd";
import { Navigate, useLocation, useNavigate } from "react-router";
import { useAuth } from "../auth/AuthContext.tsx";
import { useI18n } from "../preferences/I18nContext.tsx";

export interface HomePageProps {
  readonly scope?: "all" | "workspace" | "integrations" | "access" | "system";
}

export function HomePage({ scope = "all" }: HomePageProps) {
  const { user, hasPermission } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const suffix = location.search;

  const allow = (target: NonNullable<HomePageProps["scope"]>) =>
    scope === "all" || scope === target;

  if (allow("workspace")) {
    if (hasPermission("playbook:read")) {
      return <Navigate to={`/workspace/playbooks${suffix}`} replace />;
    }
    if (hasPermission("playbook_execution:read")) {
      return <Navigate to={`/workspace/executions${suffix}`} replace />;
    }
  }

  if (allow("integrations")) {
    if (hasPermission("connector:read")) {
      return <Navigate to={`/integrations/connectors${suffix}`} replace />;
    }
    if (hasPermission("model:read")) {
      return <Navigate to={`/integrations/models${suffix}`} replace />;
    }
  }

  if (allow("access")) {
    if (hasPermission("member:read")) {
      return <Navigate to={`/access/members${suffix}`} replace />;
    }
    if (hasPermission("role:read")) {
      return <Navigate to={`/access/roles${suffix}`} replace />;
    }
    if (hasPermission("user:read")) {
      return <Navigate to={`/access/users${suffix}`} replace />;
    }
    if (hasPermission("tenant:read")) {
      return <Navigate to={`/access/tenants${suffix}`} replace />;
    }
    if (hasPermission("app_credential:read")) {
      return <Navigate to={`/access/app-credentials${suffix}`} replace />;
    }
  }

  if (allow("system")) {
    if (hasPermission("job:read")) {
      return <Navigate to={`/system/jobs${suffix}`} replace />;
    }
    if (hasPermission("operation_log:read")) {
      return <Navigate to={`/system/operation-logs${suffix}`} replace />;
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
