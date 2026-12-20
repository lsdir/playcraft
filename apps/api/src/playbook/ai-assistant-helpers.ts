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
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === "object" && "message" in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim()) return msg.trim();
  }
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
