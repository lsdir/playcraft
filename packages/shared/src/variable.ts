import type { PageQuery } from "./admin.js";

export const VARIABLE_APP_CODE_PATTERN = /^[a-z][a-z0-9_]*$/;
export const VARIABLE_KEY_PATTERN = /^[A-Za-z0-9._-]+$/;
export const RESERVED_VARIABLE_APP_CODES: ReadonlySet<string> = new Set([
  "input",
]);

export interface VariableAppItem {
  id: string;
  code: string;
  name: string;
  description: string;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface VariableItem {
  id: string;
  appId: string;
  key: string;
  encrypted: boolean;
  value: string | null;
  hasValue: boolean;
  description: string;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ListVariableAppsQuery extends PageQuery {
  name?: string;
  code?: string;
}

export interface ListVariablesQuery extends PageQuery {
  key?: string;
  encrypted?: boolean;
}

export interface CreateVariableAppRequest {
  code: string;
  name: string;
  description?: string;
}

export interface UpdateVariableAppRequest {
  name?: string;
  description?: string;
}

export interface CreateVariableRequest {
  key: string;
  encrypted: boolean;
  value: string;
  description?: string;
}

export interface UpdateVariableRequest {
  encrypted?: boolean;
  value?: string;
  description?: string;
}

export type ResolvedTenantVariables = Record<string, Record<string, string>>;

export function redactSecretString(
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

export function redactSecretValue<T>(
  value: T,
  secretValues: readonly string[],
): T {
  if (value === undefined || value === null || secretValues.length === 0) {
    return value;
  }
  if (typeof value === "string") {
    return redactSecretString(value, secretValues) as T;
  }
  try {
    return JSON.parse(
      redactSecretString(JSON.stringify(value), secretValues),
    ) as T;
  } catch {
    return value;
  }
}
