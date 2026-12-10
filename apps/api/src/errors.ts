import type { ApiErrorBody } from "@af/shared";
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function sendErrorHandler(
  error: FastifyError | AppError,
  request: FastifyRequest,
  reply: FastifyReply,
): void {
  if (error instanceof AppError) {
    const body: ApiErrorBody = {
      error: { code: error.code, message: error.message },
    };
    void reply.status(error.statusCode).send(body);
    return;
  }

  if (error.code === "FST_REQ_FILE_TOO_LARGE") {
    const body: ApiErrorBody = {
      error: {
        code: "FILE_TOO_LARGE",
        message: "上传文件大小不能超过 2MB",
      },
    };
    void reply.status(413).send(body);
    return;
  }

  if ("validation" in error && error.validation) {
    const body: ApiErrorBody = {
      error: {
        code: "VALIDATION_ERROR",
        message: error.message,
      },
    };
    void reply.status(400).send(body);
    return;
  }

  const pgCode = extractPgErrorCode(error);
  if (pgCode === "22P02") {
    const body: ApiErrorBody = {
      error: { code: "INVALID_ID", message: "非法的资源标识格式" },
    };
    void reply.status(400).send(body);
    return;
  }
  if (pgCode === "23505") {
    const body: ApiErrorBody = {
      error: { code: "CONFLICT", message: "资源已存在，请检查唯一字段" },
    };
    void reply.status(409).send(body);
    return;
  }

  request.log.error(error);
  const body: ApiErrorBody = {
    error: {
      code: "INTERNAL_ERROR",
      message: "Internal server error",
    },
  };
  void reply.status(500).send(body);
}

function extractPgErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const direct = (error as { code?: unknown }).code;
  if (typeof direct === "string" && /^\d{5}$|^[0-9A-Z]{5}$/.test(direct)) {
    return direct;
  }
  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === "string") return causeCode;
  }
  return undefined;
}
