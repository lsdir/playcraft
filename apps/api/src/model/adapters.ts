import { lookup } from "node:dns/promises";
import {
  type ModelMetadata,
  type ModelProtocol,
  type ModelType,
  type RemoteModelItem,
  isMetadataHostOrIp,
  isPrivateOrReservedIp,
} from "@pc/shared";
import { AppError } from "../errors.ts";

export interface ModelChatMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface AdapterChatRequest {
  readonly messages: readonly ModelChatMessage[];
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly responseFormat?: "text" | "json";
  readonly timeoutMs?: number;
}

export interface AdapterChatResult {
  readonly content: string;
  readonly usage?: {
    readonly promptTokens?: number;
    readonly completionTokens?: number;
    readonly totalTokens?: number;
  };
  readonly latencyMs: number;
}

export interface AdapterEmbedRequest {
  readonly input: string | readonly string[];
  readonly timeoutMs?: number;
}

export interface AdapterEmbedResult {
  readonly vectors: number[][];
  readonly latencyMs: number;
}

export interface ModelProtocolAdapter {
  listRemoteModels(
    protocol: ModelProtocol,
    baseUrl: string,
    apiKey: string,
    timeoutMs?: number,
  ): Promise<RemoteModelItem[]>;
  chat(
    protocol: ModelProtocol,
    baseUrl: string,
    apiKey: string,
    modelId: string,
    request: AdapterChatRequest,
  ): Promise<AdapterChatResult>;
  embed(
    protocol: ModelProtocol,
    baseUrl: string,
    apiKey: string,
    modelId: string,
    request: AdapterEmbedRequest,
  ): Promise<AdapterEmbedResult>;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

function shouldBlockPrivateModelHosts(): boolean {
  return (
    process.env.NODE_ENV === "production" &&
    process.env.ALLOW_PRIVATE_MODEL_HOSTS !== "true"
  );
}

export async function assertSafeModelUrl(rawUrl: string): Promise<void> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new AppError(
      400,
      "INVALID_BASE_URL",
      "接口地址仅支持 http 或 https 协议",
    );
  }
  if (isMetadataHostOrIp(parsed.hostname)) {
    throw new AppError(400, "INVALID_BASE_URL", "不允许访问云元数据服务地址");
  }
  const blockPrivate = shouldBlockPrivateModelHosts();
  const cleanHost = parsed.hostname.replace(/^\[|\]$/g, "");
  let records: Array<{ address: string }>;
  try {
    records = await lookup(cleanHost, { all: true });
  } catch {
    return;
  }
  for (const record of records) {
    if (
      isMetadataHostOrIp(record.address) ||
      (blockPrivate && isPrivateOrReservedIp(record.address))
    ) {
      throw new AppError(
        400,
        "INVALID_BASE_URL",
        "模型接口域名解析到受限内网或云元数据地址",
      );
    }
  }
}

/**
 * SSRF-hardened fetch wrapper injected into AI SDK providers and model adapter
 * calls: validates DNS-resolved IPs and disables HTTP redirects so a hostile
 * upstream cannot bounce the API control plane into metadata or internal hosts.
 */
export function createSsrfSafeModelFetch(
  baseFetch: typeof fetch = fetch,
): typeof fetch {
  return (async (input, init) => {
    const targetUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    await assertSafeModelUrl(targetUrl);
    return baseFetch(input, {
      ...init,
      redirect: "error",
    });
  }) as typeof fetch;
}

export function validateProviderBaseUrl(rawUrl: string): string {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed || trimmed.length > 512) {
    throw new AppError(400, "INVALID_BASE_URL", "请输入有效的接口地址");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AppError(400, "INVALID_BASE_URL", "接口地址格式不正确");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new AppError(
      400,
      "INVALID_BASE_URL",
      "接口地址仅支持 http 或 https 协议",
    );
  }

  if (parsed.username || parsed.password) {
    throw new AppError(
      400,
      "INVALID_BASE_URL",
      "接口地址不允许包含内嵌认证凭据",
    );
  }

  if (isMetadataHostOrIp(parsed.hostname)) {
    throw new AppError(400, "INVALID_BASE_URL", "不允许访问云元数据服务地址");
  }

  return trimmed.replace(/\/+$/, "");
}

