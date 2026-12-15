import type { PermissionCode, UserStatus } from "./permissions.js";

export interface PageQuery {
  page?: number;
  pageSize?: number;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ListUsersQuery extends PageQuery {
  username?: string;
  nickName?: string;
  status?: UserStatus;
}

export interface ListRolesQuery extends PageQuery {
  code?: string;
}

export interface AdminUserItem {
  id: string;
  username: string;
  nickName: string;
  email: string;
  avatar: string;
  status: UserStatus;
  resetPassword: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserOptionItem {
  id: string;
  username: string;
  nickName: string;
  email: string;
  avatar: string;
}

export interface RoleItem {
  id: string;
  code: string;
  description: string;
  permissions: PermissionCode[];
  userCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateUserRequest {
  username: string;
  nickName?: string;
  email?: string;
}

export interface CreateUserResponse {
  user: AdminUserItem;
  temporaryPassword: string;
}

export interface UpdateUserRequest {
  nickName?: string;
  email?: string;
  status?: UserStatus;
}

export interface ResetPasswordResponse {
  temporaryPassword: string;
}

export interface AssignUserRolesRequest {
  roleIds: string[];
}

export interface CreateRoleRequest {
  code: string;
  description?: string;
  permissions: PermissionCode[];
}

export interface UpdateRoleRequest {
  code?: string;
  description?: string;
  permissions?: PermissionCode[];
}
