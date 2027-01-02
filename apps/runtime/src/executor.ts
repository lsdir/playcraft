import { spawn } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { hostname, networkInterfaces, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALLOWED_NODE_BUILTINS,
  DEFAULT_PLAYBOOK_TIMEOUT_MS,
  DEFAULT_RUNTIME_MAX_TIMEOUT_MS,
  MAX_CONNECTOR_CALLS,
  MAX_PLAYBOOK_CALLS,
  type PlaybookExecutionErrorCode,
  type PlaybookExecutionLog,
  type PlaybookExecutionRequest,
  type PlaybookExecutionResult,
  type PlaybookExecutorInfo,
  type PlaybookModelChatRequest,
  type PlaybookModelChatResponse,
  type ResolvedPlaybookConnector,
  type ResolvedPlaybookDependency,
  type ResolvedPlaybookModel,
  redactSecretString,
  redactSecretValue,
} from "@pc/shared";
import { executeHttpConnector } from "./connector-executor.ts";

const RESULT_PREFIX = "__PC_RUNTIME_RESULT__:";
const RPC_PREFIX = "__PC_RUNTIME_RPC__:";
const DEFAULT_MEMORY_MB = 256;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_LINE_BUFFER_BYTES = 1024 * 1024;
const MAX_TRACE_SUMMARY_CHARS = 512;

export function resolveExecutorInfo(): PlaybookExecutorInfo {
  const host = hostname();
  const nets = networkInterfaces();
  let ip: string | undefined;
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === "IPv4" && !entry.internal) {
        ip = entry.address;
        break;
      }
    }
    if (ip) break;
  }
  return ip ? { hostname: host, ip } : { hostname: host };
}

export const EXECUTOR_INFO = resolveExecutorInfo();

function summarizeTracePayload(value: unknown, depth = 0): unknown {
  if (value === undefined || value === null) return value;
  if (depth >= 6) return "[TRUNCATED]";
  if (typeof value === "string") {
    return value.length > MAX_TRACE_SUMMARY_CHARS
      ? `${value.slice(0, MAX_TRACE_SUMMARY_CHARS)}…`
      : value;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const items = value
      .slice(0, 20)
      .map((item) => summarizeTracePayload(item, depth + 1));
    if (value.length > 20) {
      items.push(`[TRUNCATED ${value.length - 20} ITEMS]`);
    }
    return items;
  }
  if (typeof value === "object") {
    const result: Record<string, unknown> = {};
    let count = 0;
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (count >= 50) {
        result._truncatedKeys = true;
        break;
      }
      count += 1;
      result[key] = summarizeTracePayload(entry, depth + 1);
    }
    return result;
  }
  return String(value).slice(0, MAX_TRACE_SUMMARY_CHARS);
}

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const WORKER_ENTRY = join(CURRENT_DIR, "worker.ts");

interface WorkerResultPayload {
  ok: boolean;
  output: Record<string, unknown> | null;
  logs: PlaybookExecutionLog[];
  error?: {
    code: PlaybookExecutionErrorCode;
    message: string;
    stack?: string;
  };
}

function parseWorkerResult(stdout: string): WorkerResultPayload | null {
  const lines = stdout.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]?.trim() ?? "";
    if (!line.startsWith(RESULT_PREFIX)) continue;
    const jsonText = line.slice(RESULT_PREFIX.length);
    try {
      return JSON.parse(jsonText) as WorkerResultPayload;
    } catch {
      return null;
    }
  }
  return null;
}

export interface ExecutePlaybookOptions {
  readonly maxTimeoutMs?: number;
}

/**
 * Executes a single Playbook invocation inside a short-lived, restricted
 * Node.js 24 child process with cleared environment, fs read scoped to the
 * invocation temp directory, memory cap, and hard timeout SIGKILL.
 */
