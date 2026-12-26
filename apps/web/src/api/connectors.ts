import type {
  AgentBuildJobSummary,
  ConnectorDetail as ApiConnectorDetail,
  ConnectorGrantItem as ApiConnectorGrantItem,
  ConnectorItem as ApiConnectorItem,
  ConnectorVersionItem as ApiConnectorVersionItem,
  ConnectorSchemas,
  ConnectorStatus,
  ConnectorType,
  PaginatedResult,
  PlaybookIcon,
} from "@pc/shared";
import {
  encodeEmojiIcon,
  parseEmojiIcon,
} from "../components/PlaybookIconPicker.tsx";
import type {
  ConnectorParamDef,
  ConnectorParamType,
  HttpConnectorConfig,
} from "../utils/curl.ts";
import { apiRequest } from "./client.ts";

export type { ConnectorType };
export type GrantSubjectType = "user" | "role";
export type ConnectorOutputType = "json" | "text" | "binary";

export interface ConnectorOutputDef {
  type: ConnectorOutputType;
  description: string;
  schemaText: string;
  example: string;
}

export interface ConnectorDraft {
  config: HttpConnectorConfig;
  params: ConnectorParamDef[];
  output: ConnectorOutputDef;
}

export interface ConnectorVersionItem {
  id: string;
  version: number;
  isActive: boolean;
  config: HttpConnectorConfig;
  params: ConnectorParamDef[];
  output: ConnectorOutputDef;
  changelog: string;
  createdBy: string;
  createdAt: string;
}

export interface ConnectorGrantItem {
  subjectType: GrantSubjectType;
  subjectId: string;
  subjectLabel: string;
}

export interface ConnectorPlaybookRef {
  playbookId: string;
  playbookCode: string;
  playbookName: string;
  playbookVersion: string;
  connectorVersionId: string;
  connectorVersion: number;
  alias: string;
}

export interface ConnectorItem {
  id: string;
  code: string;
  name: string;
  iconUrl?: string | null;
  type: ConnectorType;
  status: ConnectorStatus;
  description: string;
  enabled: boolean;
  activeVersionId: string | null;
  activeVersion: number | null;
  hasUnpublishedChanges: boolean;
  refCount: number;
  grantCount: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  latestBuildJob?: AgentBuildJobSummary | null;
}

export interface ConnectorDetail extends ConnectorItem {
  draft: ConnectorDraft | null;
  versions: ConnectorVersionItem[];
  grants: ConnectorGrantItem[];
  references: ConnectorPlaybookRef[];
}

export interface ConnectorTestResult {
  ok: boolean;
  status?: number;
  durationMs: number;
  resolvedUrl?: string;
  originCheck: "passed" | "blocked";
  message?: string;
  body?: unknown;
}

export interface MockSubjectOption {
  id: string;
  code: string;
  label: string;
}

export const MOCK_ROLE_OPTIONS: MockSubjectOption[] = [
  { id: "r-dev", code: "developer", label: "研发角色" },
  { id: "r-ops", code: "ops", label: "运维角色" },
  { id: "r-analyst", code: "analyst", label: "分析角色" },
  { id: "r-qa", code: "qa_engineer", label: "测试角色" },
  { id: "r-finance", code: "finance_viewer", label: "财务只读" },
];

export const MOCK_USER_OPTIONS: MockSubjectOption[] = [
  { id: "u-zhang", code: "zhangsan", label: "张三" },
  { id: "u-li", code: "lisi", label: "李四" },
  { id: "u-wang", code: "wangwu", label: "王五" },
  { id: "u-zhao", code: "zhaoliu", label: "赵六" },
  { id: "u-chen", code: "chenqi", label: "陈七" },
  { id: "u-zhou", code: "zhouba", label: "周八" },
  { id: "u-wu", code: "wujiu", label: "吴九" },
];

const ALLOWED_PARAM_TYPES = new Set<ConnectorParamType>([
  "string",
  "number",
  "boolean",
  "object",
  "array",
]);

function iconToUrl(icon: PlaybookIcon | null): string | null {
  if (!icon) return null;
  if (icon.type === "emoji") {
    return encodeEmojiIcon(icon.value, icon.bg);
  }
  return icon.key;
}

function urlToIcon(iconUrl: string | null | undefined): PlaybookIcon | null {
  if (!iconUrl) return null;
  const parsed = parseEmojiIcon(iconUrl);
  if (parsed) {
    return { type: "emoji", value: parsed.emoji, bg: parsed.bg };
  }
  return { type: "image", key: iconUrl };
}

