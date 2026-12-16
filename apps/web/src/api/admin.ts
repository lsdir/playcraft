import type {
  AddTenantMemberRequest,
  AdminUserItem,
  AssignUserRolesRequest,
  CreateModelProviderRequest,
  CreateRoleRequest,
  CreateTenantRequest,
  CreateUserRequest,
  CreateUserResponse,
  ListMembersQuery,
  ListModelProvidersQuery,
  ListOperationLogsQuery,
  ListRolesQuery,
  ListScheduledJobLogsQuery,
  ListScheduledJobsQuery,
  ListTenantsQuery,
  ListUsersQuery,
  ModelOptionGroup,
  ModelProviderItem,
  ModelType,
  OperationLogItem,
  PaginatedResult,
  PermissionDefinition,
  RemoteModelItem,
  ResetPasswordResponse,
  RoleItem,
  SaveModelProviderResponse,
  ScheduledJobItem,
  ScheduledJobLogItem,
  TenantItem,
  TenantMemberItem,
  TestModelResponse,
  UpdateModelProviderRequest,
  UpdateRoleRequest,
  UpdateScheduledJobRequest,
  UpdateTenantRequest,
  UpdateUserRequest,
  UserOptionItem,
} from "@af/shared";
import { apiRequest } from "./client.ts";

