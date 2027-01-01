import type { PageQuery } from "./admin.js";

export const OPERATION_LOG_OUTCOMES = ["success", "failure"] as const;
export type OperationLogOutcome = (typeof OPERATION_LOG_OUTCOMES)[number];

export const OPERATION_LOG_ACTIONS = [
  "auth.login",
  "auth.logout",
  "auth.change_password",
  "auth.switch_tenant",
  "profile.update",
  "profile.upload_avatar",
  "tenant.create",
  "tenant.update",
  "tenant.add_member",
  "tenant.remove_member",
  "user.create",
  "user.update",
  "user.reset_password",
  "member.add",
  "member.assign_roles",
  "member.remove",
  "role.create",
  "role.update",
  "role.delete",
  "job.update",
  "job.trigger",
  "model_provider.create",
  "model_provider.update",
  "model_provider.delete",
  "model_provider.test",
  "variable_app.create",
  "variable_app.update",
  "variable_app.delete",
  "variable.create",
  "variable.update",
  "variable.delete",
] as const;

export interface OperationLogItem {
  id: string;
  tenantId: string | null;
  action: string;
  userId: string | null;
  username: string;
  method: string;
  path: string;
  statusCode: number;
  outcome: OperationLogOutcome;
  errorCode: string;
  durationMs: number;
  ip: string;
  userAgent: string;
  requestBody: unknown | null;
  responseBody: unknown | null;
  createdAt: string;
}

export interface ListOperationLogsQuery extends PageQuery {
  action?: string;
  username?: string;
  outcome?: OperationLogOutcome;
  from?: string;
  to?: string;
}
