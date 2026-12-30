import {
  MAX_PLAYBOOK_CALL_DEPTH,
  type PlaybookModelChatRequest,
} from "@pc/shared";
import type { FastifyInstance } from "fastify";
import { AppError } from "../errors.ts";
import type { ModelService } from "../model/service.ts";
import {
  type PlaybookCallbackClaims,
  verifyPlaybookCallbackToken,
} from "../playbook/callback-token.ts";
import type { PlaybookService } from "../playbook/service.ts";

export interface InternalPlaybookRoutesOptions {
  readonly playbookService: PlaybookService;
  readonly modelService?: ModelService;
  readonly callbackSecret: string;
}

function requireCallbackClaims(
  authHeader: string | undefined,
  callbackSecret: string,
): PlaybookCallbackClaims {
  const token =
    typeof authHeader === "string" && authHeader.startsWith("Bearer ")
      ? authHeader.slice("Bearer ".length).trim()
      : "";
  const claims = token
    ? verifyPlaybookCallbackToken(token, callbackSecret)
    : null;
  if (!claims) {
    throw new AppError(401, "UNAUTHENTICATED", "无效或过期的内部回调令牌");
  }
  return claims;
}

const ALLOWED_MODEL_ROLES = new Set(["system", "user", "assistant"]);
const UNAVAILABLE_MODEL_ERROR_CODES = new Set([
  "MODEL_PROVIDER_NOT_FOUND",
  "MODEL_PROVIDER_DISABLED",
  "MODEL_NOT_FOUND",
  "MODEL_DISABLED",
  "UNSUPPORTED_MODEL_TYPE",
]);

type ValidatedModelMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

