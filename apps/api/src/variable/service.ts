import {
  type CreateVariableAppRequest,
  type CreateVariableRequest,
  type HttpConnectorConfig,
  type ListVariableAppsQuery,
  type ListVariablesQuery,
  type PaginatedResult,
  RESERVED_VARIABLE_APP_CODES,
  type ResolvedTenantVariables,
  type UpdateVariableAppRequest,
  type UpdateVariableRequest,
  VARIABLE_APP_CODE_PATTERN,
  VARIABLE_KEY_PATTERN,
  type VariableAppItem,
  type VariableItem,
} from "@pc/shared";
import { AppError } from "../errors.ts";
import type { SecretBox } from "../model/crypto.ts";
import type {
  VariableAppRecord,
  VariableRecord,
  VariableRepository,
} from "./repository.ts";

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const VAR_PLACEHOLDER_RE = /\{\{([a-z][a-z0-9_]*)\.([A-Za-z0-9._-]+)\}\}/g;

function normalizePage(raw: number | undefined, fallback: number): number {
  if (!raw || !Number.isFinite(raw) || raw < 1) return fallback;
  return Math.floor(raw);
}

function normalizePageSize(raw: number | undefined): number {
  if (!raw || !Number.isFinite(raw) || raw < 1) return DEFAULT_PAGE_SIZE;
  return Math.min(MAX_PAGE_SIZE, Math.floor(raw));
}

function toAppItem(row: VariableAppRecord): VariableAppItem {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toVariableItem(row: VariableRecord): VariableItem {
  return {
    id: row.id,
    appId: row.appId,
    key: row.key,
    encrypted: row.encrypted,
    value: row.encrypted ? null : row.value,
    hasValue: row.value.length > 0,
    description: row.description,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function assertAppCode(raw: unknown): string {
  const code = typeof raw === "string" ? raw.trim() : "";
  if (!VARIABLE_APP_CODE_PATTERN.test(code)) {
    throw new AppError(
      400,
      "INVALID_VARIABLE_APP_CODE",
      "应用编码仅支持小写字母、数字和下划线，且须以小写字母开头",
    );
  }
  if (RESERVED_VARIABLE_APP_CODES.has(code)) {
    throw new AppError(
      400,
      "RESERVED_VARIABLE_APP_CODE",
      `应用编码 "${code}" 为系统保留名称`,
    );
  }
  return code;
}

function assertAppName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name || name.length > 128) {
    throw new AppError(
      400,
      "INVALID_VARIABLE_APP_NAME",
      "应用名称长度须为 1–128 字符",
    );
  }
  return name;
}

function assertDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string" || raw.length > 500) {
    throw new AppError(
      400,
      "INVALID_VARIABLE_DESCRIPTION",
      "描述长度不能超过 500 字符",
    );
  }
  return raw.trim();
}

function assertVariableKey(raw: unknown): string {
  const key = typeof raw === "string" ? raw.trim() : "";
  if (!VARIABLE_KEY_PATTERN.test(key)) {
    throw new AppError(
      400,
      "INVALID_VARIABLE_KEY",
      "变量键仅支持大小写字母、数字、下划线、中划线和点",
    );
  }
  return key;
}

export function resolveVariablePlaceholders(
  template: string,
  variables: ResolvedTenantVariables,
): string {
  if (!template.includes("{{")) return template;
  return template.replace(
    VAR_PLACEHOLDER_RE,
    (match, appCode: string, key: string) => {
      if (appCode === "input") return match;
      const appVars = variables[appCode];
      if (!appVars || !Object.prototype.hasOwnProperty.call(appVars, key)) {
        throw new AppError(
          400,
          "VARIABLE_NOT_FOUND",
          `引用的变量 ${appCode}.${key} 不存在`,
        );
      }
      return appVars[key] ?? "";
    },
  );
}

