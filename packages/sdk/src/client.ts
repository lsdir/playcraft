import {
  type ExternalConfirmPlaybookStageRequest,
  type ExternalConnectorSummary,
  type ExternalCreateConnectorRequest,
  type ExternalCreatePlaybookRequest,
  type ExternalExecutionDetail,
  type ExternalExecutionItem,
  type ExternalModelOptionsResponse,
  type ExternalPlaybookDetail,
  type ExternalPlaybookDraft,
  type ExternalPlaybookSummary,
  type ExternalPublishPlaybookRequest,
  type ExternalSubmitExecutionRequest,
  type ExternalSubmitExecutionResponse,
  type ExternalTestPlaybookRequest,
  type ExternalTestPlaybookResponse,
  type ExternalUpdatePlaybookDraftRequest,
  type ExternalWhoamiResponse,
  type ListExternalExecutionsQuery,
  OAUTH_CLI_CLIENT_ID,
  type OAuthTokenResponse,
  type PaginatedResult,
  type PlaybookExecutionStatus,
  type PlaybookGateStage,
  isPlaybookExecutionTerminal,
} from "@pc/shared";
import { PlaycraftApiError, PlaycraftTimeoutError } from "./errors.js";

const DEFAULT_POLL_INTERVAL_MS = 1_000;

export interface PlaycraftClientOptions {
  readonly baseUrl: string;
  readonly apiKey?: string;
  readonly accessToken?: string;
  readonly refreshToken?: string;
  readonly clientId?: string;
  readonly onTokenRefresh?: (
    tokens: OAuthTokenResponse,
  ) => void | Promise<void>;
  readonly fetch?: typeof globalThis.fetch;
  readonly defaultHeaders?: Record<string, string>;
}

export interface RequestOptions {
  readonly signal?: AbortSignal;
}

export interface ListExternalPlaybooksQuery {
  readonly keyword?: string;
  readonly page?: number;
  readonly pageSize?: number;
}

export interface ListExternalConnectorsQuery {
  readonly keyword?: string;
  readonly type?: string;
  readonly page?: number;
  readonly pageSize?: number;
}

export interface ListExternalModelsQuery {
  readonly modelType?: string;
}

export interface SubmitExecutionOptions extends RequestOptions {
  readonly traceId?: string;
}

export interface WaitForExecutionOptions extends RequestOptions {
  readonly pollIntervalMs?: number;
  readonly timeoutMs?: number;
  readonly onProgress?: (execution: ExternalExecutionDetail) => void;
}

export type RunPlaybookOptions = ExternalSubmitExecutionRequest &
  SubmitExecutionOptions &
  WaitForExecutionOptions;

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("baseUrl is required");
  }
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("baseUrl must use http or https protocol");
  }
  return trimmed.replace(/\/+$/, "");
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason instanceof Error
        ? signal.reason
        : new DOMException("Aborted", "AbortError"),
    );
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        signal?.reason instanceof Error
          ? signal.reason
          : new DOMException("Aborted", "AbortError"),
      );
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function parseResponsePayload(response: Response): Promise<unknown> {
  if (response.status === 204) return undefined;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      return await response.json();
    } catch {
      return undefined;
    }
  }
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function buildApiError(
  response: Response,
  payload: unknown,
): PlaycraftApiError {
  const traceId = response.headers.get("x-trace-id") ?? undefined;
  if (payload && typeof payload === "object") {
    const root = payload as Record<string, unknown>;
    const obj =
      root.error && typeof root.error === "object"
        ? (root.error as Record<string, unknown>)
        : root;
    const code =
      typeof obj.code === "string" && obj.code
        ? obj.code
        : `HTTP_${response.status}`;
    const message =
      typeof obj.message === "string" && obj.message
        ? obj.message
        : response.statusText ||
          `Request failed with status ${response.status}`;
    return new PlaycraftApiError({
      status: response.status,
      code,
      message,
      traceId,
      details: payload,
    });
  }
  return new PlaycraftApiError({
    status: response.status,
    code: `HTTP_${response.status}`,
    message:
      typeof payload === "string" && payload
        ? payload
        : response.statusText ||
          `Request failed with status ${response.status}`,
    traceId,
  });
}

