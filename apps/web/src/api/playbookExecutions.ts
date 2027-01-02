import type {
  ListPlaybookExecutionsQuery,
  PaginatedResult,
  PlaybookExecutionDetail,
  PlaybookExecutionItem,
} from "@pc/shared";
import { apiRequest } from "./client.ts";

export async function fetchPlaybookExecutions(
  query: ListPlaybookExecutionsQuery,
): Promise<PaginatedResult<PlaybookExecutionItem>> {
  const params = new URLSearchParams();
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  if (query.playbookId) params.set("playbookId", query.playbookId);
  if (query.versionId) params.set("versionId", query.versionId);
  if (query.traceId) params.set("traceId", query.traceId);
  if (query.status) params.set("status", query.status);
  if (query.source) params.set("source", query.source);
  if (query.triggerType) params.set("triggerType", query.triggerType);
  if (query.triggerId) params.set("triggerId", query.triggerId);
  if (query.keyword) params.set("keyword", query.keyword);
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);

  const qs = params.toString();
  return apiRequest<PaginatedResult<PlaybookExecutionItem>>(
    `/api/playbook-executions${qs ? `?${qs}` : ""}`,
  );
}

export async function fetchPlaybookExecutionDetail(
  id: string,
): Promise<PlaybookExecutionDetail> {
  return apiRequest<PlaybookExecutionDetail>(
    `/api/playbook-executions/${encodeURIComponent(id)}`,
  );
}

export async function cancelPlaybookExecution(
  id: string,
): Promise<PlaybookExecutionDetail> {
  return apiRequest<PlaybookExecutionDetail>(
    `/api/playbook-executions/${encodeURIComponent(id)}/cancel`,
    { method: "POST" },
  );
}