function parseModelChatRequest(chatReq: unknown): {
  prompt: string;
  messages: ValidatedModelMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  system?: string;
  outputSchema?: Record<string, unknown>;
} {
  if (!isPlainObject(chatReq)) {
    throw new AppError(400, "INVALID_INPUT", "缺少模型调用参数 request");
  }
  const hasPrompt =
    typeof chatReq.prompt === "string" && chatReq.prompt.trim().length > 0;
  const rawMessages = Array.isArray(chatReq.messages) ? chatReq.messages : [];
  if (!hasPrompt && rawMessages.length === 0) {
    throw new AppError(
      400,
      "INVALID_INPUT",
      "模型调用需提供 prompt 或非空 messages",
    );
  }
  const messages: ValidatedModelMessage[] = [];
  for (const msg of rawMessages) {
    if (
      !isPlainObject(msg) ||
      typeof msg.role !== "string" ||
      !ALLOWED_MODEL_ROLES.has(msg.role) ||
      typeof msg.content !== "string"
    ) {
      throw new AppError(
        400,
        "INVALID_INPUT",
        "messages 每项需包含有效的 role（system/user/assistant）和字符串 content",
      );
    }
    messages.push({
      role: msg.role as ValidatedModelMessage["role"],
      content: msg.content,
    });
  }
  return {
    prompt: typeof chatReq.prompt === "string" ? chatReq.prompt : "",
    messages,
    temperature:
      typeof chatReq.temperature === "number" &&
      Number.isFinite(chatReq.temperature)
        ? chatReq.temperature
        : undefined,
    maxOutputTokens:
      typeof chatReq.maxTokens === "number" &&
      Number.isFinite(chatReq.maxTokens) &&
      chatReq.maxTokens > 0
        ? Math.trunc(chatReq.maxTokens)
        : undefined,
    system: typeof chatReq.system === "string" ? chatReq.system : undefined,
    outputSchema: isPlainObject(chatReq.outputSchema)
      ? chatReq.outputSchema
      : undefined,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function registerInternalPlaybookRoutes(
  app: FastifyInstance,
  options: InternalPlaybookRoutesOptions,
): void {
  const { playbookService, modelService, callbackSecret } = options;

  app.post<{
    Body: {
      alias?: string;
      input?: Record<string, unknown>;
    };
  }>("/api/internal/playbooks/invoke", async (request, reply) => {
    const claims = requireCallbackClaims(
      request.headers.authorization,
      callbackSecret,
    );

    const alias =
      typeof request.body?.alias === "string" ? request.body.alias.trim() : "";
    if (!alias) {
      throw new AppError(400, "INVALID_INPUT", "缺少子剧本别名 alias");
    }

    const target = claims.allowedPlaybooks.find((item) => item.alias === alias);
    if (!target) {
      return {
        invocationId: "",
        ok: false,
        output: null,
        logs: [],
        durationMs: 0,
        error: {
          code: "RUNTIME_ERROR" as const,
          message: `子剧本 "${alias}" 未在当前版本中绑定`,
        },
      };
    }

    const nextDepth = claims.callDepth + 1;
    if (nextDepth > MAX_PLAYBOOK_CALL_DEPTH) {
      return {
        invocationId: "",
        ok: false,
        output: null,
        logs: [],
        durationMs: 0,
        error: {
          code: "PLAYBOOK_MAX_DEPTH_EXCEEDED" as const,
          message: `子剧本调用深度超过最大限制（${MAX_PLAYBOOK_CALL_DEPTH} 层）`,
        },
      };
    }

    const abortController = new AbortController();
    const onClose = () => {
      if (!reply.raw.writableEnded) {
        abortController.abort();
      }
    };
    reply.raw.on("close", onClose);
    try {
      return await playbookService.invokePlaybook(
        claims.tenantId,
        target.playbookId,
        {
          versionId: target.playbookVersionId,
          input: isPlainObject(request.body?.input) ? request.body.input : {},
          traceId: claims.traceId,
          parentExecutionId: claims.parentExecutionId,
          callDepth: nextDepth,
          actorUsername: claims.actorUsername ?? "",
          source: "api",
          signal: abortController.signal,
        },
      );
    } finally {
      reply.raw.off("close", onClose);
    }
  });

  app.post<{
    Body: {
      alias?: string;
      request?: PlaybookModelChatRequest;
    };
  }>("/api/internal/playbooks/llm", async (request, reply) => {
    const claims = requireCallbackClaims(
      request.headers.authorization,
      callbackSecret,
    );

    const alias =
      typeof request.body?.alias === "string" ? request.body.alias.trim() : "";
    if (!alias) {
      throw new AppError(400, "INVALID_INPUT", "缺少模型标识 alias");
    }

    const target = (claims.allowedModels ?? []).find(
      (item) => item.alias === alias,
    );
    if (!target) {
      return {
        ok: false,
        error: {
          code: "MODEL_UNAVAILABLE" as const,
          message: `模型 "${alias}" 未在当前版本中绑定`,
        },
      };
    }

    if (!modelService) {
      return {
        ok: false,
        error: {
          code: "MODEL_UNAVAILABLE" as const,
          message: "控制面未启用模型服务",
        },
      };
    }

    const parsed = parseModelChatRequest(request.body?.request);
    const abortController = new AbortController();
    const onClose = () => {
      if (!reply.raw.writableEnded) {
        abortController.abort();
      }
    };
    reply.raw.on("close", onClose);

    const started = Date.now();
    try {
      const data = await modelService.chatForPlaybook(claims.tenantId, {
        providerId: target.providerId,
        modelId: target.modelId,
        prompt: parsed.prompt,
        messages: parsed.messages,
        system: parsed.system,
        temperature: parsed.temperature,
        maxOutputTokens: parsed.maxOutputTokens,
        outputSchema: parsed.outputSchema,
        abortSignal: abortController.signal,
      });

      return {
        ok: true,
        data,
        durationMs: Math.max(0, Date.now() - started),
      };
    } catch (error) {
      const durationMs = Math.max(0, Date.now() - started);
      if (
        error instanceof AppError &&
        UNAVAILABLE_MODEL_ERROR_CODES.has(error.code)
      ) {
        return {
          ok: false,
          durationMs,
          error: {
            code: "MODEL_UNAVAILABLE" as const,
            message: error.message,
          },
        };
      }
      request.log.warn(
        { err: error, alias, traceId: claims.traceId },
        "playbook llm callback failed",
      );
      return {
        ok: false,
        durationMs,
        error: {
          code: "MODEL_CALL_FAILED" as const,
          message: "模型调用失败，请检查模型配置或稍后重试",
        },
      };
    } finally {
      reply.raw.off("close", onClose);
    }
  });
}
