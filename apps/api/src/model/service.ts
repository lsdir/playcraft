import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import {
  type CreateModelProviderRequest,
  type ListModelProvidersQuery,
  MODEL_PROTOCOLS,
  MODEL_PROVIDER_CODE_PATTERN,
  MODEL_TYPES,
  type ModelDefinition,
  type ModelMetadata,
  type ModelOptionGroup,
  type ModelProtocol,
  type ModelProviderItem,
  type ModelType,
  type PaginatedResult,
  type PlaybookModelChatResponse,
  type RemoteModelItem,
  type SaveModelProviderResponse,
  type TestModelResponse,
  type UpdateModelProviderRequest,
} from "@pc/shared";
import {
  type JSONSchema7,
  type LanguageModel,
  Output,
  generateText,
  jsonSchema,
} from "ai";
import {
  normalizePage,
  normalizePageSize,
  normalizeSearchTerm,
} from "../db/query.ts";
import { AppError } from "../errors.ts";
import {
  type AdapterChatRequest,
  type AdapterChatResult,
  type AdapterEmbedRequest,
  type AdapterEmbedResult,
  FetchModelProtocolAdapter,
  type ModelProtocolAdapter,
  createSsrfSafeModelFetch,
  validateProviderBaseUrl,
} from "./adapters.ts";
import { SecretBox, maskApiKey } from "./crypto.ts";
import type {
  ModelProviderRecord,
  ModelProviderRepository,
} from "./repository.ts";

export interface ModelChatRequest extends AdapterChatRequest {
  readonly providerId: string;
  readonly modelId: string;
}

export interface ModelChatResult extends AdapterChatResult {
  readonly providerId: string;
  readonly providerName: string;
  readonly modelId: string;
}

export interface ModelEmbedRequest extends AdapterEmbedRequest {
  readonly providerId: string;
  readonly modelId: string;
}

export interface ModelEmbedResult extends AdapterEmbedResult {
  readonly providerId: string;
  readonly providerName: string;
  readonly modelId: string;
}

export interface ListModelOptionsFilter {
  readonly modelType?: ModelType;
}

export class ModelService {
  readonly #repo: ModelProviderRepository;
  readonly #secretBox: SecretBox;
  readonly #adapter: ModelProtocolAdapter;

  constructor(
    repo: ModelProviderRepository,
    secretEncryptionKey: string,
    adapter: ModelProtocolAdapter = new FetchModelProtocolAdapter(),
  ) {
    this.#repo = repo;
    this.#secretBox = new SecretBox(secretEncryptionKey);
    this.#adapter = adapter;
  }

