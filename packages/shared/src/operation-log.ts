import type { PageQuery } from "./admin.js";

export const OPERATION_LOG_OUTCOMES = ["success", "failure"] as const;
export type OperationLogOutcome = (typeof OPERATION_LOG_OUTCOMES)[number];

export const OPERATION_LOG_ACTIONS = [
  "auth.login",
  "auth.logout",
  "auth.change_password",
  "profile.update",
  "profile.upload_avatar",
  "user.create",
  "user.update",
  "user.reset_password",
  "user.assign_roles",
  "role.create",
  "role.update",
  "role.delete",
  "job.update",
  "job.trigger",
] as const;

export type OperationLogAction = (typeof OPERATION_LOG_ACTIONS)[number];

export interface OperationLogItem {
  id: string;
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
