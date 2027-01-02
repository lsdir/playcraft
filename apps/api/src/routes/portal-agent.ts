import type {
  PortalAgentChatRequest,
  PortalAgentMessage,
  PortalAgentSessionSummary,
} from "@pc/shared";
import type { FastifyInstance } from "fastify";
import { type AuthGuards, requireTenantId } from "../auth/guards.ts";
import { AppError } from "../errors.ts";
import { runSseStream } from "../http/sse.ts";
import type { PortalAgentService } from "../portal-agent/service.ts";

export interface PortalAgentRoutesOptions {
  readonly portalAgentService: PortalAgentService;
  readonly guards: AuthGuards;
}

export function registerPortalAgentRoutes(
  app: FastifyInstance,
  options: PortalAgentRoutesOptions,
): void {
  const { portalAgentService, guards } = options;

  app.get(
    "/api/portal-agent/sessions",
    { preHandler: guards.requireActiveSession },
    async (request): Promise<{ items: PortalAgentSessionSummary[] }> => {
      const tenantId = requireTenantId(request);
      const user = request.authUser;
      if (!user) throw new AppError(401, "UNAUTHENTICATED", "请先登录");
      const items = await portalAgentService.listSessions(tenantId, user.id);
      return { items };
    },
  );

  app.get<{ Querystring: { sessionId?: string } }>(
    "/api/portal-agent/messages",
    { preHandler: guards.requireActiveSession },
    async (request): Promise<{ items: PortalAgentMessage[] }> => {
      const tenantId = requireTenantId(request);
      const user = request.authUser;
      if (!user) throw new AppError(401, "UNAUTHENTICATED", "请先登录");
      const items = await portalAgentService.listMessages(
        tenantId,
        user.id,
        request.query.sessionId,
      );
      return { items };
    },
  );

  app.delete<{ Querystring: { sessionId?: string } }>(
    "/api/portal-agent/messages",
    { preHandler: guards.requireActiveSession },
    async (request): Promise<{ ok: true }> => {
      const tenantId = requireTenantId(request);
      const user = request.authUser;
      if (!user) throw new AppError(401, "UNAUTHENTICATED", "请先登录");
      await portalAgentService.clearMessages(
        tenantId,
        user.id,
        request.query.sessionId,
      );
      return { ok: true };
    },
  );

  app.post<{ Body: PortalAgentChatRequest }>(
    "/api/portal-agent/chat/stream",
    { preHandler: guards.requireActiveSession },
    async (request, reply) => {
      const tenantId = requireTenantId(request);
      const user = request.authUser;
      if (!user) throw new AppError(401, "UNAUTHENTICATED", "请先登录");

      await runSseStream(request, reply, async ({ signal, writeEvent }) => {
        const message = await portalAgentService.streamChat(
          tenantId,
          user,
          {
            sessionId: request.body?.sessionId,
            message: request.body?.message ?? "",
            model: request.body?.model,
          },
          {
            signal,
            onStatus: (status) => writeEvent("status", { status }),
            onDelta: (delta) => writeEvent("delta", { delta }),
            onCard: (card) => writeEvent("card", { card }),
          },
        );
        writeEvent("done", { message });
      });
    },
  );
}