  async listProviders(
    tenantId: string,
    query: ListModelProvidersQuery = {},
  ): Promise<PaginatedResult<ModelProviderItem>> {
    const page = await this.#repo.listPage({
      tenantId,
      page: normalizePage(query.page),
      pageSize: normalizePageSize(query.pageSize),
      name: normalizeSearchTerm(query.name),
      protocol: query.protocol ? parseProtocol(query.protocol) : undefined,
      enabled: query.enabled,
    });
    return {
      ...page,
      items: page.items.map(toProviderItem),
    };
  }

  async createProvider(
    tenantId: string,
    input: CreateModelProviderRequest,
  ): Promise<SaveModelProviderResponse> {
    const code = normalizeProviderCode(input.code);
    const name = normalizeProviderName(input.name);
    const protocol = parseProtocol(input.protocol);
    const baseUrl = validateProviderBaseUrl(input.baseUrl);
    const description = normalizeDescription(input.description);
    const enabled = input.enabled ?? true;

    const existingCode = await this.#repo.findByCode(tenantId, code);
    if (existingCode) {
      throw new AppError(409, "MODEL_PROVIDER_CODE_EXISTS", "供应商编码已存在");
    }

    const existing = await this.#repo.findByName(tenantId, name);
    if (existing) {
      throw new AppError(409, "MODEL_PROVIDER_EXISTS", "供应商名称已存在");
    }

    const rawApiKey = (input.apiKey ?? "").trim();
    const apiKeyEncrypted = rawApiKey ? this.#secretBox.encrypt(rawApiKey) : "";
    const apiKeyMasked = maskApiKey(rawApiKey);

    let models: ModelDefinition[];
    let autoSyncedCount: number | undefined;
    let autoSyncError: string | undefined;

    if (input.models !== undefined) {
      models = normalizeModels(input.models);
    } else {
      const synced = await this.#tryAutoFetchModels(
        protocol,
        baseUrl,
        rawApiKey,
      );
      models = synced.models;
      autoSyncedCount = synced.syncedCount;
      autoSyncError = synced.error;
    }

    const created = await this.#repo.create({
      tenantId,
      code,
      name,
      protocol,
      baseUrl,
      apiKeyEncrypted,
      apiKeyMasked,
      models,
      enabled,
      description,
    });
    return {
      provider: toProviderItem(created),
      ...(autoSyncedCount !== undefined ? { autoSyncedCount } : {}),
      ...(autoSyncError ? { autoSyncError } : {}),
    };
  }

  async updateProvider(
    tenantId: string,
    id: string,
    input: UpdateModelProviderRequest,
  ): Promise<SaveModelProviderResponse> {
    const existing = await this.#requireProvider(tenantId, id);

    const patch: {
      name?: string;
      protocol?: ModelProtocol;
      baseUrl?: string;
      apiKeyEncrypted?: string;
      apiKeyMasked?: string;
      models?: ModelDefinition[];
      enabled?: boolean;
      description?: string;
    } = {};

    if (input.name !== undefined) {
      const name = normalizeProviderName(input.name);
      const conflict = await this.#repo.findByName(tenantId, name);
      if (conflict && conflict.id !== id) {
        throw new AppError(409, "MODEL_PROVIDER_EXISTS", "供应商名称已存在");
      }
      patch.name = name;
    }

    if (input.protocol !== undefined) {
      patch.protocol = parseProtocol(input.protocol);
    }

    if (input.baseUrl !== undefined) {
      patch.baseUrl = validateProviderBaseUrl(input.baseUrl);
    }

    let nextRawApiKey: string | undefined;
    if (input.clearApiKey) {
      patch.apiKeyEncrypted = "";
      patch.apiKeyMasked = "";
      nextRawApiKey = "";
    } else if (input.apiKey !== undefined && input.apiKey.trim() !== "") {
      const rawApiKey = input.apiKey.trim();
      patch.apiKeyEncrypted = this.#secretBox.encrypt(rawApiKey);
      patch.apiKeyMasked = maskApiKey(rawApiKey);
      nextRawApiKey = rawApiKey;
    }

    let autoSyncedCount: number | undefined;
    let autoSyncError: string | undefined;

    if (input.models !== undefined) {
      patch.models = normalizeModels(input.models);
    } else if (
      existing.models.length === 0 &&
      (patch.protocol !== undefined ||
        patch.baseUrl !== undefined ||
        nextRawApiKey !== undefined)
    ) {
      const effectiveProtocol = patch.protocol ?? existing.protocol;
      const effectiveBaseUrl = patch.baseUrl ?? existing.baseUrl;
      const effectiveApiKey =
        nextRawApiKey !== undefined
          ? nextRawApiKey
          : this.#decryptKey(existing.apiKeyEncrypted);
      const synced = await this.#tryAutoFetchModels(
        effectiveProtocol,
        effectiveBaseUrl,
        effectiveApiKey,
      );
      if (synced.models.length > 0) {
        patch.models = synced.models;
        autoSyncedCount = synced.syncedCount;
      }
      autoSyncError = synced.error;
    }

    if (input.enabled !== undefined) {
      patch.enabled = Boolean(input.enabled);
    }

    if (input.description !== undefined) {
      patch.description = normalizeDescription(input.description);
    }

    const updated = await this.#repo.update(tenantId, id, patch);
    if (!updated) {
      throw new AppError(404, "MODEL_PROVIDER_NOT_FOUND", "模型供应商不存在");
    }
    return {
      provider: toProviderItem(updated),
      ...(autoSyncedCount !== undefined ? { autoSyncedCount } : {}),
      ...(autoSyncError ? { autoSyncError } : {}),
    };
  }

  async #tryAutoFetchModels(
    protocol: ModelProtocol,
    baseUrl: string,
    apiKey: string,
  ): Promise<{
    models: ModelDefinition[];
    syncedCount?: number;
    error?: string;
  }> {
    try {
      const remote = await this.#adapter.listRemoteModels(
        protocol,
        baseUrl,
        apiKey,
        10_000,
      );
      const models = normalizeModels(
        remote.slice(0, MAX_MODELS_PER_PROVIDER).map((item) => ({
          id: item.id,
          name: item.name,
          type: item.type,
          enabled: true,
          ...(item.metadata ? { metadata: item.metadata } : {}),
        })),
      );
      return { models, syncedCount: models.length };
    } catch (err) {
      return {
        models: [],
        error: err instanceof Error ? err.message : "自动拉取模型失败",
      };
    }
  }

  async deleteProvider(tenantId: string, id: string): Promise<void> {
    const deleted = await this.#repo.delete(tenantId, id);
    if (!deleted) {
      throw new AppError(404, "MODEL_PROVIDER_NOT_FOUND", "模型供应商不存在");
    }
  }

  async fetchRemoteModels(
    tenantId: string,
    providerId: string,
  ): Promise<RemoteModelItem[]> {
    const provider = await this.#requireProvider(tenantId, providerId);
    const apiKey = this.#decryptKey(provider.apiKeyEncrypted);
    return this.#adapter.listRemoteModels(
      provider.protocol,
      provider.baseUrl,
      apiKey,
    );
  }

  async testModel(
    tenantId: string,
    providerId: string,
    modelIdRaw: string,
  ): Promise<TestModelResponse> {
    const modelId = (modelIdRaw ?? "").trim();
    if (!modelId) {
      throw new AppError(400, "INVALID_MODEL_ID", "请选择要测试的模型");
    }

    const provider = await this.#requireProvider(tenantId, providerId);

    const targetModel = provider.models.find((m) => m.id === modelId);
    const modelType: ModelType = targetModel?.type ?? "chat";
    const apiKey = this.#decryptKey(provider.apiKeyEncrypted);
    const started = Date.now();

    try {
      if (modelType === "embedding") {
        const result = await this.#adapter.embed(
          provider.protocol,
          provider.baseUrl,
          apiKey,
          modelId,
          { input: "ping", timeoutMs: 15_000 },
        );
        return {
          ok: true,
          latencyMs: result.latencyMs,
          message: `OK (${result.vectors[0]?.length ?? 0}d)`,
        };
      }

      const result = await this.#adapter.chat(
        provider.protocol,
        provider.baseUrl,
        apiKey,
        modelId,
        {
          messages: [{ role: "user", content: "Reply with OK." }],
          maxTokens: 16,
          temperature: 0,
          timeoutMs: 15_000,
        },
      );
      return {
        ok: true,
        latencyMs: result.latencyMs,
        message: result.content.trim().slice(0, 120) || "OK",
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        latencyMs: Math.max(0, Date.now() - started),
        message: message.slice(0, 300),
      };
    }
  }

  async listModelOptions(
    tenantId: string,
    filter: ListModelOptionsFilter = {},
  ): Promise<ModelOptionGroup[]> {
    const providers = await this.#repo.listByTenant(tenantId);
    const groups: ModelOptionGroup[] = [];

    for (const provider of providers) {
      if (!provider.enabled) continue;
      const matchedModels = provider.models
        .filter((model) => {
          if (!model.enabled) return false;
          if (filter.modelType && model.type !== filter.modelType) return false;
          return true;
        })
        .map((model) => ({
          providerId: provider.id,
          providerCode: provider.code,
          providerName: provider.name,
          protocol: provider.protocol,
          modelId: model.id,
          name: model.name,
          type: model.type,
        }));

      if (matchedModels.length > 0) {
        groups.push({
          providerId: provider.id,
          providerCode: provider.code,
          providerName: provider.name,
          protocol: provider.protocol,
          models: matchedModels,
        });
      }
    }

    return groups;
  }

  async chat(
    tenantId: string,
    request: ModelChatRequest,
  ): Promise<ModelChatResult> {
    const { provider, model, apiKey } = await this.#resolveActiveModel(
      tenantId,
      request.providerId,
      request.modelId,
      "chat",
    );
    const result = await this.#adapter.chat(
      provider.protocol,
      provider.baseUrl,
      apiKey,
      model.id,
      request,
    );
    return {
      ...result,
      providerId: provider.id,
      providerName: provider.name,
      modelId: model.id,
    };
  }

  async embed(
    tenantId: string,
    request: ModelEmbedRequest,
  ): Promise<ModelEmbedResult> {
    const { provider, model, apiKey } = await this.#resolveActiveModel(
      tenantId,
      request.providerId,
      request.modelId,
      "embedding",
    );
    const result = await this.#adapter.embed(
      provider.protocol,
      provider.baseUrl,
      apiKey,
      model.id,
      request,
    );
    return {
      ...result,
      providerId: provider.id,
      providerName: provider.name,
      modelId: model.id,
    };
  }

  async listProvidersByIds(
    tenantId: string,
    ids: readonly string[],
  ): Promise<ModelProviderItem[]> {
    const records = await this.#repo.findByIds(tenantId, ids);
    return records.map(toProviderItem);
  }

  async chatForPlaybook(
    tenantId: string,
    request: {
      providerId: string;
      modelId: string;
      prompt: string;
      messages: ReadonlyArray<{
        role: "system" | "user" | "assistant";
        content: string;
      }>;
      system?: string;
      temperature?: number;
      maxOutputTokens?: number;
      outputSchema?: Record<string, unknown>;
      abortSignal?: AbortSignal;
    },
  ): Promise<PlaybookModelChatResponse> {
    const resolved = await this.resolveLanguageModel(
      tenantId,
      request.providerId,
      request.modelId,
    );

    const baseParams = {
      model: resolved.languageModel,
      ...(request.system !== undefined ? { system: request.system } : {}),
      ...(request.temperature !== undefined
        ? { temperature: request.temperature }
        : {}),
      ...(request.maxOutputTokens !== undefined
        ? { maxOutputTokens: request.maxOutputTokens }
        : {}),
      ...(request.abortSignal ? { abortSignal: request.abortSignal } : {}),
      ...(request.outputSchema
        ? {
            output: Output.object({
              schema: jsonSchema(request.outputSchema as JSONSchema7),
            }),
          }
        : {}),
    };

    const result =
      request.messages.length > 0
        ? await generateText({
            ...baseParams,
            messages: request.messages.map((m) => ({
              role: m.role,
              content: m.content,
            })),
          })
        : await generateText({ ...baseParams, prompt: request.prompt });

    const inputTokens = result.usage?.inputTokens ?? 0;
    const outputTokens = result.usage?.outputTokens ?? 0;
    const totalTokens = result.usage?.totalTokens ?? inputTokens + outputTokens;
    const isPlainObj =
      Boolean(result.output) &&
      typeof result.output === "object" &&
      !Array.isArray(result.output);

    return {
      text: result.text ?? "",
      ...(request.outputSchema && isPlainObj
        ? { object: result.output as Record<string, unknown> }
        : {}),
      usage: {
        inputTokens,
        outputTokens,
        totalTokens,
      },
    };
  }

  async resolveLanguageModel(
    tenantId: string,
    providerId: string,
    modelId: string,
  ): Promise<{
    languageModel: LanguageModel;
    providerId: string;
    providerName: string;
    modelId: string;
    protocol: ModelProtocol;
    contextWindow?: number;
  }> {
    const { provider, model, apiKey } = await this.#resolveActiveModel(
      tenantId,
      providerId,
      modelId,
      "chat",
    );
    const cleanBase = provider.baseUrl.replace(/\/+$/, "");
    const safeFetch = createSsrfSafeModelFetch();

    let languageModel: LanguageModel;
    switch (provider.protocol) {
      case "openai": {
        const openai = createOpenAI({
          baseURL: cleanBase,
          apiKey: apiKey || "ollama",
          fetch: safeFetch,
        });
        languageModel = openai.chat(model.id);
        break;
      }
      case "anthropic": {
        const baseURL = /\/v\d+$/.test(cleanBase)
          ? cleanBase
          : `${cleanBase}/v1`;
        const anthropic = createAnthropic({
          baseURL,
          apiKey,
          fetch: safeFetch,
        });
        languageModel = anthropic(model.id);
        break;
      }
      case "gemini": {
        const baseURL = /\/v1beta$/.test(cleanBase)
          ? cleanBase
          : `${cleanBase}/v1beta`;
        const useInteractionsApi =
          apiKey.startsWith("AQ.") || model.id.includes("helium");
        const google = createGoogleGenerativeAI({
          baseURL,
          apiKey,
          fetch: safeFetch,
          ...(useInteractionsApi
            ? { headers: { "Api-Revision": "2026-05-20" } }
            : {}),
        });
        languageModel = useInteractionsApi
          ? google.interactions(model.id)
          : google(model.id);
        break;
      }
    }

    return {
      languageModel,
      providerId: provider.id,
      providerName: provider.name,
      modelId: model.id,
      protocol: provider.protocol,
      ...(model.metadata?.contextWindow
        ? { contextWindow: model.metadata.contextWindow }
        : {}),
    };
  }

  async #resolveActiveModel(
    tenantId: string,
    providerId: string,
    modelId: string,
    expectedType: ModelType,
  ): Promise<{
    provider: ModelProviderRecord;
    model: ModelDefinition;
    apiKey: string;
  }> {
    const provider = await this.#requireProvider(tenantId, providerId);
    if (!provider.enabled) {
      throw new AppError(400, "MODEL_PROVIDER_DISABLED", "该模型供应商已禁用");
    }

    const model = provider.models.find((m) => m.id === modelId);
    if (!model) {
      throw new AppError(404, "MODEL_NOT_FOUND", "指定的模型不存在");
    }
    if (!model.enabled) {
      throw new AppError(400, "MODEL_DISABLED", "指定的模型已禁用");
    }
    if (model.type !== expectedType) {
      throw new AppError(
        400,
        "UNSUPPORTED_MODEL_TYPE",
        `模型 ${model.id} 类型为 ${model.type}，不支持当前调用`,
      );
    }

    return {
      provider,
      model,
      apiKey: this.#decryptKey(provider.apiKeyEncrypted),
    };
  }

  async #requireProvider(
    tenantId: string,
    id: string,
  ): Promise<ModelProviderRecord> {
    const provider = await this.#repo.findById(tenantId, id);
    if (!provider) {
      throw new AppError(404, "MODEL_PROVIDER_NOT_FOUND", "模型供应商不存在");
    }
    return provider;
  }

  #decryptKey(encrypted: string): string {
    if (!encrypted) return "";
    return this.#secretBox.decrypt(encrypted);
  }
}

