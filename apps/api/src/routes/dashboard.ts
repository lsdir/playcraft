import {
  DASHBOARD_RANGES,
  type DashboardOverview,
  type DashboardRange,
  type PermissionCode,
  isSystemAdmin,
} from "@pc/shared";
import type { FastifyInstance } from "fastify";
import { type AuthGuards, requireTenantId } from "../auth/guards.ts";
import {
  type DashboardRepository,
  resolveDashboardWindow,
} from "../dashboard/repository.ts";
import { AppError } from "../errors.ts";

export interface DashboardRoutesOptions {
  readonly dashboardRepository: DashboardRepository;
  readonly guards: AuthGuards;
}

function parseRange(raw: string | undefined): DashboardRange {
  const trimmed = raw?.trim();
  if (!trimmed) return "7d";
  if ((DASHBOARD_RANGES as readonly string[]).includes(trimmed)) {
    return trimmed as DashboardRange;
  }
  throw new AppError(400, "INVALID_DASHBOARD_RANGE", "非法的时间范围");
}

function hasAccess(
  user:
    | {
        readonly username: string;
        readonly permissions: readonly PermissionCode[];
      }
    | undefined,
  permission: PermissionCode,
): boolean {
  if (!user) return false;
  return isSystemAdmin(user.username) || user.permissions.includes(permission);
}

export function registerDashboardRoutes(
  app: FastifyInstance,
  options: DashboardRoutesOptions,
): void {
  const { dashboardRepository, guards } = options;

  app.get<{ Querystring: { range?: string } }>(
    "/api/dashboard/overview",
    { preHandler: guards.requireActiveSession },
    async (request): Promise<DashboardOverview> => {
      const tenantId = requireTenantId(request);
      const range = parseRange(request.query.range);
      const window = resolveDashboardWindow(range);
      const user = request.authUser;

      const canExec = hasAccess(user, "playbook_execution:read");
      const canPlaybook = hasAccess(user, "playbook:read");
      const canConnector = hasAccess(user, "connector:read");
      const canModel = hasAccess(user, "model:read");

      const [executions, playbooks, connectors, models] = await Promise.all([
        canExec
          ? dashboardRepository.getExecutionMetrics(tenantId, window)
          : Promise.resolve(null),
        canPlaybook
          ? dashboardRepository.getPlaybookMetrics(tenantId)
          : Promise.resolve(null),
        canConnector
          ? dashboardRepository.getConnectorMetrics(tenantId)
          : Promise.resolve(null),
        canModel
          ? dashboardRepository.getModelMetrics(tenantId)
          : Promise.resolve(null),
      ]);

      return {
        range: window.range,
        from: window.from.toISOString(),
        to: window.to.toISOString(),
        executions,
        playbooks,
        connectors,
        models,
      };
    },
  );
}
