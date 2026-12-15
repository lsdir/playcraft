import type { PageQuery } from "./admin.js";
import type { RoleRef } from "./auth.js";
import type { UserStatus } from "./permissions.js";

export const DEFAULT_TENANT_CODE = "default";
export const TENANT_STATUSES = ["active", "disabled"] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export interface TenantRef {
  id: string;
  code: string;
  name: string;
  status: TenantStatus;
}

export interface TenantItem extends TenantRef {
  description: string;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ListTenantsQuery extends PageQuery {
  code?: string;
  name?: string;
  status?: TenantStatus;
}

export interface CreateTenantRequest {
  code: string;
  name: string;
  description?: string;
}

export interface UpdateTenantRequest {
  name?: string;
  description?: string;
  status?: TenantStatus;
}

export interface SwitchTenantRequest {
  tenantId: string;
}

export interface TenantMemberItem {
  userId: string;
  username: string;
  nickName: string;
  email: string;
  avatar: string;
  status: UserStatus;
  roles: RoleRef[];
  joinedAt: string;
}

export interface ListMembersQuery extends PageQuery {
  username?: string;
  nickName?: string;
  status?: UserStatus;
}

export interface AddTenantMemberRequest {
  userId?: string;
  username?: string;
  roleIds?: string[];
}
