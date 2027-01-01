import type {
  AdmissionGateStep,
  AgentMessageItem,
  AgentMessageMetadata,
  ConfirmPlaybookStageRequest,
  CreatePlaybookRequest,
  ListPlaybooksQuery,
  ModelRef,
  PaginatedResult,
  PlaybookAiMention,
  PlaybookAiScope,
  PlaybookDetail,
  PlaybookDiagram,
  PlaybookExecutionDetail,
  PlaybookGateStage,
  PlaybookInvocationAccepted,
  PlaybookItem,
  PlaybookStatus,
  PlaybookTestCase,
  PlaybookTestReport,
  PublishPlaybookRequest,
  RunPlaybookTestRequest,
  StaticCheckResult,
  UpdatePlaybookDraftRequest,
} from "@pc/shared";
import { apiRequest, apiSseRequest } from "./client.ts";

export const REQUIREMENTS_TEMPLATE = `## 1. 目标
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

export async function deletePlaybook(id: string): Promise<void> {
  await apiRequest<void>(`/api/playbooks/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function confirmPlaybookStage(
  id: string,
  stage: Exclude<PlaybookGateStage, "test">,
  payload?: ConfirmPlaybookStageRequest,
): Promise<PlaybookDetail> {
  return apiRequest<PlaybookDetail>(
    `/api/playbooks/${encodeURIComponent(id)}/stages/${encodeURIComponent(stage)}/confirm`,
    {
      method: "POST",
      body: JSON.stringify(payload ?? {}),
    },
  );
}

export async function generateDiagramWithAiRemote(
  id: string,
  requirements: string,
  model?: ModelRef | null,
): Promise<{
  diagram: PlaybookDiagram;
  model: ModelRef;
}> {
  return apiRequest(
    `/api/playbooks/${encodeURIComponent(id)}/ai/diagram/generate`,
    {
      method: "POST",
      body: JSON.stringify({
        requirements,
        ...(model ? { model } : {}),
      }),
    },
  );
}

export async function generateDesignWithAiRemote(
  id: string,
  requirements: string,
  model?: ModelRef | null,
): Promise<{
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  testCases: PlaybookTestCase[];
  diagram: PlaybookDiagram | null;
  model: ModelRef;
}> {
  return apiRequest(
    `/api/playbooks/${encodeURIComponent(id)}/ai/design/generate`,
    {
      method: "POST",
      body: JSON.stringify({ requirements, model }),
    },
  );
}

export async function extractSchemasFromRequirementsWithAiRemote(
  id: string,
  requirements: string,
  model?: ModelRef | null,
): Promise<{
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  model: ModelRef;
}> {
  return apiRequest(`/api/playbooks/${encodeURIComponent(id)}/ai/design`, {
    method: "POST",
    body: JSON.stringify({ requirements, model }),
  });
}

