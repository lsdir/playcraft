import type { PageQuery } from "./admin.js";
import type { PlaybookStatus } from "./playbook.js";

export const APP_CREDENTIAL_STATUSES = ["active", "disabled"] as const;
export type AppCredentialStatus = (typeof APP_CREDENTIAL_STATUSES)[number];

export const APP_CREDENTIAL_STATUS_FILTERS = [
  "active",
  "disabled",
  "expired",
] as const;
export type AppCredentialStatusFilter =
  (typeof APP_CREDENTIAL_STATUS_FILTERS)[number];

export const APP_CREDENTIAL_LOG_OUTCOMES = [
  "succeeded",
  "forbidden",
  "rate_limited",
  "failed",
] as const;
export type AppCredentialLogOutcome =
  (typeof APP_CREDENTIAL_LOG_OUTCOMES)[number];

export const DEFAULT_APP_CREDENTIAL_RPS_LIMIT = 10;
export const MAX_APP_CREDENTIAL_RPS_LIMIT = 1000;

export interface AppCredentialPlaybookRef {
  id: string;
  code: string;
  name: string;
  status: PlaybookStatus;
}

export interface AppCredentialItem {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  rpsLimit: number | null;
  status: AppCredentialStatus;
  expiresAt: string | null;
  playbooks: AppCredentialPlaybookRef[];
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAppCredentialRequest {
  name: string;
  description?: string;
  rpsLimit?: number | null;
  expiresAt?: string | null;
  playbookIds?: string[];
}

export interface CreateAppCredentialResponse {
  credential: AppCredentialItem;
  secretKey: string;
}

export interface UpdateAppCredentialRequest {
  name?: string;
  description?: string;
  rpsLimit?: number | null;
  status?: AppCredentialStatus;
  expiresAt?: string | null;
  playbookIds?: string[];
}

export interface ListAppCredentialsQuery extends PageQuery {
  keyword?: string;
  status?: AppCredentialStatusFilter;
}

export interface AppCredentialLogItem {
  id: string;
  tenantId: string;
  credentialId: string | null;
  credentialName: string;
  method: string;
  path: string;
  playbookCode: string;
  statusCode: number;
  outcome: AppCredentialLogOutcome;
  errorCode: string;
  traceId: string;
  ip: string;
  durationMs: number;
  createdAt: string;
}

export interface ListAppCredentialLogsQuery extends PageQuery {
  credentialId?: string;
  outcome?: AppCredentialLogOutcome;
  playbookCode?: string;
  traceId?: string;
  from?: string;
  to?: string;
}

export interface PlaybookAppCredentialGrantItem {
  credentialId: string;
  credentialName: string;
  description: string;
  status: AppCredentialStatus;
  rpsLimit: number | null;
  expiresAt: string | null;
  grantedAt: string;
}

export interface ExternalInvokePlaybookRequest {
  input?: Record<string, unknown>;
  version?: number;
  timeoutMs?: number;
}

export interface ExternalInvokePlaybookResponse {
  invocationId: string;
  traceId: string;
  ok: boolean;
  output: Record<string, unknown> | null;
  durationMs: number;
  error?: {
    code: string;
    message: string;
  };
}
