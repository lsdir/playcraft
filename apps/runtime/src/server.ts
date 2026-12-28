import { type Server, createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type {
  HttpConnectorConfig,
  PlaybookExecutionRequest,
  PlaybookRuntimeHealth,
} from "@pc/shared";
import { executeHttpConnector } from "./connector-executor.ts";
import { executePlaybookIsolated } from "./executor.ts";

const MAX_REQUEST_BYTES = 5 * 1024 * 1024;

export interface RuntimeServerOptions {
  readonly port?: number;
  readonly host?: string;
  readonly authToken?: string;
}

function sendJson(
  res: import("node:http").ServerResponse,
  statusCode: number,
  body: unknown,
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readJsonBody(
  req: import("node:http").IncomingMessage,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_REQUEST_BYTES) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

export function createRuntimeServer(
  options: RuntimeServerOptions = {},
): Server {
  const authToken = (options.authToken ?? "").trim();

  return createServer(async (req, res) => {
    const url = req.url ?? "/";

    if (req.method === "GET" && url === "/health") {
      const health: PlaybookRuntimeHealth = {
        ok: true,
        mode: "http",
        detail: `Node ${process.version}`,
      };
      sendJson(res, 200, health);
      return;
    }

    if (req.method === "POST" && url === "/invoke") {
      if (authToken) {
        const headerToken = String(req.headers["x-runtime-token"] ?? "").trim();
        if (headerToken !== authToken) {
          sendJson(res, 401, { error: "Unauthorized runtime request" });
          return;
        }
      }

      let body: PlaybookExecutionRequest;
      try {
        const raw = await readJsonBody(req);
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
          throw new Error("Request body must be a JSON object");
        }
        const candidate = raw as Partial<PlaybookExecutionRequest>;
        if (
          typeof candidate.invocationId !== "string" ||
          typeof candidate.tenantId !== "string" ||
          typeof candidate.sourceCode !== "string" ||
          !candidate.input ||
          typeof candidate.input !== "object" ||
          Array.isArray(candidate.input)
        ) {
          throw new Error(
            "Missing required fields: invocationId, tenantId, sourceCode, input",
          );
        }
        body = {
          invocationId: candidate.invocationId,
          tenantId: candidate.tenantId,
          sourceCode: candidate.sourceCode,
          input: candidate.input,
          timeoutMs:
            typeof candidate.timeoutMs === "number"
              ? candidate.timeoutMs
              : 30_000,
          ...(typeof candidate.memoryLimitMb === "number"
            ? { memoryLimitMb: candidate.memoryLimitMb }
            : {}),
          ...(candidate.env ? { env: candidate.env } : {}),
          ...(Array.isArray(candidate.resolvedConnectors)
            ? { resolvedConnectors: candidate.resolvedConnectors }
            : {}),
          ...(Array.isArray(candidate.resolvedPlaybooks)
            ? { resolvedPlaybooks: candidate.resolvedPlaybooks }
            : {}),
          ...(Array.isArray(candidate.resolvedModels)
            ? { resolvedModels: candidate.resolvedModels }
            : {}),
          ...(typeof candidate.traceId === "string"
            ? { traceId: candidate.traceId }
            : {}),
          ...(typeof candidate.parentExecutionId === "string"
            ? { parentExecutionId: candidate.parentExecutionId }
            : {}),
          ...(typeof candidate.callDepth === "number"
            ? { callDepth: candidate.callDepth }
            : {}),
          ...(typeof candidate.callbackUrl === "string"
            ? { callbackUrl: candidate.callbackUrl }
            : {}),
          ...(typeof candidate.llmCallbackUrl === "string"
            ? { llmCallbackUrl: candidate.llmCallbackUrl }
            : {}),
          ...(typeof candidate.callbackToken === "string"
            ? { callbackToken: candidate.callbackToken }
            : {}),
        };
      } catch (err) {
        sendJson(res, 400, {
          error: err instanceof Error ? err.message : "Bad request",
        });
        return;
      }

      const abortController = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      };
      req.on("close", onClose);

      try {
        const result = await executePlaybookIsolated(
          body,
          abortController.signal,
        );
        if (!res.writableEnded) {
          sendJson(res, 200, result);
        }
      } finally {
        req.off("close", onClose);
      }
      return;
    }

    if (req.method === "POST" && url === "/connector-test") {
      if (authToken) {
        const headerToken = String(req.headers["x-runtime-token"] ?? "").trim();
        if (headerToken !== authToken) {
          sendJson(res, 401, { error: "Unauthorized runtime request" });
          return;
        }
      }

      let body: {
        config: HttpConnectorConfig;
        params: Record<string, unknown>;
      };
      try {
        const raw = await readJsonBody(req);
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
          throw new Error("Request body must be a JSON object");
        }
        const candidate = raw as {
          config?: HttpConnectorConfig;
          params?: Record<string, unknown>;
        };
        if (!candidate.config || typeof candidate.config !== "object") {
          throw new Error("Missing required field: config");
        }
        body = {
          config: candidate.config,
          params:
            candidate.params && typeof candidate.params === "object"
              ? candidate.params
              : {},
        };
      } catch (err) {
        sendJson(res, 400, {
          error: err instanceof Error ? err.message : "Bad request",
        });
        return;
      }

      const abortController = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      };
      req.on("close", onClose);
      try {
        const result = await executeHttpConnector(body, abortController.signal);
        if (!res.writableEnded) {
          sendJson(res, 200, result);
        }
      } finally {
        req.off("close", onClose);
      }
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  });
}

// Start server directly when executed as the main module
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  const port = Number(process.env.PORT ?? 4100);
  const host = process.env.HOST ?? "0.0.0.0";
  const authToken = process.env.PLAYBOOK_RUNTIME_TOKEN ?? "";
  const server = createRuntimeServer({ port, host, authToken });
  server.listen(port, host, () => {
    process.stdout.write(
      `Playcraft runtime server listening on http://${host}:${port}\n`,
    );
  });
}