function toProviderItem(record: ModelProviderRecord): ModelProviderItem {
  return {
    id: record.id,
    code: record.code,
    name: record.name,
    protocol: record.protocol,
    baseUrl: record.baseUrl,
    apiKeyMasked: record.apiKeyMasked,
    hasApiKey: Boolean(record.apiKeyEncrypted),
    models: record.models,
    enabled: record.enabled,
    description: record.description,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

function normalizeProviderCode(raw: string): string {
  const code = (raw ?? "").trim().toLowerCase();
  if (!MODEL_PROVIDER_CODE_PATTERN.test(code)) {
    throw new AppError(
      400,
      "INVALID_MODEL_PROVIDER_CODE",
      "供应商编码需为 2-64 位小写字母、数字或连字符，且以字母或数字开头",
    );
  }
  return code;
}

function normalizeProviderName(raw: string): string {
  const name = (raw ?? "").trim();
  if (!name || name.length > 128) {
    throw new AppError(
      400,
      "INVALID_MODEL_PROVIDER_NAME",
      "供应商名称需为 1-128 个字符",
    );
  }
  return name;
}

function normalizeDescription(raw: string | undefined): string {
  return (raw ?? "").trim().slice(0, 500);
}

function parseProtocol(raw: string): ModelProtocol {
  const trimmed = (raw ?? "").trim();
  if (!MODEL_PROTOCOLS.includes(trimmed as ModelProtocol)) {
    throw new AppError(400, "INVALID_MODEL_PROTOCOL", "不支持的模型协议类型");
  }
  return trimmed as ModelProtocol;
}

const MAX_MODELS_PER_PROVIDER = 500;

function normalizeModels(
  rawModels: readonly ModelDefinition[],
): ModelDefinition[] {
  if (!Array.isArray(rawModels)) {
    throw new AppError(400, "INVALID_MODELS", "模型列表格式不正确");
  }
  if (rawModels.length > MAX_MODELS_PER_PROVIDER) {
    throw new AppError(
      400,
      "TOO_MANY_MODELS",
      `单个供应商最多配置 ${MAX_MODELS_PER_PROVIDER} 个模型`,
    );
  }
  const seen = new Set<string>();
  const result: ModelDefinition[] = [];

  for (const item of rawModels) {
    const id = (item?.id ?? "").trim();
    if (!id || id.length > 128) {
      throw new AppError(400, "INVALID_MODEL_ID", "模型 ID 需为 1-128 个字符");
    }
    if (seen.has(id)) {
      throw new AppError(400, "DUPLICATE_MODEL_ID", `模型 ID 重复: ${id}`);
    }
    seen.add(id);

    const name = (item?.name ?? "").trim() || id;
    if (name.length > 128) {
      throw new AppError(
        400,
        "INVALID_MODEL_NAME",
        "模型名称不能超过 128 个字符",
      );
    }

    const type = item?.type ?? "chat";
    if (!MODEL_TYPES.includes(type)) {
      throw new AppError(
        400,
        "INVALID_MODEL_TYPE",
        `不支持的模型类型: ${type}`,
      );
    }

    const metadata = normalizeModelMetadata(item?.metadata);

    result.push({
      id,
      name,
      type,
      enabled: item?.enabled ?? true,
      ...(metadata ? { metadata } : {}),
    });
  }

  return result;
}

const MAX_RAW_METADATA_BYTES = 16_384;

function normalizeStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const cleaned = value
    .map((v) => (typeof v === "string" ? v.trim().slice(0, 128) : ""))
    .filter(Boolean);
  return cleaned.length > 0
    ? Array.from(new Set(cleaned)).slice(0, 64)
    : undefined;
}

function normalizePositiveInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.trunc(value)
    : undefined;
}

