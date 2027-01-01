import type { PageQuery } from "./admin.js";
import type { ConnectorStatus, ConnectorType } from "./connector.js";
import type { ModelOptionGroup } from "./model.js";
import type { PermissionCode } from "./permissions.js";
import type {
  PlaybookExecutionDetail,
  PlaybookExecutionItem,
  PlaybookExecutionSource,
  PlaybookExecutionStatus,
  PlaybookInvocationAccepted,
} from "./playbook-execution.js";
import type {
  CreatePlaybookRequest,
  PlaybookDesign,
  PlaybookDevelop,
  PlaybookGateStage,
  PlaybookStagesMap,
  PlaybookStatus,
  PlaybookTest,
  PlaybookTestCase,
  PlaybookTestReport,
} from "./playbook.js";
import type { TenantRef } from "./tenant.js";

export const OAUTH_CLI_CLIENT_ID = "playcraft-cli";

export const OAUTH_ACCESS_TOKEN_PREFIX = "pc_oat_";
export const OAUTH_REFRESH_TOKEN_PREFIX = "pc_ort_";

export const OAUTH_DEFAULT_CLI_PERMISSIONS: readonly PermissionCode[] = [
  "playbook:read",
  "playbook:write",
  "playbook_execution:read",
  "connector:write",
] as const;

export const OAUTH_ALLOWED_PERMISSIONS: readonly PermissionCode[] = [
  "playbook:read",
  "playbook:write",
  "playbook_execution:read",
  "connector:write",
] as const;

export interface OAuthAuthorizeRequest {
  clientId: string;
  redirectUri: string;
  state?: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  tenantId: string;
  permissions: PermissionCode[];
  deviceLabel?: string;
}

export interface OAuthAuthorizeResponse {
  redirectUrl: string;
}

export interface OAuthTokenResponse {
  tokenType: "Bearer";
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshExpiresIn: number;
  permissions: PermissionCode[];
  tenant: TenantRef;
}

export interface OAuthTokenSessionItem {
  id: string;
  clientId: string;
  tenantId: string;
  tenantCode: string;
  tenantName: string;
  permissions: PermissionCode[];
  deviceLabel: string;
  lastUsedAt: string | null;
  accessExpiresAt: string;
  refreshExpiresAt: string;
  createdAt: string;
}

export type ExternalAuthType = "app_credential" | "oauth_user";

export interface ExternalWhoamiResponse {
  authType: ExternalAuthType;
  actor: string;
  tenant: TenantRef;
  permissions: PermissionCode[];
  credentialId?: string;
  credentialName?: string;
  userId?: string;
  username?: string;
}

export interface ExternalPlaybookSummary {
  id: string;
  code: string;
  name: string;
  description: string;
  activeVersion: number;
  activeVersionId: string;
  updatedAt: string;
}

export interface ExternalPlaybookDetail extends ExternalPlaybookSummary {
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
}

export interface ExternalSubmitExecutionRequest {
  input?: Record<string, unknown>;
  version?: number;
  timeoutMs?: number;
}

export type ExternalSubmitExecutionResponse = PlaybookInvocationAccepted;

export type ExternalExecutionItem = PlaybookExecutionItem;

export type ExternalExecutionDetail = PlaybookExecutionDetail;

export interface ListExternalExecutionsQuery extends PageQuery {
  playbookCode?: string;
  traceId?: string;
  status?: PlaybookExecutionStatus;
  source?: PlaybookExecutionSource;
  keyword?: string;
  from?: string;
  to?: string;
}

export interface ExternalPlaybookDraft {
  id: string;
  code: string;
  name: string;
  description: string;
  status: PlaybookStatus;
  activeVersion: number | null;
  hasDraft: boolean;
  requirements: string;
  design: PlaybookDesign;
  develop: PlaybookDevelop;
  test: PlaybookTest;
  stages: PlaybookStagesMap;
  updatedAt: string;
}

export type ExternalCreatePlaybookRequest = CreatePlaybookRequest;

export interface ExternalUpdatePlaybookDraftRequest {
  name?: string;
  description?: string;
  requirements?: string;
  design?: Partial<PlaybookDesign>;
  develop?: Partial<PlaybookDevelop>;
  testCases?: PlaybookTestCase[];
}

export interface ExternalConfirmPlaybookStageRequest {
  stage: Exclude<PlaybookGateStage, "test">;
}

export interface ExternalTestPlaybookRequest {
  code?: string;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  testCases?: PlaybookTestCase[];
}

export interface ExternalPublishPlaybookRequest {
  changelog?: string;
}

export type ExternalTestPlaybookResponse = PlaybookTestReport;

export interface ExternalConnectorSummary {
  id: string;
  code: string;
  name: string;
  description: string;
  type: ConnectorType;
  status: ConnectorStatus;
  activeVersion: number | null;
  updatedAt: string;
}

export interface ExternalCreateConnectorRequest {
  code: string;
  name: string;
  description?: string;
  type?: ConnectorType;
}

export interface ExternalModelOptionsResponse {
  groups: ModelOptionGroup[];
}
