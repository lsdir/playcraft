import { MAX_PLAYBOOK_CALL_DEPTH } from "@pc/shared";
import type { FastifyInstance } from "fastify";
import { AppError } from "../errors.ts";
import { verifyPlaybookCallbackToken } from "../playbook/callback-token.ts";
import type { PlaybookService } from "../playbook/service.ts";

export interface InternalPlaybookRoutesOptions {
  readonly playbookService: PlaybookService;
  readonly callbackSecret: string;
}

export function registerInternalPlaybookRoutes(
  app: FastifyInstance,
  options: InternalPlaybookRoutesOptions,
): void {
  const { playbookService, callbackSecret } = options;

  app.post<{
    Body: {
      alias?: string;
      input?: Record<string, unknown>;
    };
  }>("/api/internal/playbooks/invoke", async (request) => {
    const authHeader = request.headers.authorization;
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

    return playbookService.invokePlaybook(claims.tenantId, target.playbookId, {
      versionId: target.playbookVersionId,
      input:
        request.body?.input &&
        typeof request.body.input === "object" &&
        !Array.isArray(request.body.input)
          ? request.body.input
          : {},
      traceId: claims.traceId,
      parentExecutionId: claims.parentExecutionId,
      callDepth: nextDepth,
      actorUsername: claims.actorUsername ?? "",
      source: "api",
    });
  });
}
