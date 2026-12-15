import type { PermissionCode, UserStatus } from "./permissions.js";
import type { TenantRef } from "./tenant.js";

export interface RoleRef {
  id: string;
  code: string;
}

export interface AuthUser {
  id: string;
  username: string;
  nickName: string;
  email: string;
  avatar: string;
  status: UserStatus;
  resetPassword: boolean;
  tenantId: string | null;
  currentTenant: TenantRef | null;
  tenants: TenantRef[];
  roles: RoleRef[];
  permissions: PermissionCode[];
}

export interface AuthResponse {
  user: AuthUser;
}

export interface LoginRequest {
  username: string;
  password: string;
}

export interface UpdateProfileRequest {
  nickName?: string;
  email?: string;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
  };
}
