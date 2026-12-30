import type { FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "../errors.ts";
import { extractStreamErrorMessage } from "../playbook/ai-assistant-helpers.ts";

export interface SseContext {
  readonly signal: AbortSignal;
  writeEvent(event: string, data: unknown): void;
}

/**
 * Shared Server-Sent Events (SSE) handler for Fastify routes:
 * manages client-disconnect cancellation (`AbortController`), response headers,
 * safe writes guarded by `writableEnded`, uniform error event framing, and
 * listener cleanup.
 */
export async function runSseStream(
  request: FastifyRequest,
  reply: FastifyReply,
  handler: (ctx: SseContext) => Promise<void>,
): Promise<void> {
  const abortController = new AbortController();
  const onClose = () => {
    if (!reply.raw.writableEnded) {
      abortController.abort();
    }
  };
  request.raw.on("close", onClose);

  reply.raw.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });

  const writeEvent = (event: string, data: unknown) => {
    if (!reply.raw.writableEnded) {
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  try {
    await handler({ signal: abortController.signal, writeEvent });
  } catch (error) {
    if (!abortController.signal.aborted) {
      const message =
        error instanceof AppError
          ? error.message
          : extractStreamErrorMessage(error);
      const code = error instanceof AppError ? error.code : "INTERNAL_ERROR";
      writeEvent("error", { code, message });
    }
  } finally {
    request.raw.off("close", onClose);
    if (!reply.raw.writableEnded) {
      reply.raw.end();
    }
  }
}