export class FetchModelProtocolAdapter implements ModelProtocolAdapter {
  readonly #fetch: typeof fetch;

  constructor(fetchImpl?: typeof fetch) {
    this.#fetch = fetchImpl ?? createSsrfSafeModelFetch(fetch);
  }

  async listRemoteModels(
    protocol: ModelProtocol,
    baseUrl: string,
    apiKey: string,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  ): Promise<RemoteModelItem[]> {
    const cleanBase = validateProviderBaseUrl(baseUrl);
    switch (protocol) {
      case "openai":
        return this.#listOpenAiModels(cleanBase, apiKey, timeoutMs);
      case "anthropic":
        return this.#listAnthropicModels(cleanBase, apiKey, timeoutMs);
      case "gemini":
        return this.#listGeminiModels(cleanBase, apiKey, timeoutMs);
    }
  }

  async chat(
    protocol: ModelProtocol,
    baseUrl: string,
    apiKey: string,
    modelId: string,
    request: AdapterChatRequest,
  ): Promise<AdapterChatResult> {
    const cleanBase = validateProviderBaseUrl(baseUrl);
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const started = Date.now();

    switch (protocol) {
      case "openai":
        return this.#chatOpenAi(
          cleanBase,
          apiKey,
          modelId,
          request,
          timeoutMs,
          started,
        );
      case "anthropic":
        return this.#chatAnthropic(
          cleanBase,
          apiKey,
          modelId,
          request,
          timeoutMs,
          started,
        );
      case "gemini":
        return this.#chatGemini(
          cleanBase,
          apiKey,
          modelId,
          request,
          timeoutMs,
          started,
        );
    }
  }

  async embed(
    protocol: ModelProtocol,
    baseUrl: string,
    apiKey: string,
    modelId: string,
    request: AdapterEmbedRequest,
  ): Promise<AdapterEmbedResult> {
    const cleanBase = validateProviderBaseUrl(baseUrl);
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const started = Date.now();
    const inputs = Array.isArray(request.input)
      ? [...request.input]
      : [request.input];

    if (protocol === "openai") {
      const headers = buildProtocolHeaders("openai", apiKey, true);
      const json = (await this.#requestJson(
        `${cleanBase}/embeddings`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ model: modelId, input: inputs }),
        },
        timeoutMs,
      )) as {
        data?: Array<{ embedding?: number[] }>;
      };

      const vectors = (json.data ?? []).map((item) => item.embedding ?? []);
      return {
        vectors,
        latencyMs: Math.max(0, Date.now() - started),
      };
    }

    if (protocol === "gemini") {
      const headers = buildProtocolHeaders("gemini", apiKey, true);
      const urlBase = ensureVersionSuffix(cleanBase, "/v1beta");

      const vectors: number[][] = [];
      for (const text of inputs) {
        const json = (await this.#requestJson(
          `${urlBase}/models/${encodeURIComponent(modelId)}:embedContent`,
          {
            method: "POST",
            headers,
            body: JSON.stringify({
              content: { parts: [{ text }] },
            }),
          },
          timeoutMs,
        )) as {
          embedding?: { values?: number[] };
        };
        vectors.push(json.embedding?.values ?? []);
      }

      return {
        vectors,
        latencyMs: Math.max(0, Date.now() - started),
      };
    }

    throw new AppError(
      400,
      "UNSUPPORTED_MODEL_TYPE",
      "Anthropic 协议暂不支持向量模型调用",
    );
  }

  async #listOpenAiModels(
    cleanBase: string,
    apiKey: string,
    timeoutMs: number,
  ): Promise<RemoteModelItem[]> {
    const headers = buildProtocolHeaders("openai", apiKey, false);
    const json = await this.#requestJson(
      `${cleanBase}/models`,
      { method: "GET", headers },
      timeoutMs,
    );
    return collectRemoteModels(extractArrayField(json, "data"), (item) => {
      const id = asNonEmptyString(item.id);
      if (!id) return null;
      const displayName = asNonEmptyString(item.name) ?? id;
      return buildRemoteModelItem(id, displayName, extractOpenAiMetadata(item));
    });
  }

  async #listAnthropicModels(
    cleanBase: string,
    apiKey: string,
    timeoutMs: number,
  ): Promise<RemoteModelItem[]> {
    const headers = buildProtocolHeaders("anthropic", apiKey, false);
    const url = `${ensureVersionSuffix(cleanBase, "/v1")}/models`;
    const json = await this.#requestJson(
      url,
      { method: "GET", headers },
      timeoutMs,
    );
    return collectRemoteModels(extractArrayField(json, "data"), (item) => {
      const id = asNonEmptyString(item.id);
      if (!id) return null;
      const displayName = asNonEmptyString(item.display_name) ?? id;
      return buildRemoteModelItem(
        id,
        displayName,
        extractAnthropicMetadata(item),
      );
    });
  }

  async #listGeminiModels(
    cleanBase: string,
    apiKey: string,
    timeoutMs: number,
  ): Promise<RemoteModelItem[]> {
    const headers: Record<string, string> = {
      ...buildProtocolHeaders("gemini", apiKey, false),
      ...(apiKey.startsWith("AQ.") ? { "Api-Revision": "2026-05-20" } : {}),
    };
    const url = `${ensureVersionSuffix(cleanBase, "/v1beta")}/models`;
    const json = await this.#requestJson(
      url,
      { method: "GET", headers },
      timeoutMs,
    );
    return collectRemoteModels(extractArrayField(json, "models"), (item) => {
      const rawName = asNonEmptyString(item.name) ?? "";
      const id = rawName.replace(/^models\//, "");
      if (!id) return null;
      const displayName = asNonEmptyString(item.displayName) ?? id;
      const metadata = extractGeminiMetadata(item);
      const methods = metadata.supportedFeatures ?? [];
      const explicitType: ModelType | undefined =
        methods.includes("embedContent") && !methods.includes("generateContent")
          ? "embedding"
          : undefined;
      return buildRemoteModelItem(id, displayName, metadata, explicitType);
    });
  }

  async #chatOpenAi(
    cleanBase: string,
    apiKey: string,
    modelId: string,
    request: AdapterChatRequest,
    timeoutMs: number,
    started: number,
  ): Promise<AdapterChatResult> {
    const headers = buildProtocolHeaders("openai", apiKey, true);
    const body: Record<string, unknown> = {
      model: modelId,
      messages: request.messages,
    };
    if (request.temperature !== undefined) {
      body.temperature = request.temperature;
    }
    if (request.maxTokens !== undefined) {
      body.max_tokens = request.maxTokens;
    }
    if (request.responseFormat === "json") {
      body.response_format = { type: "json_object" };
    }

    const json = (await this.#requestJson(
      `${cleanBase}/chat/completions`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      },
      timeoutMs,
    )) as {
      choices?: Array<{ message?: { content?: unknown } }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      };
    };

    const content = extractOpenAiContent(json.choices?.[0]?.message?.content);
    return {
      content,
      usage: json.usage
        ? {
            promptTokens: json.usage.prompt_tokens,
            completionTokens: json.usage.completion_tokens,
            totalTokens: json.usage.total_tokens,
          }
        : undefined,
      latencyMs: Math.max(0, Date.now() - started),
    };
  }

  async #chatAnthropic(
    cleanBase: string,
    apiKey: string,
    modelId: string,
    request: AdapterChatRequest,
    timeoutMs: number,
    started: number,
  ): Promise<AdapterChatResult> {
    const headers = buildProtocolHeaders("anthropic", apiKey, true);
    const { systemText, conversation } = splitSystemMessages(request.messages);

    const body: Record<string, unknown> = {
      model: modelId,
      max_tokens: request.maxTokens ?? 1024,
      messages: conversation.map((m) => ({ role: m.role, content: m.content })),
    };
    if (systemText) body.system = systemText;
    if (request.temperature !== undefined) {
      body.temperature = request.temperature;
    }

    const url = `${ensureVersionSuffix(cleanBase, "/v1")}/messages`;
    const json = (await this.#requestJson(
      url,
      {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      },
      timeoutMs,
    )) as {
      content?: Array<{ type?: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };

    const content = (json.content ?? [])
      .filter((part) => part.type === "text" && typeof part.text === "string")
      .map((part) => part.text ?? "")
      .join("");

    const promptTokens = json.usage?.input_tokens;
    const completionTokens = json.usage?.output_tokens;
    return {
      content,
      usage: json.usage
        ? {
            promptTokens,
            completionTokens,
            totalTokens:
              promptTokens !== undefined && completionTokens !== undefined
                ? promptTokens + completionTokens
                : undefined,
          }
        : undefined,
      latencyMs: Math.max(0, Date.now() - started),
    };
  }

  async #chatGemini(
    cleanBase: string,
    apiKey: string,
    modelId: string,
    request: AdapterChatRequest,
    timeoutMs: number,
    started: number,
  ): Promise<AdapterChatResult> {
    if (apiKey.startsWith("AQ.") || modelId.includes("helium")) {
      return this.#chatGeminiInteractions(
        cleanBase,
        apiKey,
        modelId,
        request,
        timeoutMs,
        started,
      );
    }

    const headers = buildProtocolHeaders("gemini", apiKey, true);
    const { systemText, conversation } = splitSystemMessages(request.messages);
    const contents = conversation.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));

    const generationConfig: Record<string, unknown> = {};
    if (request.temperature !== undefined) {
      generationConfig.temperature = request.temperature;
    }
    if (request.maxTokens !== undefined) {
      generationConfig.maxOutputTokens = request.maxTokens;
    }
    if (request.responseFormat === "json") {
      generationConfig.responseMimeType = "application/json";
    }

    const body: Record<string, unknown> = { contents };
    if (systemText) {
      body.systemInstruction = { parts: [{ text: systemText }] };
    }
    if (Object.keys(generationConfig).length > 0) {
      body.generationConfig = generationConfig;
    }

    const urlBase = ensureVersionSuffix(cleanBase, "/v1beta");
    const json = (await this.#requestJson(
      `${urlBase}/models/${encodeURIComponent(modelId)}:generateContent`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      },
      timeoutMs,
    )) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    };

    const content = (json.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? "")
      .join("");

    return {
      content,
      usage: json.usageMetadata
        ? {
            promptTokens: json.usageMetadata.promptTokenCount,
            completionTokens: json.usageMetadata.candidatesTokenCount,
            totalTokens: json.usageMetadata.totalTokenCount,
          }
        : undefined,
      latencyMs: Math.max(0, Date.now() - started),
    };
  }

  async #chatGeminiInteractions(
    cleanBase: string,
    apiKey: string,
    modelId: string,
    request: AdapterChatRequest,
    timeoutMs: number,
    started: number,
  ): Promise<AdapterChatResult> {
    const headers: Record<string, string> = {
      ...buildProtocolHeaders("gemini", apiKey, true),
      "Api-Revision": "2026-05-20",
    };
    const { systemText, conversation } = splitSystemMessages(request.messages);
    const input =
      conversation.length === 1 && conversation[0]?.role === "user"
        ? conversation[0].content
        : conversation.map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            content: [{ type: "text", text: m.content }],
          }));

    const body: Record<string, unknown> = {
      model: modelId,
      input,
    };
    if (systemText) {
      body.system_instruction = systemText;
    }
    const generationConfig: Record<string, unknown> = {};
    if (request.temperature !== undefined) {
      generationConfig.temperature = request.temperature;
    }
    if (request.maxTokens !== undefined) {
      generationConfig.max_output_tokens = request.maxTokens;
    }
    if (Object.keys(generationConfig).length > 0) {
      body.generation_config = generationConfig;
    }

    const urlBase = ensureVersionSuffix(cleanBase, "/v1beta");
    const json = (await this.#requestJson(
      `${urlBase}/interactions`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      },
      timeoutMs,
    )) as {
      output_text?: string;
      outputs?: Array<{ type?: string; text?: string }>;
      steps?: Array<{
        type?: string;
        content?: Array<{ type?: string; text?: string }>;
      }>;
      usage?: {
        total_input_tokens?: number;
        total_output_tokens?: number;
        total_tokens?: number;
      };
    };

    const stepText = (json.steps ?? [])
      .filter((step) => step.type === "model_output")
      .flatMap((step) => step.content ?? [])
      .filter((item) => item.type === "text" && typeof item.text === "string")
      .map((item) => item.text ?? "")
      .join("");

    const outputText =
      typeof json.output_text === "string" && json.output_text.length > 0
        ? json.output_text
        : "";
    const content =
      outputText ||
      stepText ||
      (json.outputs ?? [])
        .filter((item) => item.type === "text" && typeof item.text === "string")
        .map((item) => item.text ?? "")
        .join("");

    return {
      content,
      usage: json.usage
        ? {
            promptTokens: json.usage.total_input_tokens,
            completionTokens: json.usage.total_output_tokens,
            totalTokens: json.usage.total_tokens,
          }
        : undefined,
      latencyMs: Math.max(0, Date.now() - started),
    };
  }

  async #requestJson(
    url: string,
    init: RequestInit,
    timeoutMs: number,
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await this.#fetch(url, {
        ...init,
        redirect: "error",
        signal: controller.signal,
      });
      const text = await readTextWithLimit(response, MAX_RESPONSE_BYTES);
      let parsed: unknown = null;
      let parseFailed = false;
      if (text.trim()) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = null;
          parseFailed = true;
        }
      }
      if (!response.ok) {
        const detail = extractUpstreamError(parsed, text, response.status);
        throw new AppError(502, "MODEL_UPSTREAM_ERROR", detail);
      }
      if (parseFailed) {
        throw new AppError(
          502,
          "MODEL_UPSTREAM_ERROR",
          "模型接口返回了非 JSON 响应",
        );
      }
      return parsed ?? {};
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error instanceof Error && error.name === "AbortError") {
        throw new AppError(504, "MODEL_UPSTREAM_TIMEOUT", "模型接口请求超时");
      }
      const msg = error instanceof Error ? error.message : String(error);
      throw new AppError(
        502,
        "MODEL_UPSTREAM_ERROR",
        `无法连接模型服务: ${msg.slice(0, 200)}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

async function readTextWithLimit(
  response: Response,
  maxBytes: number,
): Promise<string> {
  const contentLength = response.headers.get("content-length");
  if (contentLength) {
    const declared = Number.parseInt(contentLength, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new AppError(502, "MODEL_UPSTREAM_ERROR", "模型接口响应体过大");
    }
  }

  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new AppError(502, "MODEL_UPSTREAM_ERROR", "模型接口响应体过大");
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new AppError(502, "MODEL_UPSTREAM_ERROR", "模型接口响应体过大");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, totalBytes).toString("utf8");
}

function buildProtocolHeaders(
  protocol: ModelProtocol,
  apiKey: string,
  withJsonBody: boolean,
): Record<string, string> {
  const headers: Record<string, string> = withJsonBody
    ? { "Content-Type": "application/json" }
    : {};
  if (protocol === "anthropic") {
    headers["anthropic-version"] = "2023-06-01";
    if (apiKey) headers["x-api-key"] = apiKey;
  } else if (protocol === "gemini") {
    if (apiKey) headers["x-goog-api-key"] = apiKey;
  } else if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

function ensureVersionSuffix(cleanBase: string, suffix: string): string {
  return cleanBase.endsWith(suffix) ? cleanBase : `${cleanBase}${suffix}`;
}

function splitSystemMessages(messages: readonly ModelChatMessage[]): {
  systemText: string;
  conversation: ModelChatMessage[];
} {
  const systemParts: string[] = [];
  const conversation: ModelChatMessage[] = [];
  for (const message of messages) {
    if (message.role === "system") {
      systemParts.push(message.content);
    } else {
      conversation.push(message);
    }
  }
  return { systemText: systemParts.join("\n\n"), conversation };
}

function extractArrayField(json: unknown, field: string): unknown[] {
  if (!isPlainRecord(json)) return [];
  const value = json[field];
  return Array.isArray(value) ? value : [];
}

function collectRemoteModels(
  rawList: readonly unknown[],
  mapItem: (item: Record<string, unknown>) => RemoteModelItem | null,
): RemoteModelItem[] {
  const items: RemoteModelItem[] = [];
  for (const raw of rawList) {
    if (!isPlainRecord(raw)) continue;
    const mapped = mapItem(raw);
    if (mapped) items.push(mapped);
  }
  return deduplicateRemoteModels(items);
}

function extractOpenAiContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (
          part &&
          typeof part === "object" &&
          typeof (part as { text?: unknown }).text === "string"
        ) {
          return (part as { text: string }).text;
        }
        return "";
      })
      .join("");
  }
  return "";
}

function extractUpstreamError(
  parsed: unknown,
  rawText: string,
  status: number,
): string {
  if (parsed && typeof parsed === "object") {
    const err = (parsed as { error?: unknown }).error;
    if (
      err &&
      typeof err === "object" &&
      typeof (err as { message?: unknown }).message === "string"
    ) {
      return `HTTP ${status}: ${(err as { message: string }).message.slice(0, 300)}`;
    }
    if (typeof err === "string" && err.trim()) {
      return `HTTP ${status}: ${err.trim().slice(0, 300)}`;
    }
    if (typeof (parsed as { message?: unknown }).message === "string") {
      return `HTTP ${status}: ${(parsed as { message: string }).message.slice(0, 300)}`;
    }
  }
  const snippet = rawText.trim().slice(0, 200);
  return snippet ? `HTTP ${status}: ${snippet}` : `HTTP ${status}`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function asPositiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

function asStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list = value
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter(Boolean);
  return list.length > 0 ? Array.from(new Set(list)) : undefined;
}

function extractOpenAiMetadata(item: Record<string, unknown>): ModelMetadata {
  const arch = isPlainRecord(item.architecture) ? item.architecture : undefined;
  const topProvider = isPlainRecord(item.top_provider)
    ? item.top_provider
    : undefined;
  const effort = isPlainRecord(item.effort) ? item.effort : undefined;

  return {
    contextWindow:
      asPositiveNumber(item.context_window) ??
      asPositiveNumber(item.context_length),
    maxOutputTokens:
      asPositiveNumber(item.max_output_tokens) ??
      asPositiveNumber(topProvider?.max_completion_tokens),
    inputModalities:
      asStringList(item.input_modalities) ??
      asStringList(arch?.input_modalities),
    outputModalities:
      asStringList(item.output_modalities) ??
      asStringList(arch?.output_modalities),
    effortLevels: asStringList(effort?.supported_levels),
    defaultEffortLevel: asNonEmptyString(effort?.default_level),
    description: asNonEmptyString(item.description),
    ownedBy: asNonEmptyString(item.owned_by),
    raw: item,
  };
}

function extractAnthropicMetadata(
  item: Record<string, unknown>,
): ModelMetadata {
  const caps = isPlainRecord(item.capabilities) ? item.capabilities : undefined;
  const supportedFeatures: string[] = [];
  if (caps) {
    for (const [key, val] of Object.entries(caps)) {
      if (key === "supported") continue;
      if (isPlainRecord(val) && val.supported === true) {
        supportedFeatures.push(key);
      }
    }
  }

  return {
    contextWindow: asPositiveNumber(item.max_input_tokens),
    maxOutputTokens: asPositiveNumber(item.max_tokens),
    supportedFeatures:
      supportedFeatures.length > 0 ? supportedFeatures : undefined,
    lifecycle: asNonEmptyString(item.lifecycle),
    raw: item,
  };
}

function extractGeminiMetadata(item: Record<string, unknown>): ModelMetadata {
  return {
    contextWindow: asPositiveNumber(item.inputTokenLimit),
    maxOutputTokens: asPositiveNumber(item.outputTokenLimit),
    supportedFeatures: asStringList(item.supportedGenerationMethods),
    description: asNonEmptyString(item.description),
    raw: item,
  };
}

function buildRemoteModelItem(
  id: string,
  name = id,
  metadata?: ModelMetadata,
  explicitType?: ModelType,
): RemoteModelItem {
  const lower = id.toLowerCase();
  const type: ModelType =
    explicitType ??
    (lower.includes("embed") ||
    lower.includes("bge-") ||
    lower.includes("rerank")
      ? "embedding"
      : "chat");

  return metadata ? { id, name, type, metadata } : { id, name, type };
}

function deduplicateRemoteModels(items: RemoteModelItem[]): RemoteModelItem[] {
  const seen = new Map<string, RemoteModelItem>();
  for (const item of items) {
    if (!seen.has(item.id)) {
      seen.set(item.id, item);
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.id.localeCompare(b.id));
}
