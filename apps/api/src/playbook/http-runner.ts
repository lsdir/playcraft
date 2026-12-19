import type {
  PlaybookExecutionRequest,
  PlaybookExecutionResult,
  PlaybookRunnerCapabilities,
  PlaybookRuntimeHealth,
} from "@pc/shared";
import type { PlaybookRunOptions, PlaybookRunner } from "./runner.ts";

export interface HttpRunnerOptions {
  readonly baseUrl: string;
  readonly authToken?: string;
}

/**
 * Remote HTTP runner that invokes a warm `playcraft-runtime` service
 * (standalone process, Docker Compose container, or K8s Service).
 * Requires no docker.sock access on the control plane.
 */
export class HttpPlaybookRunner implements PlaybookRunner {
  readonly capabilities: PlaybookRunnerCapabilities = {
    mode: "http",
    isolationLevel: "container",
    supportsNetworkPolicy: true,
    supportsHardMemoryLimit: true,
  };

  readonly #baseUrl: string;
  readonly #authToken: string;

  constructor(options: HttpRunnerOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.#authToken = (options.authToken ?? "").trim();
  }

  async healthCheck(): Promise<PlaybookRuntimeHealth> {
    try {
      const response = await fetch(`${this.#baseUrl}/health`, {
        method: "GET",
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) {
        return {
          ok: false,
          mode: "http",
          detail: `HTTP ${response.status}`,
        };
      }
      return (await response.json()) as PlaybookRuntimeHealth;
    } catch (err) {
      return {
        ok: false,
        mode: "http",
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async run(
    request: PlaybookExecutionRequest,
    options?: PlaybookRunOptions,
  ): Promise<PlaybookExecutionResult> {
    const started = Date.now();
    const timeoutMs = Math.max(
      1_000,
      Math.min(130_000, Math.trunc(request.timeoutMs || 30_000) + 5_000),
    );
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = options?.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.#authToken) {
      headers["x-runtime-token"] = this.#authToken;
    }

    try {
      const response = await fetch(`${this.#baseUrl}/invoke`, {
        method: "POST",
        headers,
        body: JSON.stringify(request),
        signal: combinedSignal,
      });
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        return {
          invocationId: request.invocationId,
          ok: false,
          output: null,
          logs: [],
          durationMs: Math.max(0, Date.now() - started),
          error: {
            code: "RUNNER_UNAVAILABLE",
            message: `运行时服务返回 HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}`,
          },
        };
      }
      return (await response.json()) as PlaybookExecutionResult;
    } catch (err) {
      const durationMs = Math.max(0, Date.now() - started);
      if (options?.signal?.aborted) {
        return {
          invocationId: request.invocationId,
          ok: false,
          output: null,
          logs: [],
          durationMs,
          error: { code: "ABORTED", message: "执行已取消" },
        };
      }
      if (timeoutSignal.aborted) {
        return {
          invocationId: request.invocationId,
          ok: false,
          output: null,
          logs: [],
          durationMs,
          error: { code: "TIMEOUT", message: "运行时服务调用超时" },
        };
      }
      return {
        invocationId: request.invocationId,
        ok: false,
        output: null,
        logs: [],
        durationMs,
        error: {
          code: "RUNNER_UNAVAILABLE",
          message: err instanceof Error ? err.message : "无法连接运行时服务",
        },
      };
    }
  }
}
