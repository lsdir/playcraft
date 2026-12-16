import { Navigate, Route, Routes } from "react-router";
import {
  RequireAuth,
  RequireGuest,
  RequirePermission,
} from "./auth/RouteGuards.tsx";
import { AdminLayout } from "./components/AdminLayout.tsx";
import { ChangePasswordPage } from "./pages/ChangePasswordPage.tsx";
import { HomePage } from "./pages/HomePage.tsx";
import { JobsPage } from "./pages/JobsPage.tsx";
import { LoginPage } from "./pages/LoginPage.tsx";
import { MembersPage } from "./pages/MembersPage.tsx";
import { ModelsPage } from "./pages/ModelsPage.tsx";
import { OperationLogsPage } from "./pages/OperationLogsPage.tsx";
import { ProfilePage } from "./pages/ProfilePage.tsx";
import { RolesPage } from "./pages/RolesPage.tsx";
import { TenantsPage } from "./pages/TenantsPage.tsx";
import { UsersPage } from "./pages/UsersPage.tsx";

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
        <Route path="ai" element={<HomePage scope="ai" />} />
        <Route
          path="ai/model-providers"
          element={
            <RequirePermission permission="model:read">
              <ModelsPage />
            </RequirePermission>
          }
        />
        <Route
          path="ai/models"
          element={<Navigate to="/ai/model-providers" replace />}
        />
        <Route path="admin" element={<HomePage scope="admin" />} />
        <Route
          path="admin/tenants"
          element={
            <RequirePermission permission="tenant:read">
              <TenantsPage />
            </RequirePermission>
          }
        />
        <Route
          path="admin/users"
          element={
            <RequirePermission permission="user:read">
              <UsersPage />
            </RequirePermission>
          }
        />
        <Route
          path="admin/members"
          element={
            <RequirePermission permission="member:read">
              <MembersPage />
            </RequirePermission>
          }
        />
        <Route
          path="admin/roles"
          element={
            <RequirePermission permission="role:read">
              <RolesPage />
            </RequirePermission>
          }
        />
        <Route
          path="admin/models"
          element={<Navigate to="/ai/model-providers" replace />}
        />
        <Route
          path="admin/jobs"
          element={
            <RequirePermission permission="job:read">
              <JobsPage />
            </RequirePermission>
          }
        />
        <Route
          path="admin/operation-logs"
          element={
            <RequirePermission permission="operation_log:read">
              <OperationLogsPage />
            </RequirePermission>
          }
        />
        <Route path="users" element={<Navigate to="/admin/users" replace />} />
        <Route path="roles" element={<Navigate to="/admin/roles" replace />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
