import type {
  ModelRef,
  PlaybookAiMessageMetadata,
  PlaybookAiRole,
} from "@pc/shared";
import type { ModelMessage } from "ai";
import { z } from "zod";
import { AppError } from "../errors.ts";

export interface PlaybookConversationTurn {
  readonly role: PlaybookAiRole;
  readonly content: string;
}

export type PlaybookAiStreamStatus =
  | "compacting"
  | "thinking"
  | "replying"
  | "updating_doc";

export interface PlaybookAiStreamCallbacks {
  readonly onStatus: (status: PlaybookAiStreamStatus) => void;
  readonly onTextDelta: (delta: string) => void;
  readonly onDocumentUpdate: (payload: {
    content: string;
    summary: string;
  }) => void;
  readonly onCompacted?: () => void;
}

export interface PlaybookAiStreamResult {
  readonly replyText: string;
  readonly updatedDocument: { content: string; summary: string } | null;
  readonly model: ModelRef;
  readonly metadata: PlaybookAiMessageMetadata;
}

export interface CompactContextResult {
  readonly summary: string;
  readonly coveredUntilId: string;
}

export const MAX_HISTORY_TURNS = 10;
export const DEFAULT_CONTEXT_WINDOW = 128_000;
export const COMPACT_RATIO = 0.5;
export const TAIL_KEEP_MESSAGES = 4;

export const extractedSchemasZod = z.object({
  inputSchema: z.record(z.string(), z.unknown()),
  outputSchema: z.record(z.string(), z.unknown()),
});

export const generatedTestCasesZod = z.object({
  testCases: z.array(
    z.object({
      name: z.string(),
      input: z.record(z.string(), z.unknown()),
      expectedOutput: z.record(z.string(), z.unknown()),
    }),
  ),
});

export const playbookDiagramZod = z.object({
  overview: z.string(),
  summary: z.string().optional(),
  details: z
    .array(
      z.object({
        nodeId: z.string(),
        title: z.string(),
        summary: z.string().optional(),
        mermaid: z.string(),
      }),
    )
    .default([]),
});

export function normalizePlaybookDiagram(
  raw: z.infer<typeof playbookDiagramZod>,
): import("@pc/shared").PlaybookDiagram | null {
  const overview = stripCodeFence(raw.overview).trim();
  if (!overview) return null;
  return {
    overview,
    ...(raw.summary?.trim() ? { summary: raw.summary.trim() } : {}),
    details: raw.details
      .filter((d) => d.nodeId.trim() && d.mermaid.trim())
      .map((d) => ({
        nodeId: d.nodeId.trim(),
        title: d.title.trim() || d.nodeId.trim(),
        ...(d.summary?.trim() ? { summary: d.summary.trim() } : {}),
        mermaid: stripCodeFence(d.mermaid).trim(),
      })),
  };
}

export const generatedDesignZod = z.object({
  inputSchema: z.record(z.string(), z.unknown()),
  outputSchema: z.record(z.string(), z.unknown()),
  testCases: z
    .array(
      z.object({
        name: z.string(),
        input: z.record(z.string(), z.unknown()),
        expectedOutput: z.record(z.string(), z.unknown()),
      }),
    )
    .default([]),
  diagram: playbookDiagramZod.optional(),
});

export const PLAYBOOK_DIAGRAM_CONTRACT = `统一视觉语法（4 种节点形状）：
- (["..."]) 胶囊形：起止 / 输出 / 错误出口
- ["..."] 矩形：处理阶段或业务动作
- {"..."} 菱形：判断分支
- [["..."]] 双边矩形：外部依赖调用（连接器 / 大模型 / 子剧本）
第一层 overview：必须使用 \`flowchart LR\`（从左到右），严格抽象为 4～6 个主干阶段节点（不含起止胶囊），不画循环回边、不画逐字段校验、不画超时兜底，节点文案简短（≤12 字），节点 ID 使用 S1、S2、S3 等简洁英文数字 ID。
第二层 details：为 overview 中每个关键阶段节点（nodeId 与 overview 中节点 ID 严格一致）生成独立子图 \`mermaid\`，必须使用 \`flowchart TD\`（从上到下），展示该阶段内部的分支判断、异常跳过与外部调用（3～8 个节点）。禁止包含 Markdown 代码围栏。
一图一文说明（必填）：必须同时为 **总览图** 提供 \`summary\`，并为 **每一个下钻子图** 提供独立的 \`details[].summary\`。格式为简洁清晰的中文 Markdown（不要使用大标题 #），按汇报 PPT 风格分要点解释这张图：
- **核心意图**：1 句话点明这一层解决什么问题
- **关键规则 / 分支**：2～4 条要点说明核心处理逻辑、关键分支条件、默认值或外部依赖
- **异常与边界**：说明非法输入、错误码或早退/跳过策略（若有）`;

