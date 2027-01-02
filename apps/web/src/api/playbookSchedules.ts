import type {
  CreatePlaybookScheduleRequest,
  ListPlaybookSchedulesQuery,
  PaginatedResult,
  PlaybookScheduleItem,
  UpdatePlaybookScheduleRequest,
} from "@pc/shared";
import { apiRequest } from "./client.ts";

function buildQuery(
  params: Record<string, string | number | boolean | undefined>,
): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") qs.set(k, String(v));
  }
  const str = qs.toString();
  return str ? `?${str}` : "";
}

export function fetchPlaybookSchedules(
  query: ListPlaybookSchedulesQuery,
): Promise<PaginatedResult<PlaybookScheduleItem>> {
  return apiRequest<PaginatedResult<PlaybookScheduleItem>>(
    `/api/playbook-schedules${buildQuery({
      keyword: query.keyword,
      playbookId: query.playbookId,
      scheduleType: query.scheduleType,
      enabled: query.enabled,
      page: query.page,
      pageSize: query.pageSize,
    })}`,
  );
}

export function createPlaybookSchedule(
  payload: CreatePlaybookScheduleRequest,
): Promise<PlaybookScheduleItem> {
  return apiRequest<PlaybookScheduleItem>("/api/playbook-schedules", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updatePlaybookSchedule(
  id: string,
  payload: UpdatePlaybookScheduleRequest,
): Promise<PlaybookScheduleItem> {
  return apiRequest<PlaybookScheduleItem>(
    `/api/playbook-schedules/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

export function deletePlaybookSchedule(id: string): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>(
    `/api/playbook-schedules/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
}

export function triggerPlaybookSchedule(
  id: string,
): Promise<{ executionId: string; traceId: string }> {
  return apiRequest<{ executionId: string; traceId: string }>(
    `/api/playbook-schedules/${encodeURIComponent(id)}/trigger`,
    { method: "POST" },
  );
}
