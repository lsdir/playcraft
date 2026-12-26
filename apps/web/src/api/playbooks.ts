import type {
  AdmissionGateStep,
  AutopilotStageState,
  CreatePlaybookRequest,
  ListPlaybooksQuery,
  ModelRef,
  PaginatedResult,
  PlaybookAiMessageItem,
  PlaybookAiMessageMetadata,
  PlaybookAiScope,
  PlaybookAutopilotRequest,
  PlaybookAutopilotResult,
  PlaybookDetail,
  PlaybookExecutionResult,
  PlaybookItem,
  PlaybookReference,
  PlaybookStatus,
  PlaybookTestCase,
  PublishPlaybookRequest,
  StaticCheckIssue,
  StaticCheckResult,
  UpdatePlaybookDraftRequest,
} from "@pc/shared";
import { apiRequest } from "./client.ts";

export const SOP_TEMPLATE = `## 1. 目标
用一两句话说明这个 Playbook 要解决什么问题。

## 2. 输入说明
- fieldA（必填，string）：说明含义与格式
- fieldB（可选，number，默认 0）：说明含义

## 3. 处理步骤
### 3.1 入参校验与清洗
- 校验关键入参并规范化格式

### 3.2 核心逻辑计算
- 按业务规则执行计算、聚合或外部调用

### 3.3 结果组装
- 整理结构化输出并补充汇总字段

## 4. 边界与异常处理
- 输入列表为空时返回空汇总而非报错
- 金额计算统一保留两位小数

## 5. 输出预期
- total（number）：汇总结果
- items（array）：明细列表
`;

export const DEFAULT_TEMPLATE_CODE = `export interface Input {
  // Generated from SOP
}

export interface Output {
  // Generated from SOP
}

export async function execute(
  input: Input,
  ctx: PlaybookContext,
): Promise<Output> {
  ctx.log("info", "Playbook invoked", { input });
  return {};
}
`;

const TENANT_DEFAULT_MODELS_KEY = "pc:tenant:default-models";

export interface TenantDefaultModels {
  generateModel: ModelRef | null;
  executeModel: ModelRef | null;
}

export function loadTenantDefaultModels(): TenantDefaultModels {
  try {
    const raw = window.localStorage.getItem(TENANT_DEFAULT_MODELS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<TenantDefaultModels>;
      return {
        generateModel: parsed.generateModel ?? null,
        executeModel: parsed.executeModel ?? null,
      };
    }
  } catch {
    // Ignore storage errors
  }
  return { generateModel: null, executeModel: null };
}

export function saveTenantDefaultModels(next: TenantDefaultModels): void {
  try {
    window.localStorage.setItem(
      TENANT_DEFAULT_MODELS_KEY,
      JSON.stringify(next),
    );
  } catch {
    // Ignore storage errors
  }
}

function lastAiModelKey(tenantCode?: string): string {
  return `pc:playbook:last-ai-model:${tenantCode?.trim() || "default"}`;
}

export function loadLastUsedAiModel(tenantCode?: string): ModelRef | undefined {
  try {
    const raw = window.localStorage.getItem(lastAiModelKey(tenantCode));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<ModelRef>;
    if (parsed.providerId && parsed.modelId) {
      return { providerId: parsed.providerId, modelId: parsed.modelId };
    }
  } catch {
    // Ignore storage errors
  }
  return undefined;
}

