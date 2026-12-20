import { pathToFileURL } from "node:url";
import { format } from "node:util";
import type {
  PlaybookExecutionContext,
  PlaybookExecutionLog,
  PlaybookLogLevel,
} from "@pc/shared";

const RESULT_PREFIX = "__PC_RUNTIME_RESULT__:";
const MAX_LOGS = 200;

interface WorkerPayload {
  modulePath: string;
  tenantId: string;
  invocationId: string;
  input: Record<string, unknown>;
  env: Record<string, string>;
}

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    process.stdin.on("end", () =>
      resolve(Buffer.concat(chunks).toString("utf8")),
    );
    process.stdin.on("error", reject);
  });
}

function emitResult(payload: {
  ok: boolean;
  output: Record<string, unknown> | null;
  logs: PlaybookExecutionLog[];
  error?: { code: string; message: string; stack?: string };
}): void {
  process.stdout.write(`\n${RESULT_PREFIX}${JSON.stringify(payload)}\n`);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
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

  let payload: WorkerPayload;
  try {
    payload = JSON.parse(await readStdin()) as WorkerPayload;
  } catch (err) {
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

  let mod: Record<string, unknown>;
  try {
    mod = (await import(pathToFileURL(payload.modulePath).href)) as Record<
      string,
      unknown
    >;
  } catch (err) {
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

  const ctx: PlaybookExecutionContext = {
    tenantId: payload.tenantId,
    invocationId: payload.invocationId,
    env: Object.freeze({ ...payload.env }),
    signal: new AbortController().signal,
    log: pushLog,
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
  }
}

void main();
