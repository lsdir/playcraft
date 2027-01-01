import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { format } from "node:util";
import {
  type PlaybookExecutionContext,
  type PlaybookExecutionLog,
  type PlaybookLogLevel,
  type PlaybookModelChatRequest,
  type PlaybookModelChatResponse,
  redactSecretString,
  redactSecretValue,
} from "@pc/shared";
import { installSandboxModuleHook } from "./sandbox-hook.ts";

const RESULT_PREFIX = "__PC_RUNTIME_RESULT__:";
const RPC_PREFIX = "__PC_RUNTIME_RPC__:";
const MAX_LOGS = 200;

interface WorkerPayload {
  modulePath: string;
  tenantId: string;
  invocationId: string;
  input: Record<string, unknown>;
  variables?: Record<string, Record<string, string>>;
  secretValues?: string[];
  allowedBuiltins?: string[];
}

interface ParentMessage {
  type: "init" | "connector_result" | "playbook_result" | "model_result";
  payload?: WorkerPayload;
  id?: string;
  ok?: boolean;
  body?: unknown;
  error?: string;
}

const rawStdoutWrite = process.stdout.write.bind(process.stdout);

let activeSecretValues: string[] = [];

function emitResult(payload: {
  ok: boolean;
  output: Record<string, unknown> | null;
  logs: PlaybookExecutionLog[];
  error?: { code: string; message: string; stack?: string };
}): void {
  const safePayload =
    activeSecretValues.length === 0
      ? payload
      : {
          ...payload,
          output: redactSecretValue(payload.output, activeSecretValues),
          logs: payload.logs.map((entry) => ({
            ...entry,
            message: redactSecretString(entry.message, activeSecretValues),
            ...(entry.data !== undefined
              ? { data: redactSecretValue(entry.data, activeSecretValues) }
              : {}),
          })),
          ...(payload.error
            ? {
                error: {
                  ...payload.error,
                  message: redactSecretString(
                    payload.error.message,
                    activeSecretValues,
                  ),
                  ...(payload.error.stack
                    ? {
                        stack: redactSecretString(
                          payload.error.stack,
                          activeSecretValues,
                        ),
                      }
                    : {}),
                },
              }
            : {}),
        };
  rawStdoutWrite(`\n${RESULT_PREFIX}${JSON.stringify(safePayload)}\n`);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function blockDirectNetworkApis(): void {
  const blocked = (name: string) => () => {
    throw new Error(
      `Direct network access via ${name} is disabled; use ctx.connector(alias).call(params)`,
    );
  };
  for (const name of ["fetch", "WebSocket", "XMLHttpRequest", "EventSource"]) {
    try {
      Object.defineProperty(globalThis, name, {
        value: blocked(name),
        writable: false,
        configurable: false,
      });
    } catch {
      // Ignore if global is non-configurable or absent in this Node build
    }
  }
  try {
    Object.defineProperty(process, "getBuiltinModule", {
      value: blocked("process.getBuiltinModule"),
      writable: false,
      configurable: false,
    });
  } catch {
    // Ignore if unavailable
  }
}

async function main(): Promise<void> {
  const logs: PlaybookExecutionLog[] = [];
  const pushLog = (
    level: PlaybookLogLevel,
    message: string,
    data?: unknown,
  ): void => {
    if (logs.length >= MAX_LOGS) return;
    logs.push({
      timestamp: new Date().toISOString(),
      level,
      message,
      ...(data !== undefined ? { data } : {}),
    });
  };

  // Capture user console output into structured execution logs so stdout stays clean
  console.log = (...args: unknown[]) => pushLog("info", format(...args));
  console.info = (...args: unknown[]) => pushLog("info", format(...args));
  console.warn = (...args: unknown[]) => pushLog("warn", format(...args));
  console.error = (...args: unknown[]) => pushLog("error", format(...args));

  const rl = createInterface({
    input: process.stdin,
    crlfDelay: Number.POSITIVE_INFINITY,
  });
  const pendingRpc = new Map<
    string,
    { resolve: (val: unknown) => void; reject: (err: Error) => void }
  >();
  let rpcSeq = 0;

  let resolveInit!: (payload: WorkerPayload) => void;
  let rejectInit!: (err: Error) => void;
  const initPromise = new Promise<WorkerPayload>((resolve, reject) => {
    resolveInit = resolve;
    rejectInit = reject;
  });

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg: ParentMessage;
    try {
      msg = JSON.parse(trimmed) as ParentMessage;
    } catch (err) {
      rejectInit(
        err instanceof Error ? err : new Error("Invalid worker message"),
      );
      return;
    }
    if (msg.type === "init" && msg.payload) {
      resolveInit(msg.payload);
      return;
    }
    if (
      (msg.type === "connector_result" ||
        msg.type === "playbook_result" ||
        msg.type === "model_result") &&
      msg.id
    ) {
      const pending = pendingRpc.get(msg.id);
      if (!pending) return;
      pendingRpc.delete(msg.id);
      if (msg.ok) {
        pending.resolve(msg.body);
      } else {
        const fallback =
          msg.type === "playbook_result"
            ? "Playbook call failed"
            : msg.type === "model_result"
              ? "Model call failed"
              : "Connector call failed";
        pending.reject(new Error(msg.error ?? fallback));
      }
    }
  });

  rl.on("close", () => {
    for (const pending of pendingRpc.values()) {
      pending.reject(new Error("Runtime RPC channel closed"));
    }
    pendingRpc.clear();
  });

  const callConnector = (
    alias: string,
    params: Record<string, unknown> = {},
  ): Promise<unknown> => {
    const normalizedAlias = String(alias ?? "").trim();
    if (!normalizedAlias) {
      return Promise.reject(new Error("Connector alias must not be empty"));
    }
    const id = `rpc-${++rpcSeq}`;
    return new Promise((resolve, reject) => {
      pendingRpc.set(id, { resolve, reject });
      rawStdoutWrite(
        `\n${RPC_PREFIX}${JSON.stringify({ kind: "connector", id, alias: normalizedAlias, params })}\n`,
      );
    });
  };

  const callPlaybook = (
    alias: string,
    input: Record<string, unknown> = {},
  ): Promise<unknown> => {
    const normalizedAlias = String(alias ?? "").trim();
    if (!normalizedAlias) {
      return Promise.reject(new Error("Playbook alias must not be empty"));
    }
    const id = `rpc-${++rpcSeq}`;
    return new Promise((resolve, reject) => {
      pendingRpc.set(id, { resolve, reject });
      rawStdoutWrite(
        `\n${RPC_PREFIX}${JSON.stringify({ kind: "playbook", id, alias: normalizedAlias, input })}\n`,
      );
    });
  };

  const callModelChat = (
    ref: string,
    request: PlaybookModelChatRequest,
  ): Promise<PlaybookModelChatResponse> => {
    const normalizedRef = String(ref ?? "").trim();
    if (!normalizedRef) {
      return Promise.reject(new Error("Model reference must not be empty"));
    }
    const id = `rpc-${++rpcSeq}`;
    return new Promise((resolve, reject) => {
      pendingRpc.set(id, {
        resolve: resolve as (val: unknown) => void,
        reject,
      });
      rawStdoutWrite(
        `\n${RPC_PREFIX}${JSON.stringify({ kind: "model", id, alias: normalizedRef, request })}\n`,
      );
    });
  };

  let payload: WorkerPayload;
  try {
    payload = await initPromise;
  } catch (err) {
    rl.close();
    emitResult({
      ok: false,
      output: null,
      logs,
      error: {
        code: "RUNTIME_ERROR",
        message: err instanceof Error ? err.message : "Invalid worker payload",
      },
    });
    process.exitCode = 1;
    return;
  }

  // Defense in depth: disable direct network APIs, lock down module resolution,
  // and prevent user code from writing forged control frames directly to stdout.
  blockDirectNetworkApis();
  const targetModuleUrl = pathToFileURL(payload.modulePath).href;
  installSandboxModuleHook(targetModuleUrl, payload.allowedBuiltins ?? []);
  try {
    Object.defineProperty(process.stdout, "write", {
      value: (chunk: unknown) => {
        const text =
          typeof chunk === "string"
            ? chunk
            : Buffer.isBuffer(chunk)
              ? chunk.toString("utf8")
              : String(chunk);
        const trimmed = text.replace(/\r?\n$/, "");
        if (trimmed) {
          pushLog("info", trimmed);
        }
        return true;
      },
      writable: false,
      configurable: false,
    });
  } catch {
    // Ignore if stdout.write is non-configurable
  }

  let mod: Record<string, unknown>;
  try {
    mod = (await import(targetModuleUrl)) as Record<string, unknown>;
  } catch (err) {
    rl.close();
    const e = err instanceof Error ? err : new Error(String(err));
    emitResult({
      ok: false,
      output: null,
      logs,
      error: {
        code: "SYNTAX_ERROR",
        message: e.message,
        stack: e.stack,
      },
    });
    process.exitCode = 1;
    return;
  }

  const executeFn = mod.execute;
  if (typeof executeFn !== "function") {
    rl.close();
    emitResult({
      ok: false,
      output: null,
      logs,
      error: {
        code: "SYNTAX_ERROR",
        message: "Missing exported execute(input, ctx) function",
      },
    });
    process.exitCode = 1;
    return;
  }

  const frozenVariables: Record<string, Readonly<Record<string, string>>> = {};
  for (const [appCode, entries] of Object.entries(payload.variables ?? {})) {
    frozenVariables[appCode] = Object.freeze({ ...entries });
  }
  activeSecretValues = (payload.secretValues ?? [])
    .filter((s): s is string => typeof s === "string" && s.length >= 4)
    .sort((a, b) => b.length - a.length);

  const EMPTY_VARS: Readonly<Record<string, string>> = Object.freeze({});
  const hasOwn = (obj: object, key: string): boolean =>
    Object.prototype.hasOwnProperty.call(obj, key);

  const ctx: PlaybookExecutionContext = {
    tenantId: payload.tenantId,
    invocationId: payload.invocationId,
    variable: (appCode: string) => ({
      get: (key: string) => {
        if (!hasOwn(frozenVariables, appCode)) return undefined;
        const group = frozenVariables[appCode];
        return group && hasOwn(group, key) ? group[key] : undefined;
      },
      getAll: () =>
        hasOwn(frozenVariables, appCode)
          ? (frozenVariables[appCode] ?? EMPTY_VARS)
          : EMPTY_VARS,
    }),
    signal: new AbortController().signal,
    log: pushLog,
    connector: (alias: string) => ({
      call: (params?: Record<string, unknown>) => callConnector(alias, params),
    }),
    playbook: (alias: string) => ({
      call: (input?: Record<string, unknown>) => callPlaybook(alias, input),
    }),
    model: (ref: string) => ({
      chat: (request: PlaybookModelChatRequest) => callModelChat(ref, request),
    }),
  };

  try {
    const result = await executeFn(payload.input, ctx);
    if (!isPlainObject(result)) {
      emitResult({
        ok: false,
        output: null,
        logs,
        error: {
          code: "INVALID_OUTPUT",
          message: "execute() must return a JSON object",
        },
      });
      process.exitCode = 1;
      return;
    }

    emitResult({
      ok: true,
      output: result,
      logs,
    });
  } catch (err) {
    const e = err instanceof Error ? err : new Error(String(err));
    pushLog("error", e.message);
    emitResult({
      ok: false,
      output: null,
      logs,
      error: {
        code: "RUNTIME_ERROR",
        message: e.message,
        stack: e.stack,
      },
    });
    process.exitCode = 1;
  } finally {
    rl.close();
  }
}

void main();