export class PlaycraftClient {
  readonly #baseUrl: string;
  readonly #apiKey?: string;
  readonly #clientId: string;
  readonly #onTokenRefresh?: (
    tokens: OAuthTokenResponse,
  ) => void | Promise<void>;
  readonly #fetch: typeof globalThis.fetch;
  readonly #defaultHeaders: Record<string, string>;
  #accessToken?: string;
  #refreshToken?: string;
  #refreshInFlight: Promise<string> | null = null;

  constructor(options: PlaycraftClientOptions) {
    this.#baseUrl = normalizeBaseUrl(options.baseUrl);
    this.#apiKey = options.apiKey?.trim() || undefined;
    this.#accessToken = options.accessToken?.trim() || undefined;
    this.#refreshToken = options.refreshToken?.trim() || undefined;
    this.#clientId = options.clientId?.trim() || OAUTH_CLI_CLIENT_ID;
    this.#onTokenRefresh = options.onTokenRefresh;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#defaultHeaders = { ...(options.defaultHeaders ?? {}) };

    if (!this.#apiKey && !this.#accessToken && !this.#refreshToken) {
      throw new Error(
        "PlaycraftClient requires apiKey, accessToken, or refreshToken",
      );
    }
  }

  get baseUrl(): string {
    return this.#baseUrl;
  }

  async whoami(options?: RequestOptions): Promise<ExternalWhoamiResponse> {
    return this.#request<ExternalWhoamiResponse>("GET", "/api/v1/whoami", {
      signal: options?.signal,
    });
  }

  async listConnectors(
    query?: ListExternalConnectorsQuery,
    options?: RequestOptions,
  ): Promise<PaginatedResult<ExternalConnectorSummary>> {
    const params = new URLSearchParams();
    if (query?.keyword) params.set("keyword", query.keyword);
    if (query?.type) params.set("type", query.type);
    if (query?.page !== undefined) params.set("page", String(query.page));
    if (query?.pageSize !== undefined) {
      params.set("pageSize", String(query.pageSize));
    }
    const qs = params.toString();
    const path = qs ? `/api/v1/connectors?${qs}` : "/api/v1/connectors";
    return this.#request<PaginatedResult<ExternalConnectorSummary>>(
      "GET",
      path,
      { signal: options?.signal },
    );
  }

  async createConnector(
    request: ExternalCreateConnectorRequest,
    options?: RequestOptions,
  ): Promise<ExternalConnectorSummary> {
    return this.#request<ExternalConnectorSummary>(
      "POST",
      "/api/v1/connectors",
      { body: request, signal: options?.signal },
    );
  }

  async listModelOptions(
    query?: ListExternalModelsQuery,
    options?: RequestOptions,
  ): Promise<ExternalModelOptionsResponse> {
    const params = new URLSearchParams();
    if (query?.modelType) params.set("modelType", query.modelType);
    const qs = params.toString();
    const path = qs ? `/api/v1/models?${qs}` : "/api/v1/models";
    return this.#request<ExternalModelOptionsResponse>("GET", path, {
      signal: options?.signal,
    });
  }

  async listPlaybooks(
    query?: ListExternalPlaybooksQuery,
    options?: RequestOptions,
  ): Promise<PaginatedResult<ExternalPlaybookSummary>> {
    const params = new URLSearchParams();
    if (query?.keyword) params.set("keyword", query.keyword);
    if (query?.page !== undefined) params.set("page", String(query.page));
    if (query?.pageSize !== undefined) {
      params.set("pageSize", String(query.pageSize));
    }
    const qs = params.toString();
    const path = qs ? `/api/v1/playbooks?${qs}` : "/api/v1/playbooks";
    return this.#request<PaginatedResult<ExternalPlaybookSummary>>(
      "GET",
      path,
      {
        signal: options?.signal,
      },
    );
  }

  async getPlaybook(
    code: string,
    options?: RequestOptions,
  ): Promise<ExternalPlaybookDetail> {
    return this.#request<ExternalPlaybookDetail>(
      "GET",
      `/api/v1/playbooks/${encodeURIComponent(code)}`,
      { signal: options?.signal },
    );
  }

  async createPlaybook(
    request: ExternalCreatePlaybookRequest,
    options?: RequestOptions,
  ): Promise<ExternalPlaybookDraft> {
    return this.#request<ExternalPlaybookDraft>("POST", "/api/v1/playbooks", {
      body: request,
      signal: options?.signal,
    });
  }

  async getPlaybookDraft(
    code: string,
    options?: RequestOptions,
  ): Promise<ExternalPlaybookDraft> {
    return this.#request<ExternalPlaybookDraft>(
      "GET",
      `/api/v1/playbooks/${encodeURIComponent(code)}/draft`,
      { signal: options?.signal },
    );
  }

  async updatePlaybookDraft(
    code: string,
    request: ExternalUpdatePlaybookDraftRequest,
    options?: RequestOptions,
  ): Promise<ExternalPlaybookDraft> {
    return this.#request<ExternalPlaybookDraft>(
      "PATCH",
      `/api/v1/playbooks/${encodeURIComponent(code)}/draft`,
      { body: request, signal: options?.signal },
    );
  }

  async confirmPlaybookStage(
    code: string,
    stage: Exclude<PlaybookGateStage, "test">,
    options?: RequestOptions,
  ): Promise<ExternalPlaybookDraft> {
    const body: ExternalConfirmPlaybookStageRequest = { stage };
    return this.#request<ExternalPlaybookDraft>(
      "POST",
      `/api/v1/playbooks/${encodeURIComponent(code)}/confirm`,
      { body, signal: options?.signal },
    );
  }

  async testPlaybook(
    code: string,
    request?: ExternalTestPlaybookRequest,
    options?: RequestOptions,
  ): Promise<ExternalTestPlaybookResponse> {
    return this.#request<ExternalTestPlaybookResponse>(
      "POST",
      `/api/v1/playbooks/${encodeURIComponent(code)}/test`,
      { body: request ?? {}, signal: options?.signal },
    );
  }

  async publishPlaybook(
    code: string,
    request: ExternalPublishPlaybookRequest = {},
    options?: RequestOptions,
  ): Promise<ExternalPlaybookDetail> {
    return this.#request<ExternalPlaybookDetail>(
      "POST",
      `/api/v1/playbooks/${encodeURIComponent(code)}/publish`,
      { body: request, signal: options?.signal },
    );
  }

  async listExecutions(
    query?: ListExternalExecutionsQuery,
    options?: RequestOptions,
  ): Promise<PaginatedResult<ExternalExecutionItem>> {
    const params = new URLSearchParams();
    if (query?.playbookCode) params.set("playbookCode", query.playbookCode);
    if (query?.traceId) params.set("traceId", query.traceId);
    if (query?.status) params.set("status", query.status);
    if (query?.source) params.set("source", query.source);
    if (query?.keyword) params.set("keyword", query.keyword);
    if (query?.from) params.set("from", query.from);
    if (query?.to) params.set("to", query.to);
    if (query?.page !== undefined) params.set("page", String(query.page));
    if (query?.pageSize !== undefined) {
      params.set("pageSize", String(query.pageSize));
    }
    const qs = params.toString();
    const path = qs ? `/api/v1/executions?${qs}` : "/api/v1/executions";
    return this.#request<PaginatedResult<ExternalExecutionItem>>("GET", path, {
      signal: options?.signal,
    });
  }

  async submitExecution(
    code: string,
    request: ExternalSubmitExecutionRequest = {},
    options?: SubmitExecutionOptions,
  ): Promise<ExternalSubmitExecutionResponse> {
    const extraHeaders: Record<string, string> = {};
    if (options?.traceId) {
      extraHeaders["x-trace-id"] = options.traceId;
    }
    return this.#request<ExternalSubmitExecutionResponse>(
      "POST",
      `/api/v1/playbooks/${encodeURIComponent(code)}/executions`,
      {
        body: request,
        headers: extraHeaders,
        signal: options?.signal,
      },
    );
  }

  async getExecution(
    executionId: string,
    options?: RequestOptions,
  ): Promise<ExternalExecutionDetail> {
    return this.#request<ExternalExecutionDetail>(
      "GET",
      `/api/v1/executions/${encodeURIComponent(executionId)}`,
      { signal: options?.signal },
    );
  }

  async cancelExecution(
    executionId: string,
    options?: RequestOptions,
  ): Promise<ExternalExecutionDetail> {
    return this.#request<ExternalExecutionDetail>(
      "POST",
      `/api/v1/executions/${encodeURIComponent(executionId)}/cancel`,
      { signal: options?.signal },
    );
  }

  async waitForExecution(
    executionId: string,
    options: WaitForExecutionOptions = {},
  ): Promise<ExternalExecutionDetail> {
    const pollIntervalMs = Math.max(
      50,
      options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    );
    const deadline =
      options.timeoutMs !== undefined ? Date.now() + options.timeoutMs : null;
    let lastStatus: PlaybookExecutionStatus | null = null;

    while (true) {
      const detail = await this.getExecution(executionId, {
        signal: options.signal,
      });
      if (detail.status !== lastStatus) {
        lastStatus = detail.status;
        options.onProgress?.(detail);
      }
      if (isPlaybookExecutionTerminal(detail.status)) {
        return detail;
      }

      if (deadline !== null) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          throw new PlaycraftTimeoutError(executionId, options.timeoutMs ?? 0);
        }
        await sleep(Math.min(pollIntervalMs, remaining), options.signal);
      } else {
        await sleep(pollIntervalMs, options.signal);
      }
    }
  }

  async runPlaybook(
    code: string,
    options: RunPlaybookOptions = {},
  ): Promise<ExternalExecutionDetail> {
    const accepted = await this.submitExecution(
      code,
      {
        input: options.input,
        version: options.version,
        timeoutMs: options.timeoutMs,
      },
      {
        traceId: options.traceId,
        signal: options.signal,
      },
    );
    return this.waitForExecution(accepted.executionId, {
      pollIntervalMs: options.pollIntervalMs,
      timeoutMs: options.timeoutMs,
      signal: options.signal,
      onProgress: options.onProgress,
    });
  }

  async revokeToken(token?: string, options?: RequestOptions): Promise<void> {
    const target = token ?? this.#refreshToken ?? this.#accessToken;
    if (!target) return;
    const response = await this.#fetch(`${this.#baseUrl}/api/oauth/revoke`, {
      method: "POST",
      headers: {
        ...this.#defaultHeaders,
        "content-type": "application/json",
      },
      body: JSON.stringify({ token: target }),
      signal: options?.signal,
    });
    if (!response.ok) {
      const payload = await parseResponsePayload(response);
      throw buildApiError(response, payload);
    }
  }

  async #getBearerToken(signal?: AbortSignal): Promise<string> {
    if (this.#apiKey) return this.#apiKey;
    if (this.#accessToken) return this.#accessToken;
    if (this.#refreshToken) {
      return this.#refreshAccessToken(signal);
    }
    throw new Error("No credentials available");
  }

  async #refreshAccessToken(signal?: AbortSignal): Promise<string> {
    if (this.#refreshInFlight) {
      return this.#refreshInFlight;
    }
    const refreshToken = this.#refreshToken;
    if (!refreshToken) {
      throw new Error("No refresh token available");
    }

    const promise = (async () => {
      const response = await this.#fetch(`${this.#baseUrl}/api/oauth/token`, {
        method: "POST",
        headers: {
          ...this.#defaultHeaders,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          grant_type: "refresh_token",
          client_id: this.#clientId,
          refresh_token: refreshToken,
        }),
        signal,
      });
      const payload = await parseResponsePayload(response);
      if (!response.ok) {
        throw buildApiError(response, payload);
      }
      const tokens = payload as OAuthTokenResponse;
      this.#accessToken = tokens.accessToken;
      this.#refreshToken = tokens.refreshToken;
      await this.#onTokenRefresh?.(tokens);
      return tokens.accessToken;
    })();

    this.#refreshInFlight = promise;
    try {
      return await promise;
    } finally {
      this.#refreshInFlight = null;
    }
  }

  async #request<T>(
    method: string,
    path: string,
    options: {
      body?: unknown;
      headers?: Record<string, string>;
      signal?: AbortSignal;
    } = {},
  ): Promise<T> {
    const attempt = async (token: string): Promise<Response> => {
      const headers: Record<string, string> = {
        ...this.#defaultHeaders,
        ...(options.headers ?? {}),
        authorization: `Bearer ${token}`,
      };
      let serializedBody: string | undefined;
      if (options.body !== undefined) {
        headers["content-type"] = "application/json";
        serializedBody = JSON.stringify(options.body);
      }
      return this.#fetch(`${this.#baseUrl}${path}`, {
        method,
        headers,
        body: serializedBody,
        signal: options.signal,
      });
    };

    const initialToken = await this.#getBearerToken(options.signal);
    let response = await attempt(initialToken);

    if (response.status === 401 && !this.#apiKey && this.#refreshToken) {
      const nextToken = await this.#refreshAccessToken(options.signal);
      response = await attempt(nextToken);
    }

    const payload = await parseResponsePayload(response);
    if (!response.ok) {
      throw buildApiError(response, payload);
    }
    return payload as T;
  }
}
