import { randomUUID } from "node:crypto";
import type {
  AppCredentialLogOutcome,
  ExternalInvokePlaybookRequest,
  ExternalInvokePlaybookResponse,
} from "@pc/shared";
import type { FastifyInstance } from "fastify";
import { formatAppCredentialActor } from "../app-credential/key.ts";
import type { AppCredentialService } from "../app-credential/service.ts";
import { AppError } from "../errors.ts";
import type { PlaybookService } from "../playbook/service.ts";

export interface ExternalPlaybookRoutesOptions {
  readonly appCredentialService: AppCredentialService;
  readonly playbookService: PlaybookService;
  readonly maxTimeoutMs?: number;
}

const TRACE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const MIN_TIMEOUT_MS = 100;
const DEFAULT_EXTERNAL_MAX_TIMEOUT_MS = 120_000;

function resolveIncomingTraceId(raw: unknown): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (TRACE_ID_RE.test(trimmed)) return trimmed;
  }
  return randomUUID();
}

export function registerExternalPlaybookRoutes(
  app: FastifyInstance,
  options: ExternalPlaybookRoutesOptions,
): void {
  const { appCredentialService, playbookService } = options;
  const maxTimeoutMs = options.maxTimeoutMs ?? DEFAULT_EXTERNAL_MAX_TIMEOUT_MS;

  app.post<{
    Params: { code: string };
    Body: ExternalInvokePlaybookRequest;
  }>("/api/v1/playbooks/:code/invoke", async (request, reply) => {
    const startedAt = Date.now();
    const traceId = resolveIncomingTraceId(request.headers["x-trace-id"]);
    reply.header("x-trace-id", traceId);

    const auth = await appCredentialService.authenticateBearerHeader(
      request.headers.authorization,
    );
    const playbookCode = request.params.code.trim().slice(0, 64);
    const clientIp = (request.ip || "").slice(0, 64);
    const requestPath = (request.url.split("?")[0] ?? request.url).slice(
      0,
      512,
    );

    const logOutcome = async (
      statusCode: number,
      outcome: AppCredentialLogOutcome,
      errorCode: string,
      resolvedTraceId = traceId,
    ) => {
      await appCredentialService.recordCallLog({
        tenantId: auth.tenantId,
        credentialId: auth.id,
        credentialName: auth.name,
        method: request.method,
        path: requestPath,
        playbookCode,
        statusCode,
        outcome,
        errorCode,
        traceId: resolvedTraceId,
        ip: clientIp,
        durationMs: Math.max(0, Date.now() - startedAt),
      });
    };

    const rateDecision = await appCredentialService.consumeRateLimit(auth);
    if (rateDecision) {
      reply.header("X-RateLimit-Limit", String(rateDecision.limit));
      reply.header("X-RateLimit-Remaining", String(rateDecision.remaining));
      if (!rateDecision.allowed) {
        reply.header("Retry-After", String(rateDecision.retryAfterSeconds));
        await logOutcome(429, "rate_limited", "RATE_LIMITED");
        throw new AppError(429, "RATE_LIMITED", "请求过于频繁，请稍后再试");
      }
    }

    const body = request.body ?? {};
    if (body.version !== undefined) {
      if (
        typeof body.version !== "number" ||
        !Number.isInteger(body.version) ||
        body.version < 1
      ) {
        await logOutcome(400, "failed", "INVALID_VERSION");
        throw new AppError(400, "INVALID_VERSION", "version 必须为正整数");
      }
    }

    if (body.timeoutMs !== undefined) {
      if (
        typeof body.timeoutMs !== "number" ||
        !Number.isInteger(body.timeoutMs) ||
        body.timeoutMs < MIN_TIMEOUT_MS ||
        body.timeoutMs > maxTimeoutMs
      ) {
        await logOutcome(400, "failed", "INVALID_TIMEOUT_MS");
        throw new AppError(
          400,
          "INVALID_TIMEOUT_MS",
          `timeoutMs 必须为 ${MIN_TIMEOUT_MS} 至 ${maxTimeoutMs} 的整数`,
        );
      }
    }

    try {
      const result = await playbookService.invokePublishedPlaybookByCode(
        auth.tenantId,
        playbookCode,
        {
          input: body.input,
          version: body.version,
          timeoutMs: body.timeoutMs,
          traceId,
          actorUsername: formatAppCredentialActor(auth.name),
          allowedPlaybookIds: auth.playbookIds,
        },
      );
      const resolvedTraceId = result.traceId || traceId;
      reply.header("x-trace-id", resolvedTraceId);
      await logOutcome(
        200,
        result.ok ? "succeeded" : "failed",
        result.error?.code ?? "",
        resolvedTraceId,
      );
      const response: ExternalInvokePlaybookResponse = {
        invocationId: result.invocationId,
        traceId: resolvedTraceId,
        ok: result.ok,
        output: result.output,
        durationMs: result.durationMs,
        ...(result.error
          ? {
              error: {
                code: result.error.code,
                message: result.error.message,
              },
            }
          : {}),
      };
      return response;
    } catch (error) {
      if (error instanceof AppError) {
        const outcome: AppCredentialLogOutcome =
          error.statusCode === 403 ? "forbidden" : "failed";
        await logOutcome(error.statusCode, outcome, error.code);
      } else {
        await logOutcome(500, "failed", "INTERNAL_ERROR");
      }
      throw error;
    }
  });
}