function toViewConfig(
  config: ApiConnectorDetail["versions"][number]["config"],
): HttpConnectorConfig {
  return {
    ...config,
    bodyType: config.bodyType === "form" ? "raw" : config.bodyType,
  };
}

function schemasToView(schemas: ConnectorSchemas): {
  params: ConnectorParamDef[];
  output: ConnectorOutputDef;
} {
  const inputObj = schemas.input as {
    properties?: Record<string, Record<string, unknown>>;
    required?: unknown[];
  };
  const requiredSet = new Set(
    Array.isArray(inputObj.required) ? inputObj.required.map(String) : [],
  );
  const params: ConnectorParamDef[] = Object.entries(
    inputObj.properties ?? {},
  ).map(([name, def]) => {
    const rawType = typeof def?.type === "string" ? def.type : "string";
    const type: ConnectorParamType = ALLOWED_PARAM_TYPES.has(
      rawType as ConnectorParamType,
    )
      ? (rawType as ConnectorParamType)
      : rawType === "integer"
        ? "number"
        : "string";
    return {
      name,
      type,
      required: requiredSet.has(name),
      defaultValue: def?.default !== undefined ? String(def.default) : "",
      description: typeof def?.description === "string" ? def.description : "",
    };
  });
  const output: ConnectorOutputDef = {
    type: schemas.output.type,
    description: "",
    schemaText: schemas.output.schema
      ? JSON.stringify(schemas.output.schema, null, 2)
      : '{\n  "type": "object",\n  "properties": {}\n}',
    example: schemas.output.example ?? "",
  };
  return { params, output };
}

function viewToSchemas(
  params: ConnectorParamDef[],
  output: ConnectorOutputDef,
): ConnectorSchemas {
  const properties: Record<string, Record<string, unknown>> = {};
  const required: string[] = [];
  for (const p of params) {
    if (!p.name) continue;
    const prop: Record<string, unknown> = { type: p.type || "string" };
    if (p.description) prop.description = p.description;
    if (p.defaultValue !== "") prop.default = p.defaultValue;
    properties[p.name] = prop;
    if (p.required) required.push(p.name);
  }
  const input: Record<string, unknown> = { type: "object", properties };
  if (required.length > 0) input.required = required;

  let parsedOutputSchema: Record<string, unknown> | undefined;
  if (output.type === "json" && output.schemaText.trim()) {
    try {
      const parsed: unknown = JSON.parse(output.schemaText);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        parsedOutputSchema = parsed as Record<string, unknown>;
      }
    } catch {
      parsedOutputSchema = { type: "object", properties: {} };
    }
  }

  return {
    input,
    output: {
      type: output.type,
      ...(output.type === "json" && parsedOutputSchema
        ? { schema: parsedOutputSchema }
        : {}),
      ...(output.type === "text" && output.example
        ? { example: output.example }
        : {}),
    },
  };
}

function toViewItem(raw: ApiConnectorItem): ConnectorItem {
  return {
    id: raw.id,
    code: raw.code,
    name: raw.name,
    iconUrl: iconToUrl(raw.icon),
    type: raw.type,
    status: raw.status,
    description: raw.description,
    enabled: raw.status === "enabled",
    activeVersionId: raw.activeVersionId,
    activeVersion: raw.activeVersion,
    hasUnpublishedChanges: raw.hasUnpublishedChanges,
    refCount: 0,
    grantCount: 0,
    createdBy: raw.createdBy,
    updatedBy: raw.updatedBy,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    latestBuildJob: raw.latestBuildJob ?? null,
  };
}

function toViewVersion(raw: ApiConnectorVersionItem): ConnectorVersionItem {
  const { params, output } = schemasToView(raw.schemas);
  return {
    id: raw.id,
    version: raw.version,
    isActive: raw.isActive,
    config: toViewConfig(raw.config),
    params,
    output,
    changelog: raw.changelog,
    createdBy: raw.createdBy,
    createdAt: raw.createdAt,
  };
}

function toViewGrant(raw: ApiConnectorGrantItem): ConnectorGrantItem {
  return {
    subjectType: raw.subjectType,
    subjectId: raw.subjectId,
    subjectLabel: raw.subjectLabel,
  };
}

function toViewDetail(raw: ApiConnectorDetail): ConnectorDetail {
  const draftView = raw.draft
    ? (() => {
        const { params, output } = schemasToView(raw.draft.schemas);
        return { config: toViewConfig(raw.draft.config), params, output };
      })()
    : null;
  return {
    ...toViewItem(raw),
    draft: draftView,
    versions: raw.versions.map(toViewVersion),
    grants: raw.grants.map(toViewGrant),
    references: [],
  };
}

