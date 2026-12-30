import { Navigate, Route, Routes, useLocation } from "react-router";
import {
  RequireAuth,
  RequireGuest,
  RequirePermission,
} from "./auth/RouteGuards.tsx";
import { AdminLayout } from "./components/AdminLayout.tsx";
import { AppCredentialsPage } from "./pages/AppCredentialsPage.tsx";
import { ChangePasswordPage } from "./pages/ChangePasswordPage.tsx";
import { ConnectorDetailPage } from "./pages/ConnectorDetailPage.tsx";
import { ConnectorEditorPage } from "./pages/ConnectorEditorPage.tsx";
import { ConnectorsPage } from "./pages/ConnectorsPage.tsx";
import { HomePage } from "./pages/HomePage.tsx";
import { JobsPage } from "./pages/JobsPage.tsx";
import { LoginPage } from "./pages/LoginPage.tsx";
import { MembersPage } from "./pages/MembersPage.tsx";
import { ModelsPage } from "./pages/ModelsPage.tsx";
import { OperationLogsPage } from "./pages/OperationLogsPage.tsx";
import { PlaybookDetailPage } from "./pages/PlaybookDetailPage.tsx";
import { PlaybookEditorPage } from "./pages/PlaybookEditorPage.tsx";
import { PlaybookExecutionsPage } from "./pages/PlaybookExecutionsPage.tsx";
import { PlaybooksPage } from "./pages/PlaybooksPage.tsx";
import { ProfilePage } from "./pages/ProfilePage.tsx";
import { RolesPage } from "./pages/RolesPage.tsx";
import { TenantsPage } from "./pages/TenantsPage.tsx";
import { UsersPage } from "./pages/UsersPage.tsx";

function LegacyRedirect({ to }: { readonly to: string }) {
  const { search } = useLocation();
  return <Navigate to={`${to}${search}`} replace />;
}

export function App() {
  return (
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
  );
}
