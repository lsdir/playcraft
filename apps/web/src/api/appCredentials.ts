import type {
  AppCredentialItem,
  AppCredentialLogItem,
  CreateAppCredentialRequest,
  CreateAppCredentialResponse,
  ListAppCredentialLogsQuery,
  ListAppCredentialsQuery,
  PaginatedResult,
  PlaybookAppCredentialGrantItem,
  UpdateAppCredentialRequest,
} from "@pc/shared";
import { apiRequest } from "./client.ts";

export async function fetchAppCredentials(
  query: ListAppCredentialsQuery = {},
): Promise<PaginatedResult<AppCredentialItem>> {
  const params = new URLSearchParams();
  if (query.keyword?.trim()) params.set("keyword", query.keyword.trim());
  if (query.status) params.set("status", query.status);
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const qs = params.toString();
  return apiRequest<PaginatedResult<AppCredentialItem>>(
    qs ? `/api/app-credentials?${qs}` : "/api/app-credentials",
  );
}

export async function createAppCredential(
  payload: CreateAppCredentialRequest,
): Promise<CreateAppCredentialResponse> {
  return apiRequest<CreateAppCredentialResponse>("/api/app-credentials", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateAppCredential(
  id: string,
  payload: UpdateAppCredentialRequest,
): Promise<AppCredentialItem> {
  const data = await apiRequest<{ credential: AppCredentialItem }>(
    `/api/app-credentials/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
  return data.credential;
}

export async function deleteAppCredential(id: string): Promise<void> {
  await apiRequest<void>(`/api/app-credentials/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function fetchAppCredentialLogs(
  credentialId: string,
  query: Omit<ListAppCredentialLogsQuery, "credentialId"> = {},
): Promise<PaginatedResult<AppCredentialLogItem>> {
  const params = new URLSearchParams();
  if (query.outcome) params.set("outcome", query.outcome);
  if (query.playbookCode?.trim()) {
    params.set("playbookCode", query.playbookCode.trim());
  }
  if (query.traceId?.trim()) params.set("traceId", query.traceId.trim());
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const qs = params.toString();
  return apiRequest<PaginatedResult<AppCredentialLogItem>>(
    qs
      ? `/api/app-credentials/${encodeURIComponent(credentialId)}/logs?${qs}`
      : `/api/app-credentials/${encodeURIComponent(credentialId)}/logs`,
  );
}

export async function fetchPlaybookAppCredentials(
  playbookId: string,
): Promise<PlaybookAppCredentialGrantItem[]> {
  const data = await apiRequest<{ items: PlaybookAppCredentialGrantItem[] }>(
    `/api/playbooks/${encodeURIComponent(playbookId)}/app-credentials`,
  );
  return data.items;
}

export async function grantPlaybookAppCredential(
  playbookId: string,
  credentialId: string,
): Promise<PlaybookAppCredentialGrantItem[]> {
  const data = await apiRequest<{ items: PlaybookAppCredentialGrantItem[] }>(
    `/api/playbooks/${encodeURIComponent(playbookId)}/app-credentials`,
    {
      method: "POST",
      body: JSON.stringify({ credentialId }),
    },
  );
  return data.items;
}

export async function revokePlaybookAppCredential(
  playbookId: string,
  credentialId: string,
): Promise<PlaybookAppCredentialGrantItem[]> {
  const data = await apiRequest<{ items: PlaybookAppCredentialGrantItem[] }>(
    `/api/playbooks/${encodeURIComponent(playbookId)}/app-credentials/${encodeURIComponent(credentialId)}`,
    {
      method: "DELETE",
    },
  );
  return data.items;
}
