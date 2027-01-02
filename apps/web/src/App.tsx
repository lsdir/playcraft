import { Spin } from "antd";
import { Suspense, lazy } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import {
  RequireAuth,
  RequireGuest,
  RequirePermission,
} from "./auth/RouteGuards.tsx";
import { AdminLayout } from "./components/AdminLayout.tsx";
import { HomePage } from "./pages/HomePage.tsx";

const AppCredentialsPage = lazy(() =>
  import("./pages/AppCredentialsPage.tsx").then((m) => ({
    default: m.AppCredentialsPage,
  })),
);
const ChangePasswordPage = lazy(() =>
  import("./pages/ChangePasswordPage.tsx").then((m) => ({
    default: m.ChangePasswordPage,
  })),
);
const ConnectorDetailPage = lazy(() =>
  import("./pages/ConnectorDetailPage.tsx").then((m) => ({
    default: m.ConnectorDetailPage,
  })),
);
const ConnectorEditorPage = lazy(() =>
  import("./pages/ConnectorEditorPage.tsx").then((m) => ({
    default: m.ConnectorEditorPage,
  })),
);
const ConnectorsPage = lazy(() =>
  import("./pages/ConnectorsPage.tsx").then((m) => ({
    default: m.ConnectorsPage,
  })),
);
const VariableAppsPage = lazy(() =>
  import("./pages/VariableAppsPage.tsx").then((m) => ({
    default: m.VariableAppsPage,
  })),
);
const VariableEntriesPage = lazy(() =>
  import("./pages/VariableEntriesPage.tsx").then((m) => ({
    default: m.VariableEntriesPage,
  })),
);
const JobsPage = lazy(() =>
  import("./pages/JobsPage.tsx").then((m) => ({ default: m.JobsPage })),
);
const LoginPage = lazy(() =>
  import("./pages/LoginPage.tsx").then((m) => ({ default: m.LoginPage })),
);
const MembersPage = lazy(() =>
  import("./pages/MembersPage.tsx").then((m) => ({ default: m.MembersPage })),
);
const ModelsPage = lazy(() =>
  import("./pages/ModelsPage.tsx").then((m) => ({ default: m.ModelsPage })),
);
const OAuthAuthorizePage = lazy(() =>
  import("./pages/OAuthAuthorizePage.tsx").then((m) => ({
    default: m.OAuthAuthorizePage,
  })),
);
const OperationLogsPage = lazy(() =>
  import("./pages/OperationLogsPage.tsx").then((m) => ({
    default: m.OperationLogsPage,
  })),
);
const PlaybookDetailPage = lazy(() =>
  import("./pages/PlaybookDetailPage.tsx").then((m) => ({
    default: m.PlaybookDetailPage,
  })),
);
const PlaybookEditorPage = lazy(() =>
  import("./pages/PlaybookEditorPage.tsx").then((m) => ({
    default: m.PlaybookEditorPage,
  })),
);
const PlaybookExecutionsPage = lazy(() =>
  import("./pages/PlaybookExecutionsPage.tsx").then((m) => ({
    default: m.PlaybookExecutionsPage,
  })),
);
const PlaybookSchedulesPage = lazy(() =>
  import("./pages/PlaybookSchedulesPage.tsx").then((m) => ({
    default: m.PlaybookSchedulesPage,
  })),
);
const PlaybooksPage = lazy(() =>
  import("./pages/PlaybooksPage.tsx").then((m) => ({
    default: m.PlaybooksPage,
  })),
);
const ProfilePage = lazy(() =>
  import("./pages/ProfilePage.tsx").then((m) => ({ default: m.ProfilePage })),
);
const RolesPage = lazy(() =>
  import("./pages/RolesPage.tsx").then((m) => ({ default: m.RolesPage })),
);
const TenantsPage = lazy(() =>
  import("./pages/TenantsPage.tsx").then((m) => ({ default: m.TenantsPage })),
);
const UsersPage = lazy(() =>
  import("./pages/UsersPage.tsx").then((m) => ({ default: m.UsersPage })),
);

function RouteLoadingFallback() {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        minHeight: "50vh",
      }}
    >
      <Spin size="large" />
    </div>
  );
}

function LegacyRedirect({ to }: { readonly to: string }) {
  const { search } = useLocation();
  return <Navigate to={`${to}${search}`} replace />;
}