export function formatDiagramSection(
  diagram?: import("@pc/shared").PlaybookDiagram | null,
): string {
  if (!diagram?.overview?.trim()) return "";
  const lines = [
    "设计阶段已审核的业务流程图（请严格按总览阶段划分代码结构与中文注释分段，按子图落实分支与异常）：",
    `总览流程图：\n${diagram.overview}`,
  ];
  if (diagram.summary?.trim()) {
    lines.push(`总览说明：\n${diagram.summary.trim()}`);
  }
  if (diagram.details.length > 0) {
    lines.push("阶段下钻细节：");
    for (const d of diagram.details) {
      lines.push(
        `### ${d.title} (${d.nodeId})${d.summary?.trim() ? `\n${d.summary.trim()}` : ""}\n${d.mermaid}`,
      );
    }
  }
  return lines.join("\n\n");
}

export const PLAYBOOK_CONTEXT_CONTRACT = `interface PlaybookContext {
  readonly tenantId: string;
  readonly invocationId: string;
  readonly signal: AbortSignal;
  // 读取租户级「变量管理」中的应用变量与解密后的密钥（只读，日志自动脱敏）
  variable(appCode: string): {
    get(key: string): string | undefined;
    getAll(): Readonly<Record<string, string>>;
  };
  log(level: "info" | "warn" | "error", message: string, data?: unknown): void;
  // 访问外部资源的唯一受控入口（禁止直接调用 fetch / WebSocket / XMLHttpRequest）
  connector(alias: string): {
    call(params?: Record<string, unknown>): Promise<unknown>;
  };
  // 调用已绑定已发布子剧本的受控入口（最大调用深度 12 层）
  playbook(alias: string): {
    call(input?: Record<string, unknown>): Promise<unknown>;
  };
  // 调用已绑定租户 chat 模型的受控入口（ref 为 "modelId@providerCode"）
  model(ref: string): {
    chat(request: {
      prompt?: string;
      system?: string;
      messages?: ReadonlyArray<{ role: "system" | "user" | "assistant"; content: string }>;
      temperature?: number;
      maxTokens?: number;
      outputSchema?: Record<string, unknown>;
    }): Promise<{
      text: string;
      object?: Record<string, unknown>;
      usage: { inputTokens: number; outputTokens: number; totalTokens: number };
    }>;
  };
}`;

export async function buildStreamMetadata(
  model: ModelRef,
  startedAt: number,
  usagePromise: PromiseLike<{
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  }>,
): Promise<PlaybookAiMessageMetadata> {
  const durationMs = Math.max(0, Date.now() - startedAt);
  try {
    const usage = await usagePromise;
    return {
      providerId: model.providerId,
      modelId: model.modelId,
      ...(typeof usage.inputTokens === "number"
        ? { inputTokens: usage.inputTokens }
        : {}),
      ...(typeof usage.outputTokens === "number"
        ? { outputTokens: usage.outputTokens }
        : {}),
      ...(typeof usage.totalTokens === "number"
        ? { totalTokens: usage.totalTokens }
        : {}),
      durationMs,
    };
  } catch {
    return {
      providerId: model.providerId,
      modelId: model.modelId,
      durationMs,
    };
  }
}