export function resolveConnectorVariables(
  config: HttpConnectorConfig,
  variables: ResolvedTenantVariables,
): HttpConnectorConfig {
  return {
    ...config,
    url: resolveVariablePlaceholders(config.url, variables),
    body: resolveVariablePlaceholders(config.body, variables),
    headers: config.headers.map((h) => ({
      ...h,
      value: h.enabled
        ? resolveVariablePlaceholders(h.value, variables)
        : h.value,
    })),
    query: config.query.map((q) => ({
      ...q,
      value: q.enabled
        ? resolveVariablePlaceholders(q.value, variables)
        : q.value,
    })),
  };
}

export function redactSecretValues(
  text: string,
  secretValues: readonly string[],
): string {
  if (!text || secretValues.length === 0) return text;
  let result = text;
  for (const secret of secretValues) {
    if (!secret || secret.length < 4) continue;
    result = result.split(secret).join("***");
  }
  return result;
}

export class VariableService {
  readonly #repo: VariableRepository;
  readonly #secretBox: SecretBox;

  constructor(repo: VariableRepository, secretBox: SecretBox) {
    this.#repo = repo;
    this.#secretBox = secretBox;
  }

  async listApps(
    tenantId: string,
    query: ListVariableAppsQuery,
  ): Promise<PaginatedResult<VariableAppItem>> {
    const page = normalizePage(query.page, 1);
    const pageSize = normalizePageSize(query.pageSize);
    const result = await this.#repo.listApps({
      tenantId,
      name: query.name,
      code: query.code,
      page,
      pageSize,
    });
    return {
      items: result.items.map(toAppItem),
      total: result.total,
      page,
      pageSize,
    };
  }

  async getApp(tenantId: string, id: string): Promise<VariableAppItem> {
    const app = await this.#repo.findAppById(tenantId, id);
    if (!app) {
      throw new AppError(404, "VARIABLE_APP_NOT_FOUND", "应用不存在");
    }
    return toAppItem(app);
  }

  async createApp(
    tenantId: string,
    actor: string,
    payload: CreateVariableAppRequest,
  ): Promise<VariableAppItem> {
    const code = assertAppCode(payload.code);
    const name = assertAppName(payload.name);
    const description = assertDescription(payload.description);

    const existing = await this.#repo.findAppByCode(tenantId, code);
    if (existing) {
      throw new AppError(409, "VARIABLE_APP_CODE_EXISTS", "应用编码已存在");
    }

    const created = await this.#repo.createApp({
      tenantId,
      code,
      name,
      description,
      actor,
    });
    return toAppItem(created);
  }

  async updateApp(
    tenantId: string,
    id: string,
    actor: string,
    payload: UpdateVariableAppRequest,
  ): Promise<VariableAppItem> {
    const name =
      payload.name !== undefined ? assertAppName(payload.name) : undefined;
    const description =
      payload.description !== undefined
        ? assertDescription(payload.description)
        : undefined;
    const updated = await this.#repo.updateApp({
      tenantId,
      id,
      name,
      description,
      actor,
    });
    if (!updated) {
      throw new AppError(404, "VARIABLE_APP_NOT_FOUND", "应用不存在");
    }
    return toAppItem(updated);
  }

  async deleteApp(tenantId: string, id: string): Promise<void> {
    const deleted = await this.#repo.deleteApp(tenantId, id);
    if (!deleted) {
      throw new AppError(404, "VARIABLE_APP_NOT_FOUND", "应用不存在");
    }
  }

  async listVariables(
    tenantId: string,
    appId: string,
    query: ListVariablesQuery,
  ): Promise<PaginatedResult<VariableItem>> {
    await this.getApp(tenantId, appId);
    const page = normalizePage(query.page, 1);
    const pageSize = normalizePageSize(query.pageSize);
    const result = await this.#repo.listVariables({
      tenantId,
      appId,
      key: query.key,
      encrypted: query.encrypted,
      page,
      pageSize,
    });
    return {
      items: result.items.map(toVariableItem),
      total: result.total,
      page,
      pageSize,
    };
  }

  async createVariable(
    tenantId: string,
    appId: string,
    actor: string,
    payload: CreateVariableRequest,
  ): Promise<VariableItem> {
    await this.getApp(tenantId, appId);
    const key = assertVariableKey(payload.key);
    const encrypted = Boolean(payload.encrypted);
    if (typeof payload.value !== "string") {
      throw new AppError(400, "INVALID_VARIABLE_VALUE", "变量值必须为字符串");
    }
    const description = assertDescription(payload.description);

    const existing = await this.#repo.findVariableByKey(tenantId, appId, key);
    if (existing) {
      throw new AppError(409, "VARIABLE_KEY_EXISTS", "变量键已存在");
    }

    const storedValue = encrypted
      ? this.#secretBox.encrypt(payload.value)
      : payload.value;

    const created = await this.#repo.createVariable({
      tenantId,
      appId,
      key,
      encrypted,
      value: storedValue,
      description,
      actor,
    });
    return toVariableItem(created);
  }

  async updateVariable(
    tenantId: string,
    appId: string,
    id: string,
    actor: string,
    payload: UpdateVariableRequest,
  ): Promise<VariableItem> {
    const existing = await this.#repo.findVariableById(tenantId, appId, id);
    if (!existing) {
      throw new AppError(404, "VARIABLE_NOT_FOUND", "变量不存在");
    }

    const nextEncrypted =
      payload.encrypted !== undefined
        ? Boolean(payload.encrypted)
        : existing.encrypted;
    const description =
      payload.description !== undefined
        ? assertDescription(payload.description)
        : undefined;

    let nextStoredValue: string | undefined;
    if (payload.value !== undefined && payload.value !== "") {
      nextStoredValue = nextEncrypted
        ? this.#secretBox.encrypt(payload.value)
        : payload.value;
    } else if (payload.value === "" && !nextEncrypted) {
      nextStoredValue = "";
    } else if (nextEncrypted !== existing.encrypted) {
      if (nextEncrypted) {
        nextStoredValue = this.#secretBox.encrypt(existing.value);
      } else {
        throw new AppError(
          400,
          "VARIABLE_VALUE_REQUIRED",
          "取消加密时请重新填写变量值",
        );
      }
    }

    const updated = await this.#repo.updateVariable({
      tenantId,
      appId,
      id,
      encrypted: nextEncrypted,
      value: nextStoredValue,
      description,
      actor,
    });
    if (!updated) {
      throw new AppError(404, "VARIABLE_NOT_FOUND", "变量不存在");
    }
    return toVariableItem(updated);
  }

  async deleteVariable(
    tenantId: string,
    appId: string,
    id: string,
  ): Promise<void> {
    const deleted = await this.#repo.deleteVariable(tenantId, appId, id);
    if (!deleted) {
      throw new AppError(404, "VARIABLE_NOT_FOUND", "变量不存在");
    }
  }

  async resolveForExecution(tenantId: string): Promise<{
    variables: ResolvedTenantVariables;
    secretValues: string[];
  }> {
    const rows = await this.#repo.listAllTenantVariablesWithAppCode(tenantId);
    const variables: ResolvedTenantVariables = {};
    const secretSet = new Set<string>();

    for (const { appCode, variable } of rows) {
      const value = variable.encrypted
        ? this.#secretBox.decrypt(variable.value)
        : variable.value;
      if (!variables[appCode]) variables[appCode] = {};
      variables[appCode][variable.key] = value;
      if (variable.encrypted && value.length >= 4) {
        secretSet.add(value);
      }
    }

    // Sort longest-first so shorter substrings don't mask longer secrets partially
    const secretValues = [...secretSet].sort((a, b) => b.length - a.length);
    return { variables, secretValues };
  }
}