export async function generateTestCasesWithAiRemote(
  id: string,
  payload: {
    requirements: string;
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
    model?: ModelRef | null;
  },
): Promise<{ testCases: PlaybookTestCase[]; model: ModelRef }> {
  return apiRequest(`/api/playbooks/${encodeURIComponent(id)}/ai/test`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchPlaybookAiMessages(
  id: string,
  scope: PlaybookAiScope,
): Promise<AgentMessageItem[]> {
  const res = await apiRequest<{ items: AgentMessageItem[] }>(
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

export function testReportToCodeVerificationResult(
  report: PlaybookTestReport,
  testCases: PlaybookTestCase[],
  elapsedMs?: number,
): CodeVerificationResult {
  const formatEntry = (
    entry: PlaybookTestReport["logs"][number],
  ): CodeVerificationLogEntry => ({
    timestamp: entry.timestamp.includes("T")
      ? entry.timestamp.slice(11, 19)
      : entry.timestamp,
    level: entry.level === "warn" ? "info" : entry.level,
    message: entry.message,
  });

  const sumDurationMs = report.testResults.reduce(
    (sum, tc) => sum + (tc.durationMs ?? 0),
    0,
  );

  return {
    ok: report.ok,
    staticCheck: report.staticCheck,
    testResults: report.testResults.map((tc) => ({
      id: tc.id,
      name: tc.name,
      passed: tc.passed,
      durationMs: tc.durationMs,
      input:
        testCases.find((item) => item.id === tc.id)?.input ??
        ({} as Record<string, unknown>),
      actualOutput: tc.actualOutput ?? undefined,
      expectedOutput: tc.expectedOutput ?? {},
      error: tc.errorMessage,
      runtimeError: tc.runtimeError,
      logs: tc.logs?.map(formatEntry),
    })),
    totalDurationMs:
      sumDurationMs > 0
        ? sumDurationMs
        : elapsedMs !== undefined
          ? Math.max(1, elapsedMs)
          : 0,
    logs: report.logs.map(formatEntry),
  };
}

export async function testPlaybookDraftRemote(
  id: string,
  payload: RunPlaybookTestRequest,
): Promise<{ result: CodeVerificationResult; report: PlaybookTestReport }> {
  const started = Date.now();
  const report = await apiRequest<PlaybookTestReport>(
    `/api/playbooks/${encodeURIComponent(id)}/test`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  return {
    report,
    result: testReportToCodeVerificationResult(
      report,
      payload.testCases ?? [],
      Date.now() - started,
    ),
  };
}

export async function submitPlaybookInvocationRemote(
  id: string,
  input: Record<string, unknown>,
  options?: { versionId?: string; useDraft?: boolean; timeoutMs?: number },
): Promise<PlaybookInvocationAccepted> {
  return apiRequest<PlaybookInvocationAccepted>(
    `/api/playbooks/${encodeURIComponent(id)}/invoke`,
    {
      method: "POST",
      body: JSON.stringify({ input, ...options }),
    },
  );
}

export async function fetchPlaybookExecutionByPlaybook(
  playbookId: string,
  executionId: string,
): Promise<PlaybookExecutionDetail> {
  return apiRequest<PlaybookExecutionDetail>(
    `/api/playbooks/${encodeURIComponent(playbookId)}/executions/${encodeURIComponent(executionId)}`,
  );
}

export async function cancelPlaybookExecutionByPlaybook(
  playbookId: string,
  executionId: string,
): Promise<PlaybookExecutionDetail> {
  return apiRequest<PlaybookExecutionDetail>(
    `/api/playbooks/${encodeURIComponent(playbookId)}/executions/${encodeURIComponent(executionId)}/cancel`,
    { method: "POST" },
  );
}

function formatTerminalSummary(
  detail: PlaybookExecutionDetail,
  durationMs: number,
): string {
  if (detail.status === "succeeded") {
    return `执行成功（${durationMs}ms）`;
  }
  if (detail.status === "cancelled") {
    return `执行已取消${detail.errorMessage ? `：${detail.errorMessage}` : ""}`;
  }
  return `执行失败：${detail.errorMessage || detail.errorCode || "未知错误"}`;
}

export function executionDetailToPreviewResult(
  detail: PlaybookExecutionDetail,
): PlaybookInvokePreviewResult {
  const ok = detail.status === "succeeded";
  const durationMs = detail.durationMs ?? 0;
  const terminalSummary = formatTerminalSummary(detail, durationMs);
  return {
    ok,
    durationMs,
    traceId: detail.traceId || detail.id,
    output: detail.output ?? undefined,
    error: ok
      ? undefined
      : detail.errorMessage || detail.errorCode || "执行未成功",
    logs: [
      ...detail.logs.map((entry) => ({
        timestamp: entry.timestamp.includes("T")
          ? entry.timestamp.slice(11, 19)
          : entry.timestamp,
        level: entry.level,
        message: entry.message,
        ...(entry.data !== undefined ? { data: entry.data } : {}),
      })),
      {
        timestamp: formatLogTime(
          detail.finishedAt ? new Date(detail.finishedAt) : new Date(),
        ),
        level: ok ? ("success" as const) : ("error" as const),
        message: terminalSummary,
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
  metadata?: AgentMessageMetadata;
}

async function consumeAiChatSse(
  url: string,
  body: Record<string, unknown>,
  callbacks: StreamAiChatCallbacks,
  signal?: AbortSignal,
): Promise<StreamAiChatDone> {
  let doneResult: StreamAiChatDone | null = null;
  await apiSseRequest(
    url,
    body,
    (eventName, parsed) => {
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
            ? { metadata: parsed.metadata as AgentMessageMetadata }
            : {}),
        };
      }
    },
    signal,
  );
  if (!doneResult) {
    throw new Error("AI 回复流意外中断");
  }
  return doneResult;
}

export async function streamRequirementsWithAiRemote(
  id: string,
  payload: {
    requirements: string;
    instruction: string;
    mentions?: PlaybookAiMention[];
    selectedText?: string;
    startLine?: number;
    endLine?: number;
    model?: ModelRef | null;
  },
  callbacks: StreamAiChatCallbacks,
  signal?: AbortSignal,
): Promise<StreamAiChatDone> {
  return consumeAiChatSse(
    `/api/playbooks/${encodeURIComponent(id)}/ai/requirements/stream`,
    payload,
    callbacks,
    signal,
  );
}

export async function streamDevelopWithAiRemote(
  id: string,
  payload: {
    code: string;
    requirements: string;
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
    instruction: string;
    mentions?: PlaybookAiMention[];
    selectedText?: string;
    startLine?: number;
    endLine?: number;
    model?: ModelRef | null;
  },
  callbacks: StreamAiChatCallbacks,
  signal?: AbortSignal,
): Promise<StreamAiChatDone> {
  return consumeAiChatSse(
    `/api/playbooks/${encodeURIComponent(id)}/ai/develop/stream`,
    payload,
    callbacks,
    signal,
  );
}

export async function streamDesignWithAiRemote(
  id: string,
  payload: {
    requirements: string;
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
    instruction: string;
    mentions?: PlaybookAiMention[];
    model?: ModelRef | null;
  },
  callbacks: StreamAiChatCallbacks,
  signal?: AbortSignal,
): Promise<StreamAiChatDone> {
  return consumeAiChatSse(
    `/api/playbooks/${encodeURIComponent(id)}/ai/design/stream`,
    payload,
    callbacks,
    signal,
  );
}

export async function streamTestWithAiRemote(
  id: string,
  payload: {
    requirements: string;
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
    `/api/playbooks/${encodeURIComponent(id)}/ai/test/stream`,
    payload,
    callbacks,
    signal,
  );
}

export async function runAdmissionGenerationRemote(
  id: string,
  payload: {
    requirements: string;
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
    testCases: PlaybookTestCase[];
    model?: ModelRef | null;
  },
  onProgress: (steps: AdmissionGateStep[]) => void,
  onAssistantDelta?: (delta: string) => void,
  signal?: AbortSignal,
): Promise<PlaybookDetail> {
  let donePlaybook: PlaybookDetail | null = null;
  await apiSseRequest(
    `/api/playbooks/${encodeURIComponent(id)}/generate`,
    payload,
    (eventName, parsed) => {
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
    },
    signal,
  );
  if (!donePlaybook) {
    throw new Error("代码生成流意外中断");
  }
  return donePlaybook;
}

function formatLogTime(date: Date): string {
  return date.toTimeString().slice(0, 8);
}

export interface CodeTestCaseRunResult {
  id: string;
  name: string;
  passed: boolean;
  durationMs: number;
  expectedOutput: Record<string, unknown>;
  actualOutput?: Record<string, unknown>;
  error?: string;
  runtimeError?: boolean;
  logs?: CodeVerificationLogEntry[];
}

export interface CodeVerificationLogEntry {
  timestamp: string;
  level: "info" | "warn" | "success" | "error";
  message: string;
  data?: unknown;
}

export interface CodeVerificationResult {
  ok: boolean;
  staticCheck: StaticCheckResult;
  testResults: CodeTestCaseRunResult[];
  totalDurationMs: number;
  logs: CodeVerificationLogEntry[];
}

export interface PlaybookInvokePreviewResult {
  ok: boolean;
  durationMs: number;
  traceId: string;
  output?: Record<string, unknown>;
  error?: string;
  logs: CodeVerificationLogEntry[];
}
