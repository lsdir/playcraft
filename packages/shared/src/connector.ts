import type { AgentBuildJobSummary } from "./agent-build.js";
import type { PlaybookIcon } from "./playbook.js";

export const CONNECTOR_TYPES = ["http"] as const;
export type ConnectorType = (typeof CONNECTOR_TYPES)[number];

export const CONNECTOR_STATUSES = ["draft", "enabled", "disabled"] as const;
export type ConnectorStatus = (typeof CONNECTOR_STATUSES)[number];

export const CONNECTOR_OUTPUT_TYPES = ["json", "text", "binary"] as const;
export type ConnectorOutputType = (typeof CONNECTOR_OUTPUT_TYPES)[number];

export const CONNECTOR_GRANT_SUBJECT_TYPES = ["user", "role"] as const;
export type ConnectorGrantSubjectType =
  (typeof CONNECTOR_GRANT_SUBJECT_TYPES)[number];

export const HTTP_CONNECTOR_METHODS = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
] as const;
export type HttpConnectorMethod = (typeof HTTP_CONNECTOR_METHODS)[number];

export const HTTP_CONNECTOR_BODY_TYPES = [
  "none",
  "json",
  "form",
  "raw",
] as const;
export type HttpConnectorBodyType = (typeof HTTP_CONNECTOR_BODY_TYPES)[number];

export interface HttpKeyValue {
  key: string;
  value: string;
  enabled: boolean;
}

export interface HttpConnectorConfig {
  method: HttpConnectorMethod;
  url: string;
  headers: HttpKeyValue[];
  query: HttpKeyValue[];
  bodyType: HttpConnectorBodyType;
  body: string;
  timeoutMs: number;
}

export type ConnectorConfig = HttpConnectorConfig;

export interface ConnectorOutputSchema {
  type: ConnectorOutputType;
  schema?: Record<string, unknown>;
  example?: string;
}

export interface ConnectorSchemas {
  input: Record<string, unknown>;
  output: ConnectorOutputSchema;
}

export interface ConnectorDraft {
  config: ConnectorConfig;
  schemas: ConnectorSchemas;
}

export interface ConnectorItem {
  id: string;
  code: string;
  name: string;
  description: string;
  icon: PlaybookIcon | null;
  type: ConnectorType;
  status: ConnectorStatus;
  activeVersionId: string | null;
  activeVersion: number | null;
  hasUnpublishedChanges: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  latestBuildJob?: AgentBuildJobSummary | null;
}

export interface ConnectorVersionItem {
  id: string;
  version: number;
  isActive: boolean;
  config: ConnectorConfig;
  schemas: ConnectorSchemas;
  changelog: string;
  createdBy: string;
  createdAt: string;
}

export interface ConnectorGrantItem {
  subjectType: ConnectorGrantSubjectType;
  subjectId: string;
  subjectLabel: string;
  createdBy: string;
  createdAt: string;
}

export interface ConnectorDetail extends ConnectorItem {
  draft: ConnectorDraft | null;
  versions: ConnectorVersionItem[];
  grants: ConnectorGrantItem[];
}

export const CONNECTOR_CODE_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;
