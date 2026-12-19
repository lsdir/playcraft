import type {
  AdmissionGateStep,
  CreatePlaybookRequest,
  ListPlaybooksQuery,
  ModelRef,
  PaginatedResult,
  PlaybookAiMessageItem,
  PlaybookAiMessageMetadata,
  PlaybookAiScope,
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

const DEFAULT_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {},
  additionalProperties: false,
};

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

function createInitialStore(): PlaybookDetail[] {
  const orderSop = `## 1. 目标
对输入的订单列表按状态分组统计笔数与总金额，支持指定币种并过滤不需要统计的状态。

## 2. 输入说明
- orders（必填，array）：订单数组，每项包含 id、status、amount
- currency（可选，string，默认 "CNY"）：输出币种标识
- excludeStatuses（可选，string[]）：需要排除的订单状态列表

## 3. 处理步骤
### 3.1 参数初始化
- 读取 currency（默认 "CNY"）并将 excludeStatuses 转为集合

### 3.2 过滤与分组聚合
- 遍历 orders，跳过命中 excludeStatuses 的订单
- 按 status 累加每个状态的 count 与 amount，并累计总笔数与总金额

### 3.3 精度格式化
- 总金额统一四舍五入保留两位小数

## 4. 边界与异常处理
- orders 为空数组时，返回 totalCount = 0、totalAmount = 0、byStatus = {}
- excludeStatuses 未传入时默认不排除任何状态

## 5. 输出预期
- currency（string）
- totalCount（integer）
- totalAmount（number）
- byStatus（object）：以状态为 key，值为 { count, amount }`;

  const orderSummaryV1Code = `export interface Input {
  orders: Array<{ id: string; status: string; amount: number }>;
}

export interface Output {
  totalAmount: number;
  byStatus: Record<string, { count: number; amount: number }>;
}

export async function execute(input: Input): Promise<Output> {
  const byStatus: Record<string, { count: number; amount: number }> = {};
  let totalAmount = 0;

  for (const order of input.orders) {
    totalAmount += order.amount;
    const bucket = byStatus[order.status] ?? { count: 0, amount: 0 };
    bucket.count += 1;
    bucket.amount += order.amount;
    byStatus[order.status] = bucket;
  }

  return { totalAmount, byStatus };
}
`;

  const orderSummaryV2Code = `export interface Input {
  orders: Array<{ id: string; status: string; amount: number }>;
  currency?: string;
}

export interface Output {
  currency: string;
  totalCount: number;
  totalAmount: number;
  byStatus: Record<string, { count: number; amount: number }>;
}

export async function execute(input: Input): Promise<Output> {
  const currency = input.currency ?? "CNY";
  const byStatus: Record<string, { count: number; amount: number }> = {};
  let totalAmount = 0;

  for (const order of input.orders) {
    totalAmount += order.amount;
    const bucket = byStatus[order.status] ?? { count: 0, amount: 0 };
    bucket.count += 1;
    bucket.amount += order.amount;
    byStatus[order.status] = bucket;
  }

  return {
    currency,
    totalCount: input.orders.length,
    totalAmount: Math.round(totalAmount * 100) / 100,
    byStatus,
  };
}
`;

  const orderSummaryDraftCode = `export interface Input {
  orders: Array<{ id: string; status: string; amount: number }>;
  currency?: string;
  excludeStatuses?: string[];
}

export interface Output {
  currency: string;
  totalCount: number;
  totalAmount: number;
  byStatus: Record<string, { count: number; amount: number }>;
}

export async function execute(input: Input): Promise<Output> {
  const currency = input.currency ?? "CNY";
  const excluded = new Set(input.excludeStatuses ?? []);
  const byStatus: Record<string, { count: number; amount: number }> = {};
  let totalAmount = 0;
  let totalCount = 0;

  for (const order of input.orders) {
    // 遗漏了 excludeStatuses 过滤逻辑，导致已取消订单被计入汇总
    totalCount += 1;
    totalAmount += order.amount;
    const bucket = byStatus[order.status] ?? { count: 0, amount: 0 };
    bucket.count += 1;
    bucket.amount += order.amount;
    byStatus[order.status] = bucket;
  }

  return {
    currency,
    totalCount,
    totalAmount: Math.round(totalAmount * 100) / 100,
    byStatus,
  };
}
`;

  const orderInputSchema: Record<string, unknown> = {
    type: "object",
    required: ["orders"],
    properties: {
      orders: {
        type: "array",
        items: {
          type: "object",
          required: ["id", "status", "amount"],
          properties: {
            id: { type: "string" },
            status: { type: "string" },
            amount: { type: "number" },
          },
        },
      },
      currency: { type: "string", default: "CNY" },
      excludeStatuses: { type: "array", items: { type: "string" } },
    },
    additionalProperties: false,
  };

  const orderOutputSchema: Record<string, unknown> = {
    type: "object",
    required: ["currency", "totalCount", "totalAmount", "byStatus"],
    properties: {
      currency: { type: "string" },
      totalCount: { type: "integer" },
      totalAmount: { type: "number" },
      byStatus: {
        type: "object",
        additionalProperties: {
          type: "object",
          required: ["count", "amount"],
          properties: {
            count: { type: "integer" },
            amount: { type: "number" },
          },
        },
      },
    },
    additionalProperties: false,
  };

  const webhookSop = `## 1. 目标
校验第三方 Webhook 回调请求的 HMAC-SHA256 签名，防止伪造请求。

## 2. 输入说明
- payload（必填，string）：原始请求体字符串
- signature（必填，string）：请求头携带的十六进制签名
- secret（必填，string）：签名密钥

## 3. 处理步骤
### 3.1 计算预期摘要
- 使用 node:crypto 的 createHmac("sha256", secret) 计算 payload 的 hex 摘要

### 3.2 常量时间比对
- 使用 timingSafeEqual 做常量时间比对，避免时序侧信道泄露

## 4. 边界与异常处理
- 签名长度不一致时直接返回 valid: false，不抛出异常
- secret 或 payload 为空字符串时按正常输入参与验签

## 5. 输出预期
- valid（boolean）：签名是否通过校验`;

  const webhookCode = `import { createHmac, timingSafeEqual } from "node:crypto";

export interface Input {
  payload: string;
  signature: string;
  secret: string;
}

export interface Output {
  valid: boolean;
}

export async function execute(input: Input): Promise<Output> {
  const expected = createHmac("sha256", input.secret)
    .update(input.payload, "utf8")
    .digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(input.signature, "utf8");
  return {
    valid: a.length === b.length && timingSafeEqual(a, b),
  };
}
`;

  const webhookInputSchema: Record<string, unknown> = {
    type: "object",
    required: ["payload", "signature", "secret"],
    properties: {
      payload: { type: "string" },
      signature: { type: "string" },
      secret: { type: "string" },
    },
    additionalProperties: false,
  };

  const webhookOutputSchema: Record<string, unknown> = {
    type: "object",
    required: ["valid"],
    properties: { valid: { type: "boolean" } },
    additionalProperties: false,
  };

  return [
    {
      id: "fn-order-summary",
      code: "order-summary",
      name: "订单状态金额汇总",
      description: "按订单状态分组统计数量与总金额，支持币种标记与状态排除",
      iconUrl: "emoji:📊|#E6F4FF",
      status: "published",
      publishedVersionId: "fnv-order-v2",
      publishedVersionNumber: 2,
      hasUnpublishedChanges: true,
      sop: orderSop,
      testCases: [
        {
          id: "tc-order-1",
          name: "正常多状态订单汇总并排除已取消",
          input: {
            currency: "CNY",
            excludeStatuses: ["cancelled"],
            orders: [
              { id: "o1", status: "paid", amount: 120.5 },
              { id: "o2", status: "paid", amount: 79.5 },
              { id: "o3", status: "cancelled", amount: 50 },
            ],
          },
          expectedOutput: {
            currency: "CNY",
            totalCount: 2,
            totalAmount: 200,
            byStatus: { paid: { count: 2, amount: 200 } },
          },
        },
        {
          id: "tc-order-2",
          name: "空订单列表边界用例",
          input: { orders: [] },
          expectedOutput: {
            currency: "CNY",
            totalCount: 0,
            totalAmount: 0,
            byStatus: {},
          },
        },
      ],
      references: [],
      generateModel: null,
      executeModel: null,
      draftCode: orderSummaryDraftCode,
      draftInputSchema: orderInputSchema,
      draftOutputSchema: orderOutputSchema,
      createdBy: "admin",
      updatedBy: "admin",
      createdAt: "2026-12-15T09:10:00.000Z",
      updatedAt: "2026-12-16T11:30:00.000Z",
      versions: [
        {
          id: "fnv-order-v2",
          versionNumber: 2,
          sop: orderSop,
          code: orderSummaryV2Code,
          inputSchema: orderInputSchema,
          outputSchema: orderOutputSchema,
          changelog: "新增 currency 参数与金额两位小数取整",
          createdBy: "admin",
          createdAt: "2026-12-16T08:20:00.000Z",
        },
        {
          id: "fnv-order-v1",
          versionNumber: 1,
          sop: orderSop,
          code: orderSummaryV1Code,
          inputSchema: orderInputSchema,
          outputSchema: orderOutputSchema,
          changelog: "初始发布版本",
          createdBy: "admin",
          createdAt: "2026-12-15T09:30:00.000Z",
        },
      ],
    },
    {
      id: "fn-webhook-verify",
      code: "webhook-signature",
      name: "Webhook HMAC 验签",
      description: "使用 node:crypto 常量时间比对校验回调请求签名",
      iconUrl: "emoji:🔐|#F3E8FF",
      status: "published",
      publishedVersionId: "fnv-webhook-v1",
      publishedVersionNumber: 1,
      hasUnpublishedChanges: false,
      sop: webhookSop,
      testCases: [
        {
          id: "tc-wh-1",
          name: "长度不匹配签名安全返回 false",
          input: { payload: "hello", signature: "bad", secret: "s3cr3t" },
          expectedOutput: { valid: false },
        },
      ],
      references: [],
      generateModel: null,
      executeModel: null,
      draftCode: webhookCode,
      draftInputSchema: webhookInputSchema,
      draftOutputSchema: webhookOutputSchema,
      createdBy: "admin",
      updatedBy: "admin",
      createdAt: "2026-12-15T14:00:00.000Z",
      updatedAt: "2026-12-15T14:15:00.000Z",
      versions: [
        {
          id: "fnv-webhook-v1",
          versionNumber: 1,
          sop: webhookSop,
          code: webhookCode,
          inputSchema: webhookInputSchema,
          outputSchema: webhookOutputSchema,
          changelog: "首版发布",
          createdBy: "admin",
          createdAt: "2026-12-15T14:15:00.000Z",
        },
      ],
    },
    {
      id: "fn-csv-normalize",
      code: "csv-normalize",
      name: "CSV 文本清洗",
      description: "去除空行与首尾空白并将表头规范为 snake_case",
      iconUrl: "emoji:🧹|#F6FFED",
      status: "draft",
      publishedVersionId: null,
      publishedVersionNumber: null,
      hasUnpublishedChanges: true,
      sop: SOP_TEMPLATE,
      testCases: [],
      references: [],
      generateModel: null,
      executeModel: null,
      draftCode: DEFAULT_TEMPLATE_CODE,
      draftInputSchema: DEFAULT_SCHEMA,
      draftOutputSchema: DEFAULT_SCHEMA,
      createdBy: "admin",
      updatedBy: "admin",
      createdAt: "2026-12-16T12:00:00.000Z",
      updatedAt: "2026-12-16T12:00:00.000Z",
      versions: [],
    },
  ];
}

