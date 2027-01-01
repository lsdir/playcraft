import type { DashboardOverview, DashboardRange } from "@pc/shared";
import { apiRequest } from "./client.ts";

export function getDashboardOverview(
  range: DashboardRange = "7d",
): Promise<DashboardOverview> {
  const qs = new URLSearchParams({ range }).toString();
  return apiRequest<DashboardOverview>(`/api/dashboard/overview?${qs}`);
}