export function App() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <Routes>
        <Route
          path="/login"
          element={
            <RequireGuest>
              <LoginPage />
            </RequireGuest>
          }
        />
        <Route
          path="/change-password"
          element={
            <RequireAuth allowResetPassword>
              <ChangePasswordPage />
            </RequireAuth>
          }
        />
        <Route
          path="/oauth/authorize"
          element={
            <RequireAuth>
              <OAuthAuthorizePage />
            </RequireAuth>
          }
        />

        <Route
          path="/"
          element={
            <RequireAuth>
              <AdminLayout />
            </RequireAuth>
          }
        >
          <Route index element={<HomePage />} />
          <Route path="profile" element={<ProfilePage />} />

          {/* 1. Workspace */}
          <Route path="workspace" element={<HomePage scope="workspace" />} />
          <Route
            path="workspace/playbooks"
            element={
              <RequirePermission permission="playbook:read">
                <PlaybooksPage />
              </RequirePermission>
            }
          />
          <Route
            path="workspace/playbooks/detail"
            element={
              <RequirePermission permission="playbook:read">
                <PlaybookDetailPage />
              </RequirePermission>
            }
          />
          <Route
            path="workspace/playbooks/edit"
            element={
              <RequirePermission permission="playbook:read">
                <PlaybookEditorPage />
              </RequirePermission>
            }
          />
          <Route
            path="workspace/executions"
            element={
              <RequirePermission permission="playbook_execution:read">
                <PlaybookExecutionsPage />
              </RequirePermission>
            }
          />
          <Route
            path="workspace/schedules"
            element={
              <RequirePermission permission="playbook:read">
                <PlaybookSchedulesPage />
              </RequirePermission>
            }
          />

          {/* 2. Integrations */}
          <Route
            path="integrations"
            element={<HomePage scope="integrations" />}
          />
          <Route
            path="integrations/connectors"
            element={
              <RequirePermission permission="connector:read">
                <ConnectorsPage />
              </RequirePermission>
            }
          />
          <Route
            path="integrations/connectors/detail"
            element={
              <RequirePermission permission="connector:read">
                <ConnectorDetailPage />
              </RequirePermission>
            }
          />
          <Route
            path="integrations/variables"
            element={
              <RequirePermission permission="variable:read">
                <VariableAppsPage />
              </RequirePermission>
            }
          />
          <Route
            path="integrations/variables/detail"
            element={
              <RequirePermission permission="variable:read">
                <VariableEntriesPage />
              </RequirePermission>
            }
          />
          <Route
            path="integrations/connectors/edit"
            element={
              <RequirePermission permission="connector:read">
                <ConnectorEditorPage />
              </RequirePermission>
            }
          />
          <Route
            path="integrations/models"
            element={
              <RequirePermission permission="model:read">
                <ModelsPage />
              </RequirePermission>
            }
          />

          {/* 3. Organization & Access */}
          <Route path="access" element={<HomePage scope="access" />} />
          <Route
            path="access/members"
            element={
              <RequirePermission permission="member:read">
                <MembersPage />
              </RequirePermission>
            }
          />
          <Route
            path="access/roles"
            element={
              <RequirePermission permission="role:read">
                <RolesPage />
              </RequirePermission>
            }
          />
          <Route
            path="access/users"
            element={
              <RequirePermission permission="user:read">
                <UsersPage />
              </RequirePermission>
            }
          />
          <Route
            path="access/tenants"
            element={
              <RequirePermission permission="tenant:read">
                <TenantsPage />
              </RequirePermission>
            }
          />
          <Route
            path="access/app-credentials"
            element={
              <RequirePermission permission="app_credential:read">
                <AppCredentialsPage />
              </RequirePermission>
            }
          />

          {/* 4. System */}
          <Route path="system" element={<HomePage scope="system" />} />
          <Route
            path="system/jobs"
            element={
              <RequirePermission permission="job:read">
                <JobsPage />
              </RequirePermission>
            }
          />
          <Route
            path="system/operation-logs"
            element={
              <RequirePermission permission="operation_log:read">
                <OperationLogsPage />
              </RequirePermission>
            }
          />

          {/* Legacy route redirects (preserve query string) */}
          <Route path="ai" element={<LegacyRedirect to="/" />} />
          <Route
            path="ai/playbooks"
            element={<LegacyRedirect to="/workspace/playbooks" />}
          />
          <Route
            path="ai/playbooks/detail"
            element={<LegacyRedirect to="/workspace/playbooks/detail" />}
          />
          <Route
            path="ai/playbooks/edit"
            element={<LegacyRedirect to="/workspace/playbooks/edit" />}
          />
          <Route
            path="ai/executions"
            element={<LegacyRedirect to="/workspace/executions" />}
          />
          <Route
            path="ai/functions"
            element={<LegacyRedirect to="/workspace/playbooks" />}
          />
          <Route
            path="ai/functions/:id"
            element={<LegacyRedirect to="/workspace/playbooks" />}
          />
          <Route
            path="ai/connectors"
            element={<LegacyRedirect to="/integrations/connectors" />}
          />
          <Route
            path="ai/connectors/detail"
            element={<LegacyRedirect to="/integrations/connectors/detail" />}
          />
          <Route
            path="ai/connectors/edit"
            element={<LegacyRedirect to="/integrations/connectors/edit" />}
          />
          <Route
            path="ai/model-providers"
            element={<LegacyRedirect to="/integrations/models" />}
          />
          <Route
            path="ai/models"
            element={<LegacyRedirect to="/integrations/models" />}
          />
          <Route path="admin" element={<LegacyRedirect to="/" />} />
          <Route
            path="admin/tenants"
            element={<LegacyRedirect to="/access/tenants" />}
          />
          <Route
            path="admin/users"
            element={<LegacyRedirect to="/access/users" />}
          />
          <Route
            path="admin/members"
            element={<LegacyRedirect to="/access/members" />}
          />
          <Route
            path="admin/roles"
            element={<LegacyRedirect to="/access/roles" />}
          />
          <Route
            path="admin/app-credentials"
            element={<LegacyRedirect to="/access/app-credentials" />}
          />
          <Route
            path="admin/models"
            element={<LegacyRedirect to="/integrations/models" />}
          />
          <Route
            path="admin/jobs"
            element={<LegacyRedirect to="/system/jobs" />}
          />
          <Route
            path="admin/operation-logs"
            element={<LegacyRedirect to="/system/operation-logs" />}
          />
          <Route path="users" element={<LegacyRedirect to="/access/users" />} />
          <Route path="roles" element={<LegacyRedirect to="/access/roles" />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