export async function listMockConnectors(query: {
  keyword?: string;
  type?: ConnectorType;
  status?: "enabled" | "disabled" | "draft";
  usableOnly?: boolean;
  page: number;
  pageSize: number;
}): Promise<{ items: ConnectorItem[]; total: number }> {
  const params = new URLSearchParams();
  if (query.keyword?.trim()) params.set("keyword", query.keyword.trim());
  if (query.type) params.set("type", query.type);
  if (query.status) params.set("status", query.status);
  if (query.usableOnly) params.set("usableOnly", "true");
  params.set("page", String(query.page));
  params.set("pageSize", String(query.pageSize));
  const res = await apiRequest<PaginatedResult<ApiConnectorItem>>(
    `/api/connectors?${params.toString()}`,
  );
  return {
    items: res.items.map(toViewItem),
    total: res.total,
  };
}

export async function getMockConnector(id: string): Promise<ConnectorDetail> {
  const res = await apiRequest<ApiConnectorDetail>(
    `/api/connectors/${encodeURIComponent(id)}`,
  );
  return toViewDetail(res);
}

export async function createMockConnector(input: {
  code: string;
  name: string;
  type: ConnectorType;
  description?: string;
  iconUrl?: string | null;
}): Promise<ConnectorDetail> {
  const res = await apiRequest<ApiConnectorDetail>("/api/connectors", {
    method: "POST",
    body: JSON.stringify({
      code: input.code,
      name: input.name,
      type: input.type,
      description: input.description ?? "",
      icon: urlToIcon(input.iconUrl),
    }),
  });
  return toViewDetail(res);
}

export async function updateMockConnectorDraft(
  id: string,
  input: {
    name?: string;
    description?: string;
    iconUrl?: string | null;
    enabled?: boolean;
    draft?: ConnectorDraft | null;
  },
): Promise<ConnectorDetail> {
  const body: Record<string, unknown> = {};
  if (input.name !== undefined) body.name = input.name;
  if (input.description !== undefined) body.description = input.description;
  if (input.iconUrl !== undefined) body.icon = urlToIcon(input.iconUrl);
  if (input.enabled !== undefined) {
    body.status = (input.enabled ? "enabled" : "disabled") as ConnectorStatus;
  }
  if (input.draft !== undefined) {
    body.draft = input.draft
      ? {
          config: input.draft.config,
          schemas: viewToSchemas(input.draft.params, input.draft.output),
        }
      : null;
  }
  const res = await apiRequest<ApiConnectorDetail>(
    `/api/connectors/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(body),
    },
  );
  return toViewDetail(res);
}

export async function publishMockConnector(
  id: string,
  changelog: string,
): Promise<ConnectorDetail> {
  const res = await apiRequest<ApiConnectorDetail>(
    `/api/connectors/${encodeURIComponent(id)}/publish`,
    {
      method: "POST",
      body: JSON.stringify({ changelog }),
    },
  );
  return toViewDetail(res);
}

export async function updateMockConnectorGrants(
  id: string,
  grants: ConnectorGrantItem[],
): Promise<ConnectorDetail> {
  const current = await getMockConnector(id);
  const currentKeys = new Set(
    current.grants.map((g) => `${g.subjectType}:${g.subjectId}`),
  );
  const nextKeys = new Set(
    grants.map((g) => `${g.subjectType}:${g.subjectId}`),
  );

  for (const g of grants) {
    if (!currentKeys.has(`${g.subjectType}:${g.subjectId}`)) {
      await apiRequest(`/api/connectors/${encodeURIComponent(id)}/grants`, {
        method: "POST",
        body: JSON.stringify({
          subjectType: g.subjectType,
          subjectId: g.subjectId,
        }),
      });
    }
  }
  for (const g of current.grants) {
    if (!nextKeys.has(`${g.subjectType}:${g.subjectId}`)) {
      await apiRequest(
        `/api/connectors/${encodeURIComponent(id)}/grants/${encodeURIComponent(g.subjectType)}/${encodeURIComponent(g.subjectId)}`,
        { method: "DELETE" },
      );
    }
  }
  return getMockConnector(id);
}

export async function deleteMockConnector(id: string): Promise<void> {
  await apiRequest(`/api/connectors/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function testConnector(
  id: string,
  config: HttpConnectorConfig,
  values: Record<string, string>,
): Promise<ConnectorTestResult> {
  return apiRequest<ConnectorTestResult>(
    `/api/connectors/${encodeURIComponent(id)}/test`,
    {
      method: "POST",
      body: JSON.stringify({ config, params: values }),
    },
  );
}
