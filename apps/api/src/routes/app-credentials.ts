import type {
  AppCredentialItem,
  AppCredentialLogItem,
  AppCredentialLogOutcome,
  AppCredentialStatusFilter,
  CreateAppCredentialRequest,
  CreateAppCredentialResponse,
  PaginatedResult,
  PlaybookAppCredentialGrantItem,
  UpdateAppCredentialRequest,
} from "@pc/shared";
import type { FastifyInstance } from "fastify";
import type { AppCredentialService } from "../app-credential/service.ts";
import { type AuthGuards, requireTenantId } from "../auth/guards.ts";

export interface AppCredentialRoutesOptions {
  readonly appCredentialService: AppCredentialService;
  readonly guards: AuthGuards;
}

interface ListCredentialsQuerystring {
  keyword?: string;
  status?: string;
  page?: string;
  pageSize?: string;
}

interface ListCredentialLogsQuerystring {
  outcome?: string;
  playbookCode?: string;
  traceId?: string;
  from?: string;
  to?: string;
  page?: string;
  pageSize?: string;
}

export function registerAppCredentialRoutes(
  app: FastifyInstance,
  options: AppCredentialRoutesOptions,
): void {
  const { appCredentialService, guards } = options;

  app.get<{ Querystring: ListCredentialsQuerystring }>(
    "/api/app-credentials",
    { preHandler: guards.requirePermission("app_credential:read") },
    async (request): Promise<PaginatedResult<AppCredentialItem>> => {
      const tenantId = requireTenantId(request);
      const { keyword, status, page, pageSize } = request.query;
      return appCredentialService.listCredentials(tenantId, {
        keyword,
        status: status as AppCredentialStatusFilter | undefined,
        page: page ? Number(page) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    "/api/app-credentials/:id",
    { preHandler: guards.requirePermission("app_credential:read") },
    async (request): Promise<{ credential: AppCredentialItem }> => {
      const tenantId = requireTenantId(request);
      const credential = await appCredentialService.getCredential(
        tenantId,
        request.params.id,
      );
      return { credential };
    },
  );

  app.post<{ Body: CreateAppCredentialRequest }>(
    "/api/app-credentials",
    {
      preHandler: guards.requirePermission("app_credential:write"),
      config: {
        audit: {
          action: "app_credential.create",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<CreateAppCredentialResponse> => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      const created = await appCredentialService.createCredential(
        tenantId,
        username,
        request.body ?? ({} as CreateAppCredentialRequest),
      );
      return reply.status(201).send(created);
    },
  );

  app.patch<{ Params: { id: string }; Body: UpdateAppCredentialRequest }>(
    "/api/app-credentials/:id",
    {
      preHandler: guards.requirePermission("app_credential:write"),
      config: {
        audit: {
          action: "app_credential.update",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<{ credential: AppCredentialItem }> => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      const credential = await appCredentialService.updateCredential(
        tenantId,
        request.params.id,
        username,
        request.body ?? {},
      );
      return { credential };
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/app-credentials/:id",
    {
      preHandler: guards.requirePermission("app_credential:write"),
      config: {
        audit: {
          action: "app_credential.delete",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<void> => {
      const tenantId = requireTenantId(request);
      await appCredentialService.deleteCredential(tenantId, request.params.id);
      return reply.status(204).send();
    },
  );

  app.get<{
    Params: { id: string };
    Querystring: ListCredentialLogsQuerystring;
  }>(
    "/api/app-credentials/:id/logs",
    { preHandler: guards.requirePermission("app_credential:read") },
    async (request): Promise<PaginatedResult<AppCredentialLogItem>> => {
      const tenantId = requireTenantId(request);
      await appCredentialService.getCredential(tenantId, request.params.id);
      return appCredentialService.listLogs(tenantId, {
        credentialId: request.params.id,
        outcome: request.query.outcome as AppCredentialLogOutcome | undefined,
        playbookCode: request.query.playbookCode,
        traceId: request.query.traceId,
        from: request.query.from,
        to: request.query.to,
        page: request.query.page ? Number(request.query.page) : undefined,
        pageSize: request.query.pageSize
          ? Number(request.query.pageSize)
          : undefined,
      });
    },
  );

  // Reverse playbook-side app credential grants management
  app.get<{ Params: { id: string } }>(
    "/api/playbooks/:id/app-credentials",
    { preHandler: guards.requirePermission("app_credential:read") },
    async (request): Promise<{ items: PlaybookAppCredentialGrantItem[] }> => {
      const tenantId = requireTenantId(request);
      const items = await appCredentialService.listPlaybookGrants(
        tenantId,
        request.params.id,
      );
      return { items };
    },
  );

  app.post<{ Params: { id: string }; Body: { credentialId?: string } }>(
    "/api/playbooks/:id/app-credentials",
    {
      preHandler: guards.requirePermission("app_credential:write"),
      config: {
        audit: {
          action: "app_credential.grant_playbook",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<{ items: PlaybookAppCredentialGrantItem[] }> => {
      const tenantId = requireTenantId(request);
      const items = await appCredentialService.grantPlaybookToCredential(
        tenantId,
        request.params.id,
        request.body?.credentialId ?? "",
      );
      return { items };
    },
  );

  app.delete<{ Params: { id: string; credentialId: string } }>(
    "/api/playbooks/:id/app-credentials/:credentialId",
    {
      preHandler: guards.requirePermission("app_credential:write"),
      config: {
        audit: {
          action: "app_credential.revoke_playbook",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<{ items: PlaybookAppCredentialGrantItem[] }> => {
      const tenantId = requireTenantId(request);
      const items = await appCredentialService.revokePlaybookFromCredential(
        tenantId,
        request.params.id,
        request.params.credentialId,
      );
      return { items };
    },
  );
}
