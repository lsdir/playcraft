import { spawn } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  PlaybookExecutionErrorCode,
  PlaybookExecutionLog,
  PlaybookExecutionRequest,
  PlaybookExecutionResult,
} from "@pc/shared";

const RESULT_PREFIX = "__PC_RUNTIME_RESULT__:";
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MEMORY_MB = 256;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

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
  const idx = stdout.lastIndexOf(RESULT_PREFIX);
  if (idx === -1) return null;
  const line = stdout.slice(idx + RESULT_PREFIX.length).trim();
  const firstNewline = line.indexOf("\n");
  const jsonText = firstNewline === -1 ? line : line.slice(0, firstNewline);
  try {
    return JSON.parse(jsonText) as WorkerResultPayload;
  } catch {
    return null;
  }
}

/**
 * Executes a single Playbook invocation inside a short-lived, restricted
 * Node.js 24 child process with cleared environment, fs read scoped to the
 * invocation temp directory, memory cap, and hard timeout SIGKILL.
 */
export async function executePlaybookIsolated(
  request: PlaybookExecutionRequest,
  abortSignal?: AbortSignal,
): Promise<PlaybookExecutionResult> {
  const started = Date.now();
  const timeoutMs = Math.max(
    100,
    Math.min(120_000, Math.trunc(request.timeoutMs || DEFAULT_TIMEOUT_MS)),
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
      let stderr = "";
      let stdoutBytes = 0;
      let finished = false;
      let timedOut = false;
      let aborted = false;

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

      const finish = (res: PlaybookExecutionResult) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        abortSignal?.removeEventListener("abort", onAbort);
        resolve(res);
      };

      const killChild = () => {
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

      child.stdout.on("data", (chunk: Buffer) => {
        stdoutBytes += chunk.length;
        if (stdoutBytes <= MAX_OUTPUT_BYTES) {
          stdout += chunk.toString("utf8");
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
          logs: [],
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
            logs: [],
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
            logs: [],
            durationMs,
            error: {
              code: "TIMEOUT",
              message: `执行超过最大时限（${timeoutMs}ms），已强制终止`,
            },
          });
          return;
        }

        const parsed = parseWorkerResult(stdout);
        if (parsed) {
          finish({
            invocationId: request.invocationId,
            ok: parsed.ok,
            output: parsed.output,
            logs: parsed.logs,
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
          logs: [],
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
        env: request.env ?? {},
      };
      child.stdin.end(JSON.stringify(workerPayload), "utf8");
    });

    return result;
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {
      // Best-effort cleanup
    });
  }
}
