import type {
  AdminUserItem,
  AssignUserRolesRequest,
  CreateRoleRequest,
  CreateUserRequest,
  CreateUserResponse,
  ListOperationLogsQuery,
  ListRolesQuery,
  ListScheduledJobLogsQuery,
  ListScheduledJobsQuery,
  ListUsersQuery,
  OperationLogItem,
  PaginatedResult,
  PermissionDefinition,
  ResetPasswordResponse,
  RoleItem,
  ScheduledJobItem,
  ScheduledJobLogItem,
  UpdateRoleRequest,
  UpdateScheduledJobRequest,
  UpdateUserRequest,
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

export async function assignUserRoles(
  userId: string,
  payload: AssignUserRolesRequest,
): Promise<AdminUserItem> {
  const data = await apiRequest<{ user: AdminUserItem }>(
    `/api/admin/users/${userId}/roles`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
  );
  return data.user;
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
