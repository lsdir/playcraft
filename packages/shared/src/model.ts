import type { PageQuery } from "./admin.js";

export const MODEL_PROTOCOLS = ["openai", "anthropic", "gemini"] as const;
export type ModelProtocol = (typeof MODEL_PROTOCOLS)[number];

export const MODEL_TYPES = ["chat", "embedding"] as const;
export type ModelType = (typeof MODEL_TYPES)[number];

export const MODEL_PROVIDER_CODE_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;

export interface ModelProviderPreset {
  readonly key: string;
  readonly name: string;
  readonly protocol: ModelProtocol;
  readonly baseUrl: string;
  readonly requiresApiKey: boolean;
}

export const MODEL_PROVIDER_PRESETS: readonly ModelProviderPreset[] = [
  {
    key: "openai",
    name: "OpenAI",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    requiresApiKey: true,
  },
  {
    key: "deepseek",
    name: "DeepSeek",
    protocol: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    requiresApiKey: true,
  },
  {
    key: "anthropic",
    name: "Anthropic",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com",
    requiresApiKey: true,
  },
  {
    key: "gemini",
    name: "Google Gemini",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com",
    requiresApiKey: true,
  },
  {
    key: "dashscope",
    name: "阿里云百炼",
    protocol: "openai",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    requiresApiKey: true,
  },
  {
    key: "volcengine",
    name: "火山方舟",
    protocol: "openai",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    requiresApiKey: true,
  },
  {
    key: "openrouter",
    name: "OpenRouter",
    protocol: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    requiresApiKey: true,
  },
  {
    key: "ollama",
    name: "Ollama",
    protocol: "openai",
    baseUrl: "http://localhost:11434/v1",
    requiresApiKey: false,
  },
  {
    key: "custom",
    name: "",
    protocol: "openai",
    baseUrl: "",
    requiresApiKey: false,
  },
] as const;

export interface ModelMetadata {
  contextWindow?: number;
  maxOutputTokens?: number;
  inputModalities?: string[];
  outputModalities?: string[];
  effortLevels?: string[];
  defaultEffortLevel?: string;
  supportedFeatures?: string[];
  lifecycle?: string;
  description?: string;
  ownedBy?: string;
  raw?: Record<string, unknown>;
}

export interface ModelDefinition {
  id: string;
  name: string;
  type: ModelType;
  enabled: boolean;
  metadata?: ModelMetadata;
}

export interface ModelProviderItem {
  id: string;
  code: string;
  name: string;
  protocol: ModelProtocol;
  baseUrl: string;
  apiKeyMasked: string;
  hasApiKey: boolean;
  models: ModelDefinition[];
  enabled: boolean;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface ListModelProvidersQuery extends PageQuery {
  name?: string;
  protocol?: ModelProtocol;
  enabled?: boolean;
}

export interface CreateModelProviderRequest {
  code: string;
  name: string;
  protocol: ModelProtocol;
  baseUrl: string;
  apiKey?: string;
  models?: ModelDefinition[];
  enabled?: boolean;
  description?: string;
}

export interface UpdateModelProviderRequest {
  name?: string;
  protocol?: ModelProtocol;
  baseUrl?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  models?: ModelDefinition[];
  enabled?: boolean;
  description?: string;
}

export interface SaveModelProviderResponse {
  provider: ModelProviderItem;
  autoSyncedCount?: number;
  autoSyncError?: string;
}

export interface RemoteModelItem {
  id: string;
  name: string;
  type: ModelType;
  metadata?: ModelMetadata;
}

export interface TestModelRequest {
  modelId: string;
}

export interface TestModelResponse {
  ok: boolean;
  latencyMs: number;
  message: string;
}

export interface ModelOptionItem {
  providerId: string;
  providerCode: string;
  providerName: string;
  protocol: ModelProtocol;
  modelId: string;
  name: string;
  type: ModelType;
}

export interface ModelOptionGroup {
  providerId: string;
  providerCode: string;
  providerName: string;
  protocol: ModelProtocol;
  models: ModelOptionItem[];
}