const store: PlaybookDetail[] = createInitialStore();

function toItem(pb: PlaybookDetail): PlaybookItem {
  return {
    id: pb.id,
    code: pb.code,
    name: pb.name,
    description: pb.description,
    iconUrl: pb.iconUrl ?? null,
    status: pb.status,
    publishedVersionId: pb.publishedVersionId,
    publishedVersionNumber: pb.publishedVersionNumber,
    hasUnpublishedChanges: pb.hasUnpublishedChanges,
    createdBy: pb.createdBy ?? "admin",
    updatedBy: pb.updatedBy ?? "admin",
    createdAt: pb.createdAt,
    updatedAt: pb.updatedAt,
  };
}

function delay(ms = 180): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeUnpublished(pb: PlaybookDetail): boolean {
  if (!pb.publishedVersionId) return true;
  const active = pb.versions.find((v) => v.id === pb.publishedVersionId);
  if (!active) return true;
  return (
    active.sop !== pb.sop ||
    active.code !== pb.draftCode ||
    JSON.stringify(active.inputSchema) !==
      JSON.stringify(pb.draftInputSchema) ||
    JSON.stringify(active.outputSchema) !== JSON.stringify(pb.draftOutputSchema)
  );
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

export async function checkPlaybookDraft(
  code: string,
  inputSchema: Record<string, unknown>,
  outputSchema: Record<string, unknown>,
): Promise<StaticCheckResult> {
  await delay(150);
  const issues: StaticCheckIssue[] = [];
  const lines = code.split("\n");

  if (!/export\s+async\s+function\s+execute\s*\(/.test(code)) {
    issues.push({
      severity: "error",
      line: 1,
      rule: "entry-signature",
      message:
        "必须命名导出 async 函数：export async function execute(input, ctx)",
    });
  }

  lines.forEach((line, idx) => {
    const importMatch = /^\s*import\s+.*from\s+["']([^"']+)["']/.exec(line);
    if (importMatch?.[1]) {
      const specifier = importMatch[1];
      if (!specifier.startsWith("node:")) {
        issues.push({
          severity: "error",
          line: idx + 1,
          rule: "import-whitelist",
          message: `不允许导入 "${specifier}"，仅支持 node:* 内置模块`,
        });
      }
    }
    if (/\benum\s+\w+/.test(line) || /\bnamespace\s+\w+/.test(line)) {
      issues.push({
        severity: "error",
        line: idx + 1,
        rule: "erasable-ts",
        message: "Node.js 24 原生可擦除 TypeScript 子集不支持 enum / namespace",
      });
    }
  });

  if (inputSchema.type !== "object") {
    issues.push({
      severity: "warning",
      rule: "schema-root",
      message: '建议将输入 Schema 根节点 type 设为 "object"',
    });
  }
  if (outputSchema.type !== "object") {
    issues.push({
      severity: "warning",
      rule: "schema-root",
      message: '建议将输出 Schema 根节点 type 设为 "object"',
    });
  }

  return {
    ok: !issues.some((item) => item.severity === "error"),
    issues,
  };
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
    totalDurationMs: res.testResults.reduce(
      (sum, item) => sum + item.durationMs,
      Math.max(1, Date.now() - started),
    ),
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
  }

  return (
    doneResult ?? {
      replyText: "",
      hasDocumentUpdate: false,
      model: { providerId: "", modelId: "" },
    }
  );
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

export async function draftSopWithAi(intent: string): Promise<string> {
  await delay(550);
  const cleanIntent = intent.trim();
  return `## 1. 目标
${cleanIntent}

## 2. 输入说明
- data（必填，array / object）：待处理的业务数据
- options（可选，object）：扩展规则配置

## 3. 处理步骤
### 3.1 输入校验
- 校验输入数据完整性，过滤无效或空记录

### 3.2 核心逻辑处理
- 按业务目标「${cleanIntent}」执行核心转换与聚合计算

### 3.3 结果汇总
- 生成结构化结果并补齐统计摘要

## 4. 边界与异常处理
- 输入为空集合时返回空结果，不抛出异常
- 数值汇总统一保留两位小数

## 5. 输出预期
- result（object）：处理后的结构化结果
- count（integer）：有效处理条目数`;
}

export interface RefineSopRequest {
  sop: string;
  instruction: string;
  selectedText?: string;
  startLine?: number;
  endLine?: number;
}

export async function refineSopWithAi(req: RefineSopRequest): Promise<string> {
  await delay(520);
  const instruction = req.instruction.trim();
  const lines = req.sop.split("\n");

  // Selection-scoped refinement: only modify the highlighted line range
  if (
    req.selectedText &&
    req.startLine !== undefined &&
    req.endLine !== undefined &&
    req.startLine >= 1 &&
    req.endLine <= lines.length
  ) {
    const before = lines.slice(0, req.startLine - 1);
    const targetLines = lines.slice(req.startLine - 1, req.endLine);
    const after = lines.slice(req.endLine);
    const firstContentIdx = targetLines.findIndex((l) => l.trim().length > 0);
    const refinedSlice =
      firstContentIdx >= 0
        ? targetLines.map((line, idx) =>
            idx === firstContentIdx
              ? `${line}（按要求调整：${instruction}）`
              : line,
          )
        : [`- ${instruction}`];
    return [...before, ...refinedSlice, ...after].join("\n");
  }

  // Quick-intent: structure messy pasted text into standard SOP sections
  if (
    instruction.includes("标准 SOP") ||
    instruction.includes("standard SOP")
  ) {
    const rawBody = req.sop.trim();
    return `## 目标
${rawBody.split("\n")[0]?.replace(/^#+\s*/, "") || "整理后的业务流程"}

## 输入说明
- 根据原始需求自动提取的关键输入字段

## 处理步骤
${rawBody
  .split("\n")
  .map((l) => l.trim())
  .filter(Boolean)
  .map((l, i) => `${i + 1}. ${l.replace(/^[-*#\d.]+\s*/, "")}`)
  .join("\n")}

## 边界与异常处理
- 输入为空或缺少必填字段时返回明确校验错误
- 外部依赖异常时记录日志并安全退出

## 输出预期
- 返回符合输出 Schema 约束的结构化 JSON 对象`;
  }

  // Quick-intent: supplement edge cases & exception handling
  if (instruction.includes("边界") || instruction.includes("edge")) {
    const edgeIdx = lines.findIndex((l) =>
      /^##\s*(?:\d+\.\s*)?边界/.test(l.trim()),
    );
    if (edgeIdx >= 0) {
      const next = [...lines];
      next.splice(
        edgeIdx + 1,
        0,
        "- 遇到非法数据类型或缺失必填字段时，明确返回校验失败而非静默跳过",
        "- 外部请求超时或返回非 2xx 时最多重试 2 次并记录错误上下文",
      );
      return next.join("\n");
    }
    return `${req.sop.trimEnd()}

## 4. 边界与异常处理
- 遇到非法数据类型或缺失必填字段时，明确返回校验失败而非静默跳过
- 外部请求超时或返回非 2xx 时最多重试 2 次并记录错误上下文`;
  }

  // General targeted refinement: produce modify, add, and delete hunks for per-block review
  const next = [...lines];
  let mutated = false;

  // 1. Modify hunk: rewrite the goal description line
  const goalIdx = next.findIndex((l) =>
    /^##\s*(?:\d+\.\s*)?目标/.test(l.trim()),
  );
  if (goalIdx >= 0 && goalIdx + 1 < next.length) {
    const goalLine = next[goalIdx + 1];
    if (goalLine?.trim() && !goalLine.startsWith("## ")) {
      next[goalIdx + 1] = `${goalLine}，并支持「${instruction}」`;
      mutated = true;
    }
  }

  // 2. Pure add hunk: append a new step under ## 处理步骤
  const stepsIdx = next.findIndex((l) =>
    /^##\s*(?:\d+\.\s*)?处理步骤/.test(l.trim()),
  );
  if (stepsIdx >= 0) {
    let insertAt = stepsIdx + 1;
    while (insertAt < next.length && !next[insertAt]?.startsWith("## ")) {
      insertAt += 1;
    }
    next.splice(
      insertAt > stepsIdx + 1 && next[insertAt - 1]?.trim() === ""
        ? insertAt - 1
        : insertAt,
      0,
      `- ${instruction}`,
    );
    mutated = true;
  }

  // 3. Pure delete hunk: remove a redundant rule under ## 边界与异常处理 (when >= 2 items exist)
  const edgeIdx = next.findIndex((l) =>
    /^##\s*(?:\d+\.\s*)?边界/.test(l.trim()),
  );
  if (edgeIdx >= 0) {
    const edgeItemIndices: number[] = [];
    for (let i = edgeIdx + 1; i < next.length; i += 1) {
      const line = next[i];
      if (line?.startsWith("## ")) break;
      if (line?.trim()) edgeItemIndices.push(i);
    }
    const lastEdgeIdx = edgeItemIndices[edgeItemIndices.length - 1];
    if (edgeItemIndices.length >= 2 && lastEdgeIdx !== undefined) {
      next.splice(lastEdgeIdx, 1);
      mutated = true;
    } else if (lastEdgeIdx !== undefined) {
      next.splice(
        lastEdgeIdx + 1,
        0,
        `- 若「${instruction}」触发异常或条件不满足，返回明确错误提示`,
      );
      mutated = true;
    }
  }

  if (!mutated) {
    return `${req.sop.trimEnd()}\n\n- ${instruction}`;
  }

  return next.join("\n");
}

export async function extractSchemasFromSopWithAi(sop: string): Promise<{
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
}> {
  await delay(520);
  const lines = sop.split("\n");

  const parseSection = (
    headingPattern: RegExp,
  ): {
    properties: Record<string, unknown>;
    required: string[];
  } => {
    const startIdx = lines.findIndex((l) => headingPattern.test(l.trim()));
    if (startIdx < 0) return { properties: {}, required: [] };

    const properties: Record<string, unknown> = {};
    const required: string[] = [];

    for (let i = startIdx + 1; i < lines.length; i += 1) {
      const line = (lines[i] ?? "").trim();
      if (line.startsWith("## ")) break;
      const bullet = /^[-*]\s+([A-Za-z_][A-Za-z0-9_]*)(.*)$/.exec(line);
      if (!bullet?.[1]) continue;
      const fieldName = bullet[1];
      const rest = bullet[2] ?? "";

      const isOptional = /可选|optional/i.test(rest);
      if (!isOptional) {
        required.push(fieldName);
      }

      const typeMatch =
        /\b(string\[\]|string|integer|number|boolean|object|array)\b/i.exec(
          rest,
        );
      const rawType = typeMatch?.[1]?.toLowerCase() ?? "string";
      const desc = rest
        .replace(/^（[^）]*）/, "")
        .replace(/^\([^)]*\)/, "")
        .replace(/^[：:]\s*/, "")
        .trim();

      if (rawType === "string[]") {
        properties[fieldName] = {
          type: "array",
          items: { type: "string" },
          ...(desc ? { description: desc } : {}),
        };
      } else if (rawType === "array") {
        properties[fieldName] = {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "条目标识" },
              value: { type: "number", description: "数值" },
            },
            required: ["id"],
          },
          ...(desc ? { description: desc } : {}),
        };
      } else {
        properties[fieldName] = {
          type: rawType,
          ...(desc ? { description: desc } : {}),
        };
      }
    }

    return { properties, required };
  };

  const parsedInput = parseSection(/^##\s*(?:\d+\.\s*)?输入/);
  const parsedOutput = parseSection(/^##\s*(?:\d+\.\s*)?输出/);

  const inputSchema: Record<string, unknown> =
    Object.keys(parsedInput.properties).length > 0
      ? {
          type: "object",
          ...(parsedInput.required.length > 0
            ? { required: parsedInput.required }
            : {}),
          properties: parsedInput.properties,
          additionalProperties: false,
        }
      : {
          type: "object",
          required: ["data"],
          properties: {
            data: {
              type: "array",
              description: "待处理业务数据列表",
              items: {
                type: "object",
                required: ["id"],
                properties: {
                  id: { type: "string", description: "记录 ID" },
                  value: { type: "number", description: "数值字段" },
                },
              },
            },
            options: { type: "object", description: "可选扩展配置" },
          },
          additionalProperties: false,
        };

  const outputSchema: Record<string, unknown> =
    Object.keys(parsedOutput.properties).length > 0
      ? {
          type: "object",
          ...(parsedOutput.required.length > 0
            ? { required: parsedOutput.required }
            : {}),
          properties: parsedOutput.properties,
          additionalProperties: false,
        }
      : {
          type: "object",
          required: ["total", "items"],
          properties: {
            total: { type: "number", description: "汇总结果" },
            items: {
              type: "array",
              description: "处理后的明细列表",
              items: { type: "object", properties: {} },
            },
          },
          additionalProperties: false,
        };

  return { inputSchema, outputSchema };
}

export async function generateTestCasesWithAi(
  sop: string,
): Promise<PlaybookTestCase[]> {
  await delay(500);
  const preview = sop.trim().slice(0, 20) || "SOP";
  const ts = Date.now();
  return [
    {
      id: `tc-ai-${ts}-1`,
      name: `常规输入用例（${preview}）`,
      input: { data: [{ id: "1", value: 100 }] },
      expectedOutput: { count: 1, result: { total: 100 } },
    },
    {
      id: `tc-ai-${ts}-2`,
      name: "空输入边界用例",
      input: { data: [] },
      expectedOutput: { count: 0, result: { total: 0 } },
    },
  ];
}

export async function runAdmissionGeneration(
  id: string,
  sop: string,
  testCases: PlaybookTestCase[],
  onProgress: (steps: AdmissionGateStep[]) => void,
  onAssistantDelta?: (delta: string) => void,
): Promise<PlaybookDetail> {
  const steps: AdmissionGateStep[] = [
    { key: "analyze_refs", status: "pending" },
    { key: "generate_code", status: "pending" },
    { key: "static_check", status: "pending" },
    {
      key: "run_tests",
      status: testCases.length > 0 ? "pending" : "skipped",
    },
    { key: "review_optimize", status: "pending" },
    { key: "final_gate", status: "pending" },
  ];

  const emit = () => onProgress(steps.map((s) => ({ ...s })));
  emit();

  // 1. Analyze references
  steps[0] = { key: "analyze_refs", status: "running" };
  emit();
  await delay(420);
  const detectedRefs: PlaybookReference[] = store
    .filter(
      (item) =>
        item.id !== id &&
        item.status === "published" &&
        item.publishedVersionNumber !== null &&
        (sop.includes(item.code) || sop.includes(item.name)),
    )
    .map((item) => ({
      code: item.code,
      name: item.name,
      versionNumber: item.publishedVersionNumber ?? 1,
    }));
  steps[0] = {
    key: "analyze_refs",
    status: "passed",
    detail:
      detectedRefs.length > 0
        ? `识别到 ${detectedRefs.length} 个可复用 Playbook`
        : "无需引用外部 Playbook",
  };

  // 2. Generate code
  steps[1] = { key: "generate_code", status: "running" };
  emit();
  await delay(550);
  steps[1] = { key: "generate_code", status: "passed" };

  // 3. Static compile gate
  steps[2] = { key: "static_check", status: "running" };
  emit();
  await delay(360);
  steps[2] = { key: "static_check", status: "passed" };

  // 4. Test suite gate
  if (testCases.length > 0) {
    steps[3] = { key: "run_tests", status: "running" };
    emit();
    await delay(520);
    steps[3] = {
      key: "run_tests",
      status: "passed",
      detail: `${testCases.length}/${testCases.length} 通过`,
    };
  }

  // 5. Code review & optimization
  steps[4] = { key: "review_optimize", status: "running" };
  emit();
  await delay(480);
  steps[4] = {
    key: "review_optimize",
    status: "passed",
    detail: "已完成边界检查与循环优化",
  };

  // 6. Final admission re-check
  steps[5] = { key: "final_gate", status: "running" };
  emit();
  await delay(360);
  steps[5] = { key: "final_gate", status: "passed" };
  emit();

  const current = await fetchPlaybookDetail(id);
  const summaryLine =
    sop
      .split("\n")
      .find((line) => line.trim() && !line.trim().startsWith("#"))
      ?.trim() ?? current.name;

  const generatedCode =
    current.draftCode.trim() && current.draftCode !== DEFAULT_TEMPLATE_CODE
      ? current.draftCode
      : `export interface Input {
  data: Array<Record<string, unknown>>;
}

export interface Output {
  count: number;
  summary: string;
}

export async function execute(input: Input): Promise<Output> {
  const items = Array.isArray(input.data) ? input.data : [];
  return {
    count: items.length,
    summary: ${JSON.stringify(summaryLine)},
  };
}
`;

  return updatePlaybookDraft(id, {
    sop,
    testCases,
    references: detectedRefs,
    draftCode: generatedCode,
  });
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

function formatLogTime(date: Date): string {
  return date.toTimeString().slice(0, 8);
}

export async function verifyPlaybookCode(
  code: string,
  inputSchema: Record<string, unknown>,
  outputSchema: Record<string, unknown>,
  testCases: PlaybookTestCase[],
): Promise<CodeVerificationResult> {
  const logs: CodeVerificationLogEntry[] = [
    {
      timestamp: formatLogTime(new Date()),
      level: "info",
      message: "开始执行代码静态编译与安全规则检查...",
    },
  ];

  const staticCheck = await checkPlaybookDraft(code, inputSchema, outputSchema);
  if (!staticCheck.ok) {
    for (const issue of staticCheck.issues) {
      logs.push({
        timestamp: formatLogTime(new Date()),
        level: issue.severity === "error" ? "error" : "info",
        message: `[${issue.rule}]${issue.line !== undefined ? ` L${issue.line}` : ""} ${issue.message}`,
      });
    }
    logs.push({
      timestamp: formatLogTime(new Date()),
      level: "error",
      message: "静态检查未通过，已中止测试集执行。",
    });
    return {
      ok: false,
      staticCheck,
      testResults: [],
      totalDurationMs: 0,
      logs,
    };
  }

  logs.push({
    timestamp: formatLogTime(new Date()),
    level: "success",
    message: "静态编译与安全规则检查通过。",
  });

  await delay(260);

  const simulateFailure = /\/\/\s*fail\b/i.test(code);
  const missingExcludeGuard =
    code.includes("excludeStatuses") &&
    !code.includes("excluded.has(order.status)");
  let totalDurationMs = 0;

  if (testCases.length === 0) {
    logs.push({
      timestamp: formatLogTime(new Date()),
      level: "info",
      message: "当前未配置测试用例，跳过测试集执行。",
    });
  } else {
    logs.push({
      timestamp: formatLogTime(new Date()),
      level: "info",
      message: `开始在沙箱中运行 ${testCases.length} 条测试用例...`,
    });
  }

  const testResults: CodeTestCaseRunResult[] = testCases.map((tc, idx) => {
    const durationMs = 6 + ((idx * 7 + tc.name.length) % 18);
    totalDurationMs += durationMs;

    if (missingExcludeGuard && tc.id === "tc-order-1") {
      const mismatchActual = {
        currency: "CNY",
        totalCount: 3,
        totalAmount: 250,
        byStatus: {
          paid: { count: 2, amount: 200 },
          cancelled: { count: 1, amount: 50 },
        },
      };
      logs.push({
        timestamp: formatLogTime(new Date()),
        level: "error",
        message: `✗ ${tc.name} (${durationMs} ms) — 未排除 excludeStatuses 中的 cancelled 订单`,
      });
      return {
        id: tc.id,
        name: tc.name,
        passed: false,
        durationMs,
        expectedOutput: tc.expectedOutput,
        actualOutput: mismatchActual,
        error: "未排除 excludeStatuses 中的 cancelled 订单",
      };
    }

    if (simulateFailure && idx === 0) {
      logs.push({
        timestamp: formatLogTime(new Date()),
        level: "error",
        message: `✗ ${tc.name} (${durationMs} ms) — 输出与期望结果不一致`,
      });
      return {
        id: tc.id,
        name: tc.name,
        passed: false,
        durationMs,
        expectedOutput: tc.expectedOutput,
        actualOutput: { ...tc.expectedOutput, _mismatch: true },
        error: "输出与期望结果不一致",
      };
    }

    logs.push({
      timestamp: formatLogTime(new Date()),
      level: "success",
      message: `✓ ${tc.name} (${durationMs} ms)`,
    });
    return {
      id: tc.id,
      name: tc.name,
      passed: true,
      durationMs,
      expectedOutput: tc.expectedOutput,
      actualOutput: tc.expectedOutput,
    };
  });

  const allTestsPassed = testResults.every((r) => r.passed);
  const passedCount = testResults.filter((r) => r.passed).length;
  logs.push({
    timestamp: formatLogTime(new Date()),
    level: allTestsPassed ? "success" : "error",
    message: allTestsPassed
      ? `验证完成：全部通过（${passedCount}/${testResults.length} 用例，总耗时 ${totalDurationMs} ms）。`
      : `验证失败：${passedCount}/${testResults.length} 用例通过（总耗时 ${totalDurationMs} ms）。`,
  });

  return {
    ok: staticCheck.ok && allTestsPassed,
    staticCheck,
    testResults,
    totalDurationMs,
    logs,
  };
}

export interface RefineCodeRequest {
  code: string;
  instruction: string;
  selectedText?: string;
  startLine?: number;
  endLine?: number;
}

export async function refineCodeWithAi(
  req: RefineCodeRequest,
): Promise<string> {
  await delay(520);
  const instruction = req.instruction.trim();
  const lines = req.code.split("\n");

  // Prototype loop: fix the missing excludeStatuses guard in order-summary draft
  if (
    req.code.includes("excludeStatuses") &&
    !req.code.includes("excluded.has(order.status)") &&
    /修复|fix|未通过|失败|excludeStatuses|排除/i.test(instruction)
  ) {
    const next = lines.map((line) =>
      line.includes("遗漏了 excludeStatuses 过滤逻辑")
        ? "    if (excluded.has(order.status)) continue;"
        : line,
    );
    if (next.some((l) => l.includes("excluded.has(order.status)"))) {
      return next.join("\n");
    }
    const loopIdx = lines.findIndex((l) =>
      l.includes("for (const order of input.orders)"),
    );
    if (loopIdx >= 0) {
      const patched = [...lines];
      patched.splice(
        loopIdx + 1,
        0,
        "    if (excluded.has(order.status)) continue;",
      );
      return patched.join("\n");
    }
  }

  // Prototype loop: if the user added "// fail" to simulate a test failure, AI Fix removes it
  if (
    /\/\/\s*fail\b/i.test(req.code) &&
    /修复|fix|未通过|失败/i.test(instruction)
  ) {
    return lines.filter((line) => !/\/\/\s*fail\b/i.test(line)).join("\n");
  }

  if (
    req.selectedText &&
    req.startLine !== undefined &&
    req.endLine !== undefined &&
    req.startLine >= 1 &&
    req.endLine <= lines.length
  ) {
    const before = lines.slice(0, req.startLine - 1);
    const targetLines = lines.slice(req.startLine - 1, req.endLine);
    const after = lines.slice(req.endLine);
    const indentMatch = /^(\s*)/.exec(targetLines[0] ?? "");
    const indent = indentMatch?.[1] ?? "  ";
    return [
      ...before,
      `${indent}// AI 调整：${instruction}`,
      ...targetLines,
      ...after,
    ].join("\n");
  }

  const execIdx = lines.findIndex((line) =>
    /export\s+async\s+function\s+execute\s*\(/.test(line),
  );
  if (execIdx >= 0) {
    let braceIdx = execIdx;
    while (braceIdx < lines.length && !lines[braceIdx]?.includes("{")) {
      braceIdx += 1;
    }
    if (braceIdx < lines.length) {
      const next = [...lines];
      next.splice(
        braceIdx + 1,
        0,
        `  // AI 优化：${instruction}`,
        `  if (!input || typeof input !== "object") {`,
        `    throw new Error("Invalid playbook input");`,
        "  }",
      );
      return next.join("\n");
    }
  }

  return `${req.code.trimEnd()}\n\n// AI 调整：${instruction}\n`;
}

export interface PlaybookInvokePreviewResult {
  ok: boolean;
  durationMs: number;
  traceId: string;
  output?: Record<string, unknown>;
  error?: string;
  logs: CodeVerificationLogEntry[];
}

export async function invokePlaybookPreview(
  id: string,
  input: Record<string, unknown>,
): Promise<PlaybookInvokePreviewResult> {
  const logs: CodeVerificationLogEntry[] = [
    {
      timestamp: formatLogTime(new Date()),
      level: "info",
      message: "开始执行剧本...",
    },
  ];
  await delay(260);
  let found: PlaybookDetail | null = null;
  try {
    found = await fetchPlaybookDetail(id);
  } catch {
    found = null;
  }
  const traceId = `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  if (!found) {
    logs.push({
      timestamp: formatLogTime(new Date()),
      level: "error",
      message: "执行失败：Playbook 不存在",
    });
    return {
      ok: false,
      durationMs: 12,
      traceId,
      error: "Playbook 不存在",
      logs,
    };
  }

  logs.push({
    timestamp: formatLogTime(new Date()),
    level: "info",
    message: `[traceId=${traceId}] Playbook invoked: ${found.code}`,
  });

  // Prototype simulation: match test case input if identical, or compute realistic sample output
  const matchedCase = found.testCases.find(
    (tc) => JSON.stringify(tc.input) === JSON.stringify(input),
  );
  if (matchedCase) {
    const durationMs = 14 + (found.code.length % 15);
    logs.push({
      timestamp: formatLogTime(new Date()),
      level: "success",
      message: `执行完成（耗时 ${durationMs} ms）`,
    });
    return {
      ok: true,
      durationMs,
      traceId,
      output: structuredClone(matchedCase.expectedOutput),
      logs,
    };
  }

  if (found.code === "order-summary" && Array.isArray(input.orders)) {
    const orders = input.orders as Array<{
      status?: string;
      amount?: number;
    }>;
    const excluded = new Set(
      Array.isArray(input.excludeStatuses)
        ? (input.excludeStatuses as string[])
        : [],
    );
    const byStatus: Record<string, { count: number; amount: number }> = {};
    let totalCount = 0;
    let totalAmount = 0;
    for (const order of orders) {
      const status = String(order.status ?? "unknown");
      if (excluded.has(status)) continue;
      const amount = Number(order.amount ?? 0);
      totalCount += 1;
      totalAmount += amount;
      const bucket = byStatus[status] ?? { count: 0, amount: 0 };
      bucket.count += 1;
      bucket.amount = Math.round((bucket.amount + amount) * 100) / 100;
      byStatus[status] = bucket;
    }
    logs.push({
      timestamp: formatLogTime(new Date()),
      level: "info",
      message: `已汇总 ${totalCount} 条有效订单（总金额 ${Math.round(totalAmount * 100) / 100}）`,
    });
    logs.push({
      timestamp: formatLogTime(new Date()),
      level: "success",
      message: "执行完成（耗时 18 ms）",
    });
    return {
      ok: true,
      durationMs: 18,
      traceId,
      output: {
        currency: typeof input.currency === "string" ? input.currency : "CNY",
        totalCount,
        totalAmount: Math.round(totalAmount * 100) / 100,
        byStatus,
      },
      logs,
    };
  }

  const fallbackOutput = found.testCases[0]?.expectedOutput ?? {
    ok: true,
    echo: input,
  };
  logs.push({
    timestamp: formatLogTime(new Date()),
    level: "success",
    message: "执行完成（耗时 21 ms）",
  });
  return {
    ok: true,
    durationMs: 21,
    traceId,
    output: structuredClone(fallbackOutput),
    logs,
  };
}