export function saveLastUsedAiModel(
  tenantCode: string | undefined,
  model: ModelRef | undefined,
): void {
  try {
    const key = lastAiModelKey(tenantCode);
    if (model?.providerId && model?.modelId) {
      window.localStorage.setItem(key, JSON.stringify(model));
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}

function lastExecuteModelKey(tenantCode?: string): string {
  return `pc:playbook:last-execute-model:${tenantCode?.trim() || "default"}`;
}

export function loadLastUsedExecuteModel(
  tenantCode?: string,
): ModelRef | undefined {
  try {
    const raw = window.localStorage.getItem(lastExecuteModelKey(tenantCode));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<ModelRef>;
    if (parsed.providerId && parsed.modelId) {
      return { providerId: parsed.providerId, modelId: parsed.modelId };
    }
  } catch {
    // Ignore storage errors
  }
  return undefined;
}

export function saveLastUsedExecuteModel(
  tenantCode: string | undefined,
  model: ModelRef | undefined,
): void {
  try {
    const key = lastExecuteModelKey(tenantCode);
    if (model?.providerId && model?.modelId) {
      window.localStorage.setItem(key, JSON.stringify(model));
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}

export async function fetchPlaybooks(
  query: ListPlaybooksQuery,
): Promise<PaginatedResult<PlaybookItem>> {
  const params = new URLSearchParams();
  if (query.keyword?.trim()) params.set("keyword", query.keyword.trim());
  if (query.status) params.set("status", query.status);
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const qs = params.toString();
  return apiRequest<PaginatedResult<PlaybookItem>>(
    qs ? `/api/playbooks?${qs}` : "/api/playbooks",
  );
}

export async function fetchPlaybookDetail(id: string): Promise<PlaybookDetail> {
  return apiRequest<PlaybookDetail>(`/api/playbooks/${encodeURIComponent(id)}`);
}

export async function createPlaybook(
  payload: CreatePlaybookRequest,
): Promise<PlaybookDetail> {
  return apiRequest<PlaybookDetail>("/api/playbooks", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updatePlaybookDraft(
  id: string,
  payload: UpdatePlaybookDraftRequest,
): Promise<PlaybookDetail> {
  return apiRequest<PlaybookDetail>(
    `/api/playbooks/${encodeURIComponent(id)}/draft`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

export async function publishPlaybook(
  id: string,
  payload: PublishPlaybookRequest,
): Promise<PlaybookDetail> {
  return apiRequest<PlaybookDetail>(
    `/api/playbooks/${encodeURIComponent(id)}/publish`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export async function rollbackPlaybookVersion(
  id: string,
  versionId: string,
): Promise<PlaybookDetail> {
  return apiRequest<PlaybookDetail>(
    `/api/playbooks/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}/rollback`,
    {
      method: "POST",
    },
  );
}

export async function restoreVersionToDraft(
  id: string,
  versionId: string,
): Promise<PlaybookDetail> {
  return apiRequest<PlaybookDetail>(
    `/api/playbooks/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}/restore`,
    {
      method: "POST",
    },
  );
}

export async function togglePlaybookStatus(
  id: string,
  status: Extract<PlaybookStatus, "published" | "disabled">,
): Promise<PlaybookDetail> {
  return apiRequest<PlaybookDetail>(
    `/api/playbooks/${encodeURIComponent(id)}/status`,
    {
      method: "POST",
      body: JSON.stringify({ status }),
    },
  );
}

export async function deletePlaybook(
  id: string,
  reason?: string,
): Promise<void> {
  await apiRequest<void>(`/api/playbooks/${encodeURIComponent(id)}`, {
    method: "DELETE",
    body: JSON.stringify({ reason: reason?.trim() ?? "" }),
  });
}

export async function checkPlaybookDraftRemote(
  id: string,
  payload: {
    sourceCode?: string;
    inputSchema?: Record<string, unknown>;
    outputSchema?: Record<string, unknown>;
    testCases?: PlaybookTestCase[];
  },
): Promise<StaticCheckResult> {
  return apiRequest<StaticCheckResult>(
    `/api/playbooks/${encodeURIComponent(id)}/check`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export async function draftSopWithAiRemote(
  id: string,
  intent: string,
  model?: ModelRef | null,
): Promise<{ content: string; model: ModelRef }> {
  return apiRequest<{ content: string; model: ModelRef }>(
    `/api/playbooks/${encodeURIComponent(id)}/ai/sop`,
    {
      method: "POST",
      body: JSON.stringify({ mode: "draft", instruction: intent, model }),
    },
  );
}

export async function refineSopWithAiRemote(
  id: string,
  req: RefineSopRequest & { model?: ModelRef | null },
): Promise<{ content: string; model: ModelRef }> {
  return apiRequest<{ content: string; model: ModelRef }>(
    `/api/playbooks/${encodeURIComponent(id)}/ai/sop`,
    {
      method: "POST",
      body: JSON.stringify({
        mode: "refine",
        sop: req.sop,
        instruction: req.instruction,
        selectedText: req.selectedText,
        startLine: req.startLine,
        endLine: req.endLine,
        model: req.model,
      }),
    },
  );
}

export async function extractSchemasFromSopWithAiRemote(
  id: string,
  sop: string,
  model?: ModelRef | null,
): Promise<{
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  model: ModelRef;
}> {
  return apiRequest(`/api/playbooks/${encodeURIComponent(id)}/ai/schema`, {
    method: "POST",
    body: JSON.stringify({ sop, model }),
  });
}

export async function generateTestCasesWithAiRemote(
  id: string,
  payload: {
    sop: string;
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
    model?: ModelRef | null;
  },
): Promise<{ testCases: PlaybookTestCase[]; model: ModelRef }> {
  return apiRequest(`/api/playbooks/${encodeURIComponent(id)}/ai/tests`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function refineCodeWithAiRemote(
  id: string,
  payload: RefineCodeRequest & {
    sop?: string;
    inputSchema?: Record<string, unknown>;
    outputSchema?: Record<string, unknown>;
    model?: ModelRef | null;
  },
): Promise<{ sourceCode: string; model: ModelRef }> {
  return apiRequest(`/api/playbooks/${encodeURIComponent(id)}/ai/code`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchPlaybookAiMessages(
  id: string,
  scope: PlaybookAiScope,
): Promise<PlaybookAiMessageItem[]> {
  const res = await apiRequest<{ items: PlaybookAiMessageItem[] }>(
    `/api/playbooks/${encodeURIComponent(id)}/ai/messages?scope=${encodeURIComponent(scope)}`,
  );
  return res.items;
}

export async function clearPlaybookAiMessages(
  id: string,
  scope: PlaybookAiScope,
): Promise<void> {
  await apiRequest<void>(
    `/api/playbooks/${encodeURIComponent(id)}/ai/messages?scope=${encodeURIComponent(scope)}`,
    { method: "DELETE" },
  );
}

interface RemoteVerifyCaseResult {
  id: string;
  name: string;
  passed: boolean;
  durationMs: number;
  actualOutput?: Record<string, unknown> | null;
  expectedOutput?: Record<string, unknown>;
  errorMessage?: string;
}

interface RemoteVerifyResult {
  ok: boolean;
  staticCheck: StaticCheckResult;
  testResults: RemoteVerifyCaseResult[];
  logs: Array<{
    timestamp: string;
    level: "info" | "warn" | "error";
    message: string;
  }>;
}

export async function verifyPlaybookDraftRemote(
  id: string,
  payload: {
    sourceCode: string;
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
    testCases: PlaybookTestCase[];
  },
): Promise<CodeVerificationResult> {
  const started = Date.now();
  const res = await apiRequest<RemoteVerifyResult>(
    `/api/playbooks/${encodeURIComponent(id)}/verify`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  return {
    ok: res.ok,
    staticCheck: res.staticCheck,
    testResults: res.testResults.map((tc) => ({
      id: tc.id,
      name: tc.name,
      passed: tc.passed,
      durationMs: tc.durationMs,
      input:
        payload.testCases.find((item) => item.id === tc.id)?.input ??
        ({} as Record<string, unknown>),
      actualOutput: tc.actualOutput ?? undefined,
      expectedOutput: tc.expectedOutput ?? {},
      error: tc.errorMessage,
    })),
    totalDurationMs: Math.max(1, Date.now() - started),
    logs: res.logs.map((entry) => ({
      timestamp: entry.timestamp.includes("T")
        ? entry.timestamp.slice(11, 19)
        : entry.timestamp,
      level: entry.level === "warn" ? "info" : entry.level,
      message: entry.message,
    })),
  };
}

export async function invokePlaybookRemote(
  id: string,
  input: Record<string, unknown>,
  options?: { versionId?: string; useDraft?: boolean; timeoutMs?: number },
): Promise<PlaybookInvokePreviewResult> {
  const res = await apiRequest<PlaybookExecutionResult>(
    `/api/playbooks/${encodeURIComponent(id)}/invoke`,
    {
      method: "POST",
      body: JSON.stringify({ input, ...options }),
    },
  );
  return {
    ok: res.ok,
    durationMs: res.durationMs,
    traceId: res.invocationId,
    output: res.output ?? undefined,
    error: res.error?.message,
    logs: [
      ...res.logs.map((entry) => ({
        timestamp: entry.timestamp.includes("T")
          ? entry.timestamp.slice(11, 19)
          : entry.timestamp,
        level: (entry.level === "warn" ? "info" : entry.level) as
          | "info"
          | "error"
          | "success",
        message: entry.message,
      })),
      {
        timestamp: formatLogTime(new Date()),
        level: res.ok ? ("success" as const) : ("error" as const),
        message: res.ok
          ? `执行成功（${res.durationMs}ms）`
          : `执行失败：${res.error?.message ?? "未知错误"}`,
      },
    ],
  };
}

export type PlaybookAiStreamStatus =
  | "compacting"
  | "thinking"
  | "replying"
  | "updating_doc";

export interface StreamAiChatCallbacks {
  onStatus?: (status: PlaybookAiStreamStatus) => void;
  onDelta?: (delta: string) => void;
  onDocument?: (doc: { content: string; summary: string }) => void;
  onCompacted?: () => void;
}

export interface StreamAiChatDone {
  replyText: string;
  hasDocumentUpdate: boolean;
  model: ModelRef;
  metadata?: PlaybookAiMessageMetadata;
}

async function consumeAiChatSse(
  url: string,
  body: Record<string, unknown>,
  callbacks: StreamAiChatCallbacks,
  signal?: AbortSignal,
): Promise<StreamAiChatDone> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok || !response.body) {
    throw new Error(`AI 请求失败（HTTP ${response.status}）`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let doneResult: StreamAiChatDone | null = null;

  const processBuffer = () => {
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";

    for (const chunk of chunks) {
      let eventName = "message";
      let dataLine = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) {
          eventName = line.slice("event:".length).trim();
        } else if (line.startsWith("data:")) {
          dataLine += line.slice("data:".length).trim();
        }
      }
      if (!dataLine) continue;
      const parsed = JSON.parse(dataLine) as Record<string, unknown>;
      if (eventName === "status" && typeof parsed.status === "string") {
        callbacks.onStatus?.(parsed.status as PlaybookAiStreamStatus);
      } else if (eventName === "compacted") {
        callbacks.onCompacted?.();
      } else if (eventName === "delta" && typeof parsed.delta === "string") {
        callbacks.onDelta?.(parsed.delta);
      } else if (
        eventName === "document" &&
        typeof parsed.content === "string"
      ) {
        callbacks.onDocument?.({
          content: parsed.content,
          summary: typeof parsed.summary === "string" ? parsed.summary : "",
        });
      } else if (eventName === "error") {
        throw new Error(
          typeof parsed.message === "string" ? parsed.message : "AI 回复失败",
        );
      } else if (eventName === "done") {
        doneResult = {
          replyText:
            typeof parsed.replyText === "string" ? parsed.replyText : "",
          hasDocumentUpdate: Boolean(parsed.hasDocumentUpdate),
          model: parsed.model as ModelRef,
          ...(parsed.metadata && typeof parsed.metadata === "object"
            ? { metadata: parsed.metadata as PlaybookAiMessageMetadata }
            : {}),
        };
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      if (buffer.trim()) {
        buffer += "\n\n";
      }
      processBuffer();
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    processBuffer();
  }

  if (!doneResult) {
    throw new Error("AI 回复流意外中断");
  }
  return doneResult;
}

export async function streamSopWithAiRemote(
  id: string,
  payload: {
    sop: string;
    instruction: string;
    selectedText?: string;
    startLine?: number;
    endLine?: number;
    model?: ModelRef | null;
  },
  callbacks: StreamAiChatCallbacks,
  signal?: AbortSignal,
): Promise<StreamAiChatDone> {
  return consumeAiChatSse(
    `/api/playbooks/${encodeURIComponent(id)}/ai/sop/stream`,
    payload,
    callbacks,
    signal,
  );
}

export async function streamCodeWithAiRemote(
  id: string,
  payload: {
    code: string;
    sop: string;
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
    instruction: string;
    selectedText?: string;
    startLine?: number;
    endLine?: number;
    model?: ModelRef | null;
  },
  callbacks: StreamAiChatCallbacks,
  signal?: AbortSignal,
): Promise<StreamAiChatDone> {
  return consumeAiChatSse(
    `/api/playbooks/${encodeURIComponent(id)}/ai/code/stream`,
    payload,
    callbacks,
    signal,
  );
}

export async function streamSchemaWithAiRemote(
  id: string,
  payload: {
    sop: string;
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
    instruction: string;
    model?: ModelRef | null;
  },
  callbacks: StreamAiChatCallbacks,
  signal?: AbortSignal,
): Promise<StreamAiChatDone> {
  return consumeAiChatSse(
    `/api/playbooks/${encodeURIComponent(id)}/ai/schema/stream`,
    payload,
    callbacks,
    signal,
  );
}

export async function streamTestsWithAiRemote(
  id: string,
  payload: {
    sop: string;
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
    testCases: PlaybookTestCase[];
    instruction: string;
    model?: ModelRef | null;
  },
  callbacks: StreamAiChatCallbacks,
  signal?: AbortSignal,
): Promise<StreamAiChatDone> {
  return consumeAiChatSse(
    `/api/playbooks/${encodeURIComponent(id)}/ai/tests/stream`,
    payload,
    callbacks,
    signal,
  );
}

export async function runAdmissionGenerationRemote(
  id: string,
  payload: {
    sop: string;
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
    testCases: PlaybookTestCase[];
    model?: ModelRef | null;
  },
  onProgress: (steps: AdmissionGateStep[]) => void,
  onAssistantDelta?: (delta: string) => void,
): Promise<PlaybookDetail> {
  const response = await fetch(
    `/api/playbooks/${encodeURIComponent(id)}/generate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(payload),
    },
  );
  if (!response.ok || !response.body) {
    throw new Error(`代码生成请求失败（HTTP ${response.status}）`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let donePlaybook: PlaybookDetail | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";

    for (const chunk of chunks) {
      let eventName = "message";
      let dataLine = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) {
          eventName = line.slice("event:".length).trim();
        } else if (line.startsWith("data:")) {
          dataLine += line.slice("data:".length).trim();
        }
      }
      if (!dataLine) continue;
      const parsed = JSON.parse(dataLine) as Record<string, unknown>;
      if (eventName === "progress" && Array.isArray(parsed.steps)) {
        onProgress(parsed.steps as AdmissionGateStep[]);
      } else if (
        eventName === "assistant_delta" &&
        typeof parsed.delta === "string"
      ) {
        onAssistantDelta?.(parsed.delta);
      } else if (eventName === "error") {
        throw new Error(
          typeof parsed.message === "string" ? parsed.message : "代码生成失败",
        );
      } else if (eventName === "done" && parsed.playbook) {
        donePlaybook = parsed.playbook as PlaybookDetail;
      }
    }
  }

  if (!donePlaybook) {
    throw new Error("代码生成流意外中断");
  }
  return donePlaybook;
}

export async function runPlaybookAutopilotRemote(
  id: string,
  payload: PlaybookAutopilotRequest,
  callbacks: {
    onProgress: (stages: AutopilotStageState[]) => void;
    onLog?: (line: string) => void;
    signal?: AbortSignal;
  },
): Promise<PlaybookAutopilotResult> {
  const response = await fetch(
    `/api/playbooks/${encodeURIComponent(id)}/autopilot`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(payload),
      signal: callbacks.signal,
    },
  );
  if (!response.ok || !response.body) {
    throw new Error(`全流程自动构建请求失败（HTTP ${response.status}）`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let doneResult: PlaybookAutopilotResult | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";

    for (const chunk of chunks) {
      let eventName = "message";
      let dataLine = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) {
          eventName = line.slice("event:".length).trim();
        } else if (line.startsWith("data:")) {
          dataLine += line.slice("data:".length).trim();
        }
      }
      if (!dataLine) continue;
      const parsed = JSON.parse(dataLine) as Record<string, unknown>;
      if (eventName === "progress" && Array.isArray(parsed.stages)) {
        callbacks.onProgress(parsed.stages as AutopilotStageState[]);
      } else if (eventName === "log" && typeof parsed.line === "string") {
        callbacks.onLog?.(parsed.line);
      } else if (eventName === "error") {
        throw new Error(
          typeof parsed.message === "string"
            ? parsed.message
            : "全流程自动构建失败",
        );
      } else if (eventName === "done" && parsed.playbook) {
        doneResult = parsed as unknown as PlaybookAutopilotResult;
      }
    }
  }

  if (!doneResult) {
    throw new Error("全流程自动构建流意外中断");
  }
  return doneResult;
}

function formatLogTime(date: Date): string {
  return date.toTimeString().slice(0, 8);
}

export interface RefineSopRequest {
  sop: string;
  instruction: string;
  selectedText?: string;
  startLine?: number;
  endLine?: number;
}

export interface CodeTestCaseRunResult {
  id: string;
  name: string;
  passed: boolean;
  durationMs: number;
  expectedOutput: Record<string, unknown>;
  actualOutput?: Record<string, unknown>;
  error?: string;
}

export interface CodeVerificationLogEntry {
  timestamp: string;
  level: "info" | "success" | "error";
  message: string;
}

export interface CodeVerificationResult {
  ok: boolean;
  staticCheck: StaticCheckResult;
  testResults: CodeTestCaseRunResult[];
  totalDurationMs: number;
  logs: CodeVerificationLogEntry[];
}

export interface RefineCodeRequest {
  code: string;
  instruction: string;
  selectedText?: string;
  startLine?: number;
  endLine?: number;
}

export interface PlaybookInvokePreviewResult {
  ok: boolean;
  durationMs: number;
  traceId: string;
  output?: Record<string, unknown>;
  error?: string;
  logs: CodeVerificationLogEntry[];
}
