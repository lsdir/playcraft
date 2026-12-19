import type { OperationLogOutcome } from "@pc/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { redactPayload } from "./redact.ts";
import type { OperationLogRepository } from "./repository.ts";

export interface AuditRouteConfig {
  readonly action: string;
  readonly saveRequest?: boolean;
  readonly saveResponse?: boolean;
  readonly redactRequest?: readonly string[];
  readonly redactResponse?: readonly string[];
}

interface CapturedAuditResponse {
  readonly errorCode: string;
  readonly responseBody: unknown | null;
}

declare module "fastify" {
  interface FastifyContextConfig {
    audit?: AuditRouteConfig;
  }

  interface FastifyRequest {
    auditResponseMeta?: CapturedAuditResponse;
  }
}

export function registerOperationLogHooks(
  app: FastifyInstance,
  repository: OperationLogRepository,
): void {
  app.decorateRequest("auditResponseMeta", undefined);

  app.addHook("onSend", async (request, reply, payload) => {
    const audit = request.routeOptions.config.audit;
    if (!audit) return payload;

    const parsed = parseJsonPayload(payload);
    const errorCode = reply.statusCode >= 400 ? extractErrorCode(parsed) : "";
    const responseBody = audit.saveResponse
      ? redactPayload(parsed, audit.redactResponse)
      : null;

    request.auditResponseMeta = { errorCode, responseBody };
    return payload;
  });

  app.addHook("onResponse", async (request, reply) => {
    const audit = request.routeOptions.config.audit;
    if (!audit) return;

    const statusCode = reply.statusCode;
    const outcome: OperationLogOutcome =
      statusCode < 400 ? "success" : "failure";
    const meta = request.auditResponseMeta;
    const userId = request.authUser?.id ?? null;
    const username =
      request.authUser?.username ||
      (audit.action === "auth.login"
        ? extractAttemptedUsername(request)
        : "") ||
      "";
    const rawPath = request.url.split("?")[0] ?? request.url;
    const userAgent =
      typeof request.headers["user-agent"] === "string"
        ? request.headers["user-agent"]
        : "";

    try {
      await repository.create({
        tenantId: request.tenantId ?? request.authUser?.tenantId ?? null,
        action: audit.action,
        userId,
        username: username.slice(0, 64),
        method: request.method.slice(0, 16),
        path: rawPath.slice(0, 512),
        statusCode,
        outcome,
        errorCode: (meta?.errorCode ?? "").slice(0, 64),
        durationMs: Math.max(0, Math.round(reply.elapsedTime)),
        ip: (request.ip ?? "").slice(0, 64),
        userAgent,
        requestBody: audit.saveRequest
          ? redactPayload(request.body, audit.redactRequest)
          : null,
        responseBody: audit.saveResponse ? (meta?.responseBody ?? null) : null,
      });
    } catch (error) {
      request.log.warn({ err: error }, "Failed to record operation log");
    }
  });
}

function parseJsonPayload(payload: unknown): unknown {
  if (typeof payload !== "string" || payload.length === 0) {
    return null;
  }
  try {
    return JSON.parse(payload) as unknown;
  } catch {
    return null;
  }
}

function extractErrorCode(parsed: unknown): string {
  if (!parsed || typeof parsed !== "object") return "";
  const err = (parsed as { error?: unknown }).error;
  if (!err || typeof err !== "object") return "";
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" ? code : "";
}

function extractAttemptedUsername(request: FastifyRequest): string {
  if (!request.body || typeof request.body !== "object") return "";
  const username = (request.body as { username?: unknown }).username;
  return typeof username === "string" ? username.trim() : "";
}