function buildQuerySuffix(
  params: Record<string, string | number | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    const text = String(value).trim();
    if (text) search.set(key, text);
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

export async function fetchUsers(
  query: ListUsersQuery = {},
): Promise<PaginatedResult<AdminUserItem>> {
  const suffix = buildQuerySuffix({
    username: query.username,
    nickName: query.nickName,
    status: query.status,
    page: query.page,
    pageSize: query.pageSize,
  });
  return apiRequest<PaginatedResult<AdminUserItem>>(
    `/api/admin/users${suffix}`,
  );
}

export async function createUser(
  payload: CreateUserRequest,
): Promise<CreateUserResponse> {
  return apiRequest<CreateUserResponse>("/api/admin/users", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateUser(
  userId: string,
  payload: UpdateUserRequest,
): Promise<AdminUserItem> {
  const data = await apiRequest<{ user: AdminUserItem }>(
    `/api/admin/users/${userId}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
  return data.user;
}

export async function resetUserPassword(
  userId: string,
): Promise<ResetPasswordResponse> {
  return apiRequest<ResetPasswordResponse>(
    `/api/admin/users/${userId}/reset-password`,
    {
      method: "POST",
    },
  );
}

export async function fetchUserOptions(q?: string): Promise<UserOptionItem[]> {
  const suffix = buildQuerySuffix({ q });
  const data = await apiRequest<{ items: UserOptionItem[] }>(
    `/api/admin/users/options${suffix}`,
  );
  return data.items;
}

export async function fetchMembers(
  query: ListMembersQuery = {},
): Promise<PaginatedResult<TenantMemberItem>> {
  const suffix = buildQuerySuffix({
    username: query.username,
    nickName: query.nickName,
    status: query.status,
    page: query.page,
    pageSize: query.pageSize,
  });
  return apiRequest<PaginatedResult<TenantMemberItem>>(
    `/api/admin/members${suffix}`,
  );
}

export async function addMember(
  payload: AddTenantMemberRequest,
): Promise<TenantMemberItem> {
  const data = await apiRequest<{ member: TenantMemberItem }>(
    "/api/admin/members",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  return data.member;
}

export async function assignMemberRoles(
  userId: string,
  payload: AssignUserRolesRequest,
): Promise<TenantMemberItem> {
  const data = await apiRequest<{ member: TenantMemberItem }>(
    `/api/admin/members/${userId}/roles`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
  );
  return data.member;
}

export async function removeMember(userId: string): Promise<void> {
  await apiRequest<{ ok: true }>(`/api/admin/members/${userId}`, {
    method: "DELETE",
  });
}

export async function fetchTenants(
  query: ListTenantsQuery = {},
): Promise<PaginatedResult<TenantItem>> {
  const suffix = buildQuerySuffix({
    code: query.code,
    name: query.name,
    status: query.status,
    page: query.page,
    pageSize: query.pageSize,
  });
  return apiRequest<PaginatedResult<TenantItem>>(`/api/admin/tenants${suffix}`);
}

export async function createTenant(
  payload: CreateTenantRequest,
): Promise<TenantItem> {
  const data = await apiRequest<{ tenant: TenantItem }>("/api/admin/tenants", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tenant;
}

export async function updateTenant(
  tenantId: string,
  payload: UpdateTenantRequest,
): Promise<TenantItem> {
  const data = await apiRequest<{ tenant: TenantItem }>(
    `/api/admin/tenants/${tenantId}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
  return data.tenant;
}

export async function fetchTenantMembers(
  tenantId: string,
): Promise<TenantMemberItem[]> {
  const data = await apiRequest<{ items: TenantMemberItem[] }>(
    `/api/admin/tenants/${tenantId}/members`,
  );
  return data.items;
}

export async function addTenantMember(
  tenantId: string,
  payload: AddTenantMemberRequest,
): Promise<TenantMemberItem[]> {
  const data = await apiRequest<{ items: TenantMemberItem[] }>(
    `/api/admin/tenants/${tenantId}/members`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  return data.items;
}

export async function removeTenantMember(
  tenantId: string,
  userId: string,
): Promise<void> {
  await apiRequest<{ ok: true }>(
    `/api/admin/tenants/${tenantId}/members/${userId}`,
    {
      method: "DELETE",
    },
  );
}

export async function fetchPermissions(): Promise<PermissionDefinition[]> {
  const data = await apiRequest<{ permissions: PermissionDefinition[] }>(
    "/api/admin/permissions",
  );
  return data.permissions;
}

export async function fetchRoles(
  query: ListRolesQuery = {},
): Promise<PaginatedResult<RoleItem>> {
  const suffix = buildQuerySuffix({
    code: query.code,
    page: query.page,
    pageSize: query.pageSize,
  });
  return apiRequest<PaginatedResult<RoleItem>>(`/api/admin/roles${suffix}`);
}

export async function createRole(
  payload: CreateRoleRequest,
): Promise<RoleItem> {
  const data = await apiRequest<{ role: RoleItem }>("/api/admin/roles", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.role;
}

export async function updateRole(
  roleId: string,
  payload: UpdateRoleRequest,
): Promise<RoleItem> {
  const data = await apiRequest<{ role: RoleItem }>(
    `/api/admin/roles/${roleId}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
  return data.role;
}

export async function deleteRole(roleId: string): Promise<void> {
  await apiRequest<{ ok: true }>(`/api/admin/roles/${roleId}`, {
    method: "DELETE",
  });
}

export async function fetchOperationLogs(
  query: ListOperationLogsQuery = {},
): Promise<PaginatedResult<OperationLogItem>> {
  const suffix = buildQuerySuffix({
    action: query.action,
    username: query.username,
    outcome: query.outcome,
    from: query.from,
    to: query.to,
    page: query.page,
    pageSize: query.pageSize,
  });
  return apiRequest<PaginatedResult<OperationLogItem>>(
    `/api/admin/operation-logs${suffix}`,
  );
}

export async function fetchScheduledJobs(
  query: ListScheduledJobsQuery = {},
): Promise<PaginatedResult<ScheduledJobItem>> {
  const suffix = buildQuerySuffix({
    code: query.code,
    name: query.name,
    scheduleType: query.scheduleType,
    enabled: query.enabled === undefined ? undefined : String(query.enabled),
    page: query.page,
    pageSize: query.pageSize,
  });
  return apiRequest<PaginatedResult<ScheduledJobItem>>(
    `/api/admin/jobs${suffix}`,
  );
}

export async function updateScheduledJob(
  jobId: string,
  payload: UpdateScheduledJobRequest,
): Promise<ScheduledJobItem> {
  const data = await apiRequest<{ job: ScheduledJobItem }>(
    `/api/admin/jobs/${jobId}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
  return data.job;
}

export async function triggerScheduledJob(
  jobId: string,
): Promise<ScheduledJobItem> {
  const data = await apiRequest<{ job: ScheduledJobItem }>(
    `/api/admin/jobs/${jobId}/trigger`,
    {
      method: "POST",
    },
  );
  return data.job;
}

export async function fetchScheduledJobLogs(
  jobId: string,
  query: ListScheduledJobLogsQuery = {},
): Promise<PaginatedResult<ScheduledJobLogItem>> {
  const suffix = buildQuerySuffix({
    triggerType: query.triggerType,
    status: query.status,
    from: query.from,
    to: query.to,
    page: query.page,
    pageSize: query.pageSize,
  });
  return apiRequest<PaginatedResult<ScheduledJobLogItem>>(
    `/api/admin/jobs/${jobId}/logs${suffix}`,
  );
}

export async function fetchModelProviders(
  query: ListModelProvidersQuery = {},
): Promise<PaginatedResult<ModelProviderItem>> {
  const suffix = buildQuerySuffix({
    name: query.name,
    protocol: query.protocol,
    enabled: query.enabled === undefined ? undefined : String(query.enabled),
    page: query.page,
    pageSize: query.pageSize,
  });
  return apiRequest<PaginatedResult<ModelProviderItem>>(
    `/api/admin/model-providers${suffix}`,
  );
}

export async function createModelProvider(
  payload: CreateModelProviderRequest,
): Promise<SaveModelProviderResponse> {
  return apiRequest<SaveModelProviderResponse>("/api/admin/model-providers", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateModelProvider(
  providerId: string,
  payload: UpdateModelProviderRequest,
): Promise<SaveModelProviderResponse> {
  return apiRequest<SaveModelProviderResponse>(
    `/api/admin/model-providers/${providerId}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

export async function deleteModelProvider(providerId: string): Promise<void> {
  await apiRequest<{ ok: true }>(`/api/admin/model-providers/${providerId}`, {
    method: "DELETE",
  });
}

export async function fetchRemoteModels(
  providerId: string,
): Promise<RemoteModelItem[]> {
  const data = await apiRequest<{ models: RemoteModelItem[] }>(
    `/api/admin/model-providers/${providerId}/fetch-models`,
    {
      method: "POST",
    },
  );
  return data.models;
}

export async function testModelProvider(
  providerId: string,
  modelId: string,
): Promise<TestModelResponse> {
  return apiRequest<TestModelResponse>(
    `/api/admin/model-providers/${providerId}/test`,
    {
      method: "POST",
      body: JSON.stringify({ modelId }),
    },
  );
}

export async function fetchModelOptions(filter?: {
  modelType?: ModelType;
}): Promise<ModelOptionGroup[]> {
  const suffix = buildQuerySuffix({
    modelType: filter?.modelType,
  });
  const data = await apiRequest<{ groups: ModelOptionGroup[] }>(
    `/api/models/options${suffix}`,
  );
  return data.groups;
}