function normalizeShortString(
  value: unknown,
  maxLen: number,
): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

function normalizeModelMetadata(raw: unknown): ModelMetadata | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const metadata: ModelMetadata = {};

  const contextWindow = normalizePositiveInt(src.contextWindow);
  if (contextWindow !== undefined) metadata.contextWindow = contextWindow;

  const maxOutputTokens = normalizePositiveInt(src.maxOutputTokens);
  if (maxOutputTokens !== undefined) metadata.maxOutputTokens = maxOutputTokens;

  const inputModalities = normalizeStringArray(src.inputModalities);
  if (inputModalities) metadata.inputModalities = inputModalities;

  const outputModalities = normalizeStringArray(src.outputModalities);
  if (outputModalities) metadata.outputModalities = outputModalities;

  const effortLevels = normalizeStringArray(src.effortLevels);
  if (effortLevels) metadata.effortLevels = effortLevels;

  const defaultEffortLevel = normalizeShortString(src.defaultEffortLevel, 64);
  if (defaultEffortLevel) metadata.defaultEffortLevel = defaultEffortLevel;

  const supportedFeatures = normalizeStringArray(src.supportedFeatures);
  if (supportedFeatures) metadata.supportedFeatures = supportedFeatures;

  const lifecycle = normalizeShortString(src.lifecycle, 64);
  if (lifecycle) metadata.lifecycle = lifecycle;

  const description = normalizeShortString(src.description, 1000);
  if (description) metadata.description = description;

  const ownedBy = normalizeShortString(src.ownedBy, 128);
  if (ownedBy) metadata.ownedBy = ownedBy;

  if (src.raw && typeof src.raw === "object" && !Array.isArray(src.raw)) {
    try {
      const serialized = JSON.stringify(src.raw);
      if (serialized && serialized.length <= MAX_RAW_METADATA_BYTES) {
        metadata.raw = JSON.parse(serialized) as Record<string, unknown>;
      }
    } catch {
      // Ignore non-serializable raw metadata payloads.
    }
  }

  return Object.keys(metadata).length > 0 ? metadata : undefined;
}