export function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:[a-zA-Z0-9_-]+)?\s*\n([\s\S]*?)\n```$/.exec(trimmed);
  if (match?.[1] !== undefined) {
    return match[1].trim();
  }
  return trimmed;
}

export function parseJsonObjectFromModel(raw: string, label: string): unknown {
  const cleaned = stripCodeFence(raw);
  try {
    return JSON.parse(cleaned);
  } catch {
    // Fall back to extracting the outermost JSON object if the model added prose
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
      } catch {
        // Fall through to AppError below
      }
    }
    throw new AppError(
      502,
      "AI_INVALID_RESPONSE",
      `模型返回的${label}不是合法 JSON，请重试`,
    );
  }
}

export function extractStreamErrorMessage(err: unknown): string {
  const statusCode =
    err && typeof err === "object" && "statusCode" in err
      ? Number((err as { statusCode?: unknown }).statusCode)
      : undefined;
  const responseBody =
    err && typeof err === "object" && "responseBody" in err
      ? String((err as { responseBody?: unknown }).responseBody ?? "")
      : "";
  const rawMessage =
    err instanceof Error && err.message
      ? err.message
      : err && typeof err === "object" && "message" in err
        ? String((err as { message?: unknown }).message ?? "")
        : "";
  const combined = `${rawMessage} ${responseBody}`.toLowerCase();

  if (
    statusCode === 429 ||
    combined.includes("too_many_requests") ||
    combined.includes("rate limit") ||
    combined.includes("quota") ||
    combined.includes("insufficient_quota")
  ) {
    return "模型调用达到限流或配额上限（HTTP 429），请稍后重试、切换其他模型，或前往供应商控制台检查额度与计费。";
  }
  if (
    statusCode === 401 ||
    combined.includes("unauthorized") ||
    combined.includes("invalid api key") ||
    combined.includes("invalid_api_key") ||
    combined.includes("authentication")
  ) {
    return "模型 API Key 无效或已过期（HTTP 401），请前往「模型供应商」检查密钥配置。";
  }
  if (
    statusCode === 404 ||
    combined.includes("model not found") ||
    combined.includes("does not exist")
  ) {
    return "未找到该模型（HTTP 404），请确认模型 ID 是否正确或已在供应商侧启用。";
  }
  if (
    combined.includes("runner_unavailable") ||
    combined.includes("econnrefused")
  ) {
    return "无法连接运行沙箱服务（默认 http://127.0.0.1:4100），请确认 @pc/runtime 已启动。";
  }
  if (combined.includes("timeout") || combined.includes("etimedout")) {
    return "模型或服务请求超时，请检查网络连接或稍后重试。";
  }

  if (rawMessage.trim()) return rawMessage.trim();
  return "模型调用失败，请检查模型配置或余额";
}

export function estimateTokens(text: string): number {
  // Rough cross-language estimate (~3 chars/token for mixed Chinese + code)
  return Math.ceil(text.length / 3);
}

export function buildConversationMessages(
  history: readonly PlaybookConversationTurn[] | undefined,
  currentPrompt: string,
  summary?: string | null,
): ModelMessage[] {
  const messages: ModelMessage[] = [];
  if (summary?.trim()) {
    messages.push({
      role: "system",
      content: `以下是此前较早对话的滚动摘要（前情提要），请结合当前最新文档快照与后续对话继续协助用户：\n\n${summary.trim()}`,
    });
  }
  const turns = history ?? [];
  for (const turn of turns) {
    messages.push({ role: turn.role, content: turn.content });
  }
  messages.push({ role: "user", content: currentPrompt });
  return messages;
}

export interface SearchReplaceEdit {
  readonly search: string;
  readonly replace: string;
}

export type ApplySearchReplaceResult =
  | {
      readonly ok: true;
      readonly content: string;
      readonly appliedCount: number;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly failedIndex: number;
    };

/**
 * Applies a batch of exact search/replace edits atomically against `source`.
 * Normalizes CRLF to LF and requires every `search` snippet to match exactly once
 * so ambiguous or stale patches fail loudly instead of corrupting the document.
 */
export function applySearchReplaceEdits(
  source: string,
  edits: readonly SearchReplaceEdit[],
): ApplySearchReplaceResult {
  if (edits.length === 0) {
    return { ok: false, error: "edits 不能为空", failedIndex: -1 };
  }
  let working = source.replace(/\r\n/g, "\n");
  for (let i = 0; i < edits.length; i += 1) {
    const edit = edits[i];
    if (!edit) continue;
    const search = edit.search.replace(/\r\n/g, "\n");
    const replace = edit.replace.replace(/\r\n/g, "\n");
    if (!search) {
      return {
        ok: false,
        error: `第 ${i + 1} 条 edit 的 search 不能为空`,
        failedIndex: i,
      };
    }
    const firstIdx = working.indexOf(search);
    if (firstIdx === -1) {
      return {
        ok: false,
        error: `第 ${i + 1} 条 edit 的 search 未在当前内容中找到，请确保逐字匹配（含缩进与换行）并重试`,
        failedIndex: i,
      };
    }
    const secondIdx = working.indexOf(search, firstIdx + 1);
    if (secondIdx !== -1) {
      return {
        ok: false,
        error: `第 ${i + 1} 条 edit 的 search 匹配到多处，请补充更多前后文确保唯一匹配后重试`,
        failedIndex: i,
      };
    }
    working =
      working.slice(0, firstIdx) +
      replace +
      working.slice(firstIdx + search.length);
  }
  return { ok: true, content: working, appliedCount: edits.length };
}