export async function executePlaybookIsolated(
  request: PlaybookExecutionRequest,
  abortSignal?: AbortSignal,
  options: ExecutePlaybookOptions = {},
): Promise<PlaybookExecutionResult> {
  const started = Date.now();
  const maxTimeoutMs = Math.max(
    1_000,
    Math.trunc(options.maxTimeoutMs ?? DEFAULT_RUNTIME_MAX_TIMEOUT_MS),
  );
  const timeoutMs = Math.max(
    100,
    Math.min(
      maxTimeoutMs,
      Math.trunc(request.timeoutMs || DEFAULT_PLAYBOOK_TIMEOUT_MS),
    ),
  );
  const memoryMb = Math.max(
    64,
    Math.min(1024, Math.trunc(request.memoryLimitMb || DEFAULT_MEMORY_MB)),
  );

  if (abortSignal?.aborted) {
    return {
      invocationId: request.invocationId,
      ok: false,
      output: null,
      logs: [],
      executor: EXECUTOR_INFO,
      durationMs: 0,
      error: { code: "ABORTED", message: "执行已取消" },
    };
  }

  const rawWorkDir = await mkdtemp(join(tmpdir(), "pc-pb-"));
  const workDir = await realpath(rawWorkDir);
  const runtimeDir = await realpath(CURRENT_DIR);
  const modulePath = join(workDir, "playbook.ts");

  try {
    await writeFile(modulePath, request.sourceCode, "utf8");

    const result = await new Promise<PlaybookExecutionResult>((resolve) => {
      let stdout = "";
      let stdoutLineBuffer = "";
      let stderr = "";
      let stdoutBytes = 0;
      let finished = false;
      let timedOut = false;
      let aborted = false;
      let connectorCallCount = 0;
      let playbookCallCount = 0;
      const connectorLogs: PlaybookExecutionLog[] = [];

      const connectorMap = new Map<string, ResolvedPlaybookConnector>();
      for (const c of request.resolvedConnectors ?? []) {
        connectorMap.set(c.alias, c);
      }
      const playbookMap = new Map<string, ResolvedPlaybookDependency>();
      for (const p of request.resolvedPlaybooks ?? []) {
        playbookMap.set(p.alias, p);
      }
      const modelMap = new Map<string, ResolvedPlaybookModel>();
      for (const m of request.resolvedModels ?? []) {
        modelMap.set(m.alias, m);
      }

      const child = spawn(
        process.execPath,
        [
          "--permission",
          `--allow-fs-read=${workDir}`,
          `--allow-fs-read=${runtimeDir}`,
          `--max-old-space-size=${memoryMb}`,
          WORKER_ENTRY,
        ],
        {
          cwd: workDir,
          // Never inherit host secrets (DATABASE_URL, encryption keys, API keys)
          env: {},
          stdio: ["pipe", "pipe", "pipe"],
        },
      );

      // Absorb broken-pipe writes if the child exits or is SIGKILLed while an
      // async RPC callback is still resolving, so EPIPE never crashes the node.
      child.stdin.on("error", () => {
        // Ignored — child is already exiting
      });

      const callbackAbortController = new AbortController();
      let capturedResultLine = "";

      const secretValues = (request.secretValues ?? [])
        .filter((s): s is string => typeof s === "string" && s.length >= 4)
        .sort((a, b) => b.length - a.length);
      const redactResult = (
        res: PlaybookExecutionResult,
      ): PlaybookExecutionResult => {
        if (secretValues.length === 0) return res;
        return {
          ...res,
          output: redactSecretValue(res.output, secretValues),
          logs: res.logs.map((entry) => ({
            ...entry,
            message: redactSecretString(entry.message, secretValues),
            ...(entry.data !== undefined
              ? { data: redactSecretValue(entry.data, secretValues) }
              : {}),
          })),
          ...(res.error
            ? {
                error: {
                  ...res.error,
                  message: redactSecretString(res.error.message, secretValues),
                  ...(res.error.stack
                    ? {
                        stack: redactSecretString(
                          res.error.stack,
                          secretValues,
                        ),
                      }
                    : {}),
                },
              }
            : {}),
        };
      };

      const finish = (res: PlaybookExecutionResult) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        callbackAbortController.abort();
        abortSignal?.removeEventListener("abort", onAbort);
        resolve(redactResult(res));
      };

      const killChild = () => {
        callbackAbortController.abort();
        try {
          child.kill("SIGKILL");
        } catch {
          // Process may have already exited
        }
      };

      const timer = setTimeout(() => {
        timedOut = true;
        killChild();
      }, timeoutMs);

      const onAbort = () => {
        aborted = true;
        killChild();
      };
      abortSignal?.addEventListener("abort", onAbort, { once: true });

      const sendRpcResponse = (
        payload: {
          id: string;
          ok: boolean;
          body?: unknown;
          error?: string;
        },
        type:
          | "connector_result"
          | "playbook_result"
          | "model_result" = "connector_result",
      ) => {
        if (finished || child.stdin.destroyed || !child.stdin.writable) return;
        child.stdin.write(`${JSON.stringify({ type, ...payload })}\n`);
      };

      const postControlPlaneCallback = async <
        T extends {
          ok?: boolean;
          error?: { code?: string; message?: string };
        },
      >(opts: {
        id: string;
        type: "model_result" | "playbook_result";
        url: string | undefined;
        urlField: string;
        unconfiguredError: string;
        label: string;
        alias: string;
        payload: Record<string, unknown>;
        defaultErrorMessage: string;
        extractSuccess: (
          resJson: T,
        ) => { ok: true; body: unknown; detail?: string } | { ok: false };
      }) => {
        const reply = (payload: {
          ok: boolean;
          body?: unknown;
          error?: string;
        }) => sendRpcResponse({ id: opts.id, ...payload }, opts.type);

        if (!opts.url || !request.callbackToken) {
          reply({ ok: false, error: opts.unconfiguredError });
          return;
        }

        const callStartedAt = Date.now();
        try {
          const parsedCallbackUrl = new URL(opts.url);
          if (
            parsedCallbackUrl.protocol !== "http:" &&
            parsedCallbackUrl.protocol !== "https:"
          ) {
            reply({
              ok: false,
              error: `Invalid ${opts.urlField} protocol`,
            });
            return;
          }
          const response = await fetch(parsedCallbackUrl.toString(), {
            method: "POST",
            redirect: "error",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${request.callbackToken}`,
            },
            body: JSON.stringify(opts.payload),
            signal: callbackAbortController.signal,
          });
          const resJson = (await response.json()) as T;
          const callDuration = Date.now() - callStartedAt;
          const outcome =
            response.ok && resJson.ok
              ? opts.extractSuccess(resJson)
              : { ok: false as const };
          if (!outcome.ok) {
            const errCode = resJson.error?.code ?? `HTTP_${response.status}`;
            const errMsg = resJson.error?.message ?? opts.defaultErrorMessage;
            connectorLogs.push({
              timestamp: new Date().toISOString(),
              level: "error",
              message: `调用${opts.label} ${opts.alias} 失败：${errCode}（${callDuration}ms）`,
            });
            reply({ ok: false, error: `${errCode}: ${errMsg}` });
            return;
          }
          const suffix = outcome.detail
            ? `${outcome.detail}, ${callDuration}ms`
            : `${callDuration}ms`;
          connectorLogs.push({
            timestamp: new Date().toISOString(),
            level: "info",
            message: `调用${opts.label} ${opts.alias} 成功（${suffix}）`,
          });
          reply({ ok: true, body: outcome.body });
        } catch (err) {
          const callDuration = Date.now() - callStartedAt;
          const errMsg = err instanceof Error ? err.message : String(err);
          connectorLogs.push({
            timestamp: new Date().toISOString(),
            level: "error",
            message: `调用${opts.label} ${opts.alias} 失败：${errMsg}（${callDuration}ms）`,
          });
          reply({ ok: false, error: errMsg });
        }
      };

      const handleModelRpc = async (
        id: string,
        alias: string,
        chatRequest: PlaybookModelChatRequest,
      ) => {
        if (!modelMap.has(alias)) {
          sendRpcResponse(
            {
              id,
              ok: false,
              error: `Model "${alias}" is not bound to this playbook`,
            },
            "model_result",
          );
          return;
        }
        await postControlPlaneCallback<{
          ok?: boolean;
          data?: PlaybookModelChatResponse;
          durationMs?: number;
          error?: { code?: string; message?: string };
        }>({
          id,
          type: "model_result",
          url: request.llmCallbackUrl,
          urlField: "llmCallbackUrl",
          unconfiguredError: "Model callback channel is not configured",
          label: "模型",
          alias,
          payload: { alias, request: chatRequest },
          defaultErrorMessage: "模型调用失败",
          extractSuccess: (resJson) => {
            if (!resJson.data) return { ok: false };
            const usage = resJson.data.usage;
            return {
              ok: true,
              body: resJson.data,
              detail: `in: ${usage.inputTokens}, out: ${usage.outputTokens}`,
            };
          },
        });
      };

      const handlePlaybookRpc = async (
        id: string,
        alias: string,
        input: Record<string, unknown>,
      ) => {
        playbookCallCount += 1;
        if (playbookCallCount > MAX_PLAYBOOK_CALLS) {
          sendRpcResponse(
            {
              id,
              ok: false,
              error: `Exceeded max playbook calls per invocation (${MAX_PLAYBOOK_CALLS})`,
            },
            "playbook_result",
          );
          return;
        }
        if (!playbookMap.has(alias)) {
          sendRpcResponse(
            {
              id,
              ok: false,
              error: `Playbook "${alias}" is not bound to this playbook`,
            },
            "playbook_result",
          );
          return;
        }
        await postControlPlaneCallback<
          Partial<
            PlaybookExecutionResult & {
              error?: { code?: string; message?: string };
            }
          >
        >({
          id,
          type: "playbook_result",
          url: request.callbackUrl,
          urlField: "callbackUrl",
          unconfiguredError: "Playbook callback channel is not configured",
          label: "子剧本",
          alias,
          payload: { alias, input },
          defaultErrorMessage: "子剧本调用失败",
          extractSuccess: (resJson) => ({
            ok: true,
            body: resJson.output ?? {},
          }),
        });
      };

      const handleRpcLine = async (jsonText: string) => {
        let req: {
          kind?: "connector" | "playbook" | "model";
          id?: string;
          alias?: string;
          params?: Record<string, unknown>;
          input?: Record<string, unknown>;
          request?: PlaybookModelChatRequest;
        };
        try {
          req = JSON.parse(jsonText) as typeof req;
        } catch {
          return;
        }
        if (!req.id || !req.alias) return;

        if (req.kind === "model") {
          const safeReq =
            req.request &&
            typeof req.request === "object" &&
            !Array.isArray(req.request)
              ? req.request
              : {};
          await handleModelRpc(req.id, req.alias, safeReq);
          return;
        }

        if (req.kind === "playbook") {
          const safeInput =
            req.input &&
            typeof req.input === "object" &&
            !Array.isArray(req.input)
              ? req.input
              : {};
          await handlePlaybookRpc(req.id, req.alias, safeInput);
          return;
        }

        connectorCallCount += 1;
        if (connectorCallCount > MAX_CONNECTOR_CALLS) {
          sendRpcResponse({
            id: req.id,
            ok: false,
            error: `Exceeded max connector calls per invocation (${MAX_CONNECTOR_CALLS})`,
          });
          return;
        }

        const bound = connectorMap.get(req.alias);
        if (!bound) {
          sendRpcResponse({
            id: req.id,
            ok: false,
            error: `Connector "${req.alias}" is not bound to this playbook`,
          });
          return;
        }

        const safeParams =
          req.params && typeof req.params === "object" ? req.params : {};
        const execRes = await executeHttpConnector(
          {
            config: bound.config,
            params: safeParams,
          },
          callbackAbortController.signal,
        );
        connectorLogs.push({
          timestamp: new Date().toISOString(),
          level: execRes.ok ? "info" : "error",
          message: execRes.ok
            ? `调用连接器 ${req.alias} 成功（${String(execRes.status ?? 200)}，${execRes.durationMs}ms）`
            : `调用连接器 ${req.alias} 失败：${execRes.message ?? `HTTP ${String(execRes.status ?? "ERR")}`}`,
          data: {
            params: summarizeTracePayload(safeParams),
            ...(execRes.ok
              ? { response: summarizeTracePayload(execRes.body) }
              : {}),
          },
        });
        if (execRes.ok) {
          sendRpcResponse({ id: req.id, ok: true, body: execRes.body });
        } else {
          sendRpcResponse({
            id: req.id,
            ok: false,
            error:
              execRes.message ??
              `Connector "${req.alias}" failed with status ${String(execRes.status)}`,
          });
        }
      };

      child.stdout.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        stdoutBytes += chunk.length;
        if (stdoutBytes <= MAX_OUTPUT_BYTES) {
          stdout += text;
        }
        if (stdoutLineBuffer.length + text.length <= MAX_LINE_BUFFER_BYTES) {
          stdoutLineBuffer += text;
        } else {
          stdoutLineBuffer = "";
          killChild();
          return;
        }
        let newlineIdx = stdoutLineBuffer.indexOf("\n");
        while (newlineIdx !== -1) {
          const line = stdoutLineBuffer.slice(0, newlineIdx).trim();
          stdoutLineBuffer = stdoutLineBuffer.slice(newlineIdx + 1);
          if (line.startsWith(RPC_PREFIX)) {
            void handleRpcLine(line.slice(RPC_PREFIX.length));
          } else if (line.startsWith(RESULT_PREFIX)) {
            capturedResultLine = line;
          }
          newlineIdx = stdoutLineBuffer.indexOf("\n");
        }
      });

      child.stderr.on("data", (chunk: Buffer) => {
        if (stderr.length < 16_384) {
          stderr += chunk.toString("utf8");
        }
      });

      child.on("error", (err) => {
        finish({
          invocationId: request.invocationId,
          ok: false,
          output: null,
          logs: connectorLogs,
          executor: EXECUTOR_INFO,
          durationMs: Math.max(0, Date.now() - started),
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: err.message,
          },
        });
      });

      child.on("close", (code, signal) => {
        const durationMs = Math.max(0, Date.now() - started);

        if (aborted) {
          finish({
            invocationId: request.invocationId,
            ok: false,
            output: null,
            logs: connectorLogs,
            executor: EXECUTOR_INFO,
            durationMs,
            error: { code: "ABORTED", message: "执行已取消" },
          });
          return;
        }

        if (timedOut) {
          finish({
            invocationId: request.invocationId,
            ok: false,
            output: null,
            logs: connectorLogs,
            executor: EXECUTOR_INFO,
            durationMs,
            error: {
              code: "TIMEOUT",
              message: `执行超过最大时限（${timeoutMs}ms），已强制终止`,
            },
          });
          return;
        }

        const parsed = parseWorkerResult(capturedResultLine || stdout);
        if (parsed) {
          const workerLogs = Array.isArray(parsed.logs)
            ? parsed.logs.filter(
                (entry): entry is PlaybookExecutionLog =>
                  Boolean(entry) &&
                  typeof entry === "object" &&
                  typeof entry.timestamp === "string" &&
                  typeof entry.message === "string" &&
                  (entry.level === "info" ||
                    entry.level === "warn" ||
                    entry.level === "error"),
              )
            : [];
          finish({
            invocationId: request.invocationId,
            ok: parsed.ok,
            output: parsed.output,
            logs: [...connectorLogs, ...workerLogs].sort((a, b) =>
              a.timestamp.localeCompare(b.timestamp),
            ),
            executor: EXECUTOR_INFO,
            durationMs,
            ...(parsed.error ? { error: parsed.error } : {}),
          });
          return;
        }

        const isOom =
          signal === "SIGABRT" ||
          /heap out of memory|Allocation failed/i.test(stderr);
        finish({
          invocationId: request.invocationId,
          ok: false,
          output: null,
          logs: connectorLogs,
          executor: EXECUTOR_INFO,
          durationMs,
          error: {
            code: isOom ? "OOM" : "RUNTIME_ERROR",
            message: isOom
              ? `执行超出内存限制（${memoryMb}MB）`
              : stderr.trim() ||
                `运行子进程异常退出（code=${String(code)}, signal=${String(signal)}）`,
          },
        });
      });

      const workerPayload = {
        modulePath,
        tenantId: request.tenantId,
        invocationId: request.invocationId,
        input: request.input,
        variables: request.variables ?? {},
        secretValues: request.secretValues ?? [],
        allowedBuiltins: [...ALLOWED_NODE_BUILTINS],
      };
      child.stdin.write(
        `${JSON.stringify({ type: "init", payload: workerPayload })}\n`,
        "utf8",
      );
    });

    return result;
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {
      // Best-effort cleanup
    });
  }
}
