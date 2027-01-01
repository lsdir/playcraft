import type {
  CreateVariableAppRequest,
  CreateVariableRequest,
  ListVariableAppsQuery,
  ListVariablesQuery,
  PaginatedResult,
  UpdateVariableAppRequest,
  UpdateVariableRequest,
  VariableAppItem,
  VariableItem,
} from "@pc/shared";
import { apiRequest } from "./client.ts";

function buildQuery(
  params: Record<string, string | number | boolean | undefined>,
): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === "") continue;
    sp.set(k, String(v));
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

export function fetchVariableApps(
  query: ListVariableAppsQuery = {},
): Promise<PaginatedResult<VariableAppItem>> {
  return apiRequest<PaginatedResult<VariableAppItem>>(
    `/api/variables/apps${buildQuery({
      name: query.name,
      code: query.code,
      page: query.page,
      pageSize: query.pageSize,
    })}`,
  );
}

export function fetchVariableApp(id: string): Promise<VariableAppItem> {
  return apiRequest<VariableAppItem>(
    `/api/variables/apps/${encodeURIComponent(id)}`,
  );
}

export function createVariableApp(
  payload: CreateVariableAppRequest,
): Promise<VariableAppItem> {
  return apiRequest<VariableAppItem>("/api/variables/apps", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateVariableApp(
  id: string,
  payload: UpdateVariableAppRequest,
): Promise<VariableAppItem> {
  return apiRequest<VariableAppItem>(
    `/api/variables/apps/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

export function deleteVariableApp(id: string): Promise<void> {
  return apiRequest<void>(`/api/variables/apps/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function fetchVariableItems(
  appId: string,
  query: ListVariablesQuery = {},
): Promise<PaginatedResult<VariableItem>> {
  return apiRequest<PaginatedResult<VariableItem>>(
    `/api/variables/apps/${encodeURIComponent(appId)}/items${buildQuery({
      key: query.key,
      encrypted: query.encrypted,
      page: query.page,
      pageSize: query.pageSize,
    })}`,
  );
}

export function createVariableItem(
  appId: string,
  payload: CreateVariableRequest,
): Promise<VariableItem> {
  return apiRequest<VariableItem>(
    `/api/variables/apps/${encodeURIComponent(appId)}/items`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export function updateVariableItem(
  appId: string,
  id: string,
  payload: UpdateVariableRequest,
): Promise<VariableItem> {
  return apiRequest<VariableItem>(
    `/api/variables/apps/${encodeURIComponent(appId)}/items/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

export function deleteVariableItem(appId: string, id: string): Promise<void> {
  return apiRequest<void>(
    `/api/variables/apps/${encodeURIComponent(appId)}/items/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    },
  );
}
