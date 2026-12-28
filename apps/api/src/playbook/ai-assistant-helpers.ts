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

export const PLAYBOOK_CONTEXT_CONTRACT = `interface PlaybookContext {
  readonly tenantId: string;
  readonly invocationId: string;
  readonly env: Readonly<Record<string, string>>;
  readonly signal: AbortSignal;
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
