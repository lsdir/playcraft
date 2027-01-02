import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import type { HealthResponse } from "@pc/shared";
import Fastify, { type FastifyInstance } from "fastify";
import type { AgentBuildService } from "./agent-build/service.ts";
import type { AppCredentialService } from "./app-credential/service.ts";
import { createAuthGuards } from "./auth/guards.ts";
import type { LoginRateLimiter } from "./auth/rate-limit.ts";
import type { AuthService } from "./auth/service.ts";
import type { ConnectorService } from "./connector/service.ts";
import type { DashboardRepository } from "./dashboard/repository.ts";
import { sendErrorHandler } from "./errors.ts";
import type { ModelService } from "./model/service.ts";
import type { OAuthService } from "./oauth/service.ts";
import { registerOperationLogHooks } from "./operation-log/plugin.ts";
import type { OperationLogRepository } from "./operation-log/repository.ts";
import type { PlaybookScheduleService } from "./playbook-schedule/service.ts";
import type { PlaybookExecutionRepository } from "./playbook/execution-repository.ts";
import type { PlaybookService } from "./playbook/service.ts";
import type { PortalAgentService } from "./portal-agent/service.ts";
import { registerAgentBuildRoutes } from "./routes/agent-build.ts";
import { registerAppCredentialRoutes } from "./routes/app-credentials.ts";
import { registerAuthRoutes } from "./routes/auth.ts";
import { registerCliDistributionRoutes } from "./routes/cli-distribution.ts";
import { registerConnectorRoutes } from "./routes/connectors.ts";
import { registerDashboardRoutes } from "./routes/dashboard.ts";
import { registerExternalPlaybookRoutes } from "./routes/external-playbooks.ts";
import { registerInternalPlaybookRoutes } from "./routes/internal-playbooks.ts";
import { registerJobRoutes } from "./routes/jobs.ts";
import { registerMemberRoutes } from "./routes/members.ts";
import { registerModelRoutes } from "./routes/models.ts";
import { registerOAuthRoutes } from "./routes/oauth.ts";
import { registerOperationLogRoutes } from "./routes/operation-logs.ts";
import { registerPlaybookExecutionRoutes } from "./routes/playbook-executions.ts";
import { registerPlaybookScheduleRoutes } from "./routes/playbook-schedules.ts";
import { registerPlaybookRoutes } from "./routes/playbooks.ts";
import { registerPortalAgentRoutes } from "./routes/portal-agent.ts";
import { registerRoleRoutes } from "./routes/roles.ts";
import { registerTenantRoutes } from "./routes/tenants.ts";
import { registerUserRoutes } from "./routes/users.ts";
import { registerVariableRoutes } from "./routes/variables.ts";
import type { SchedulerService } from "./scheduler/service.ts";
import type { VariableService } from "./variable/service.ts";

export interface BuildAppOptions {
  readonly authService?: AuthService;
  readonly loginRateLimiter?: LoginRateLimiter;
  readonly operationLogRepository?: OperationLogRepository;
  readonly schedulerService?: SchedulerService;
  readonly modelService?: ModelService;
  readonly playbookService?: PlaybookService;
  readonly playbookExecutionRepository?: PlaybookExecutionRepository;
  readonly playbookCallbackSecret?: string;
  readonly externalMaxTimeoutMs?: number;
  readonly connectorService?: ConnectorService;
  readonly agentBuildService?: AgentBuildService;
  readonly appCredentialService?: AppCredentialService;
  readonly oauthService?: OAuthService;
  readonly variableService?: VariableService;
  readonly dashboardRepository?: DashboardRepository;
  readonly portalAgentService?: PortalAgentService;
  readonly playbookScheduleService?: PlaybookScheduleService;
  readonly isProduction?: boolean;
  readonly trustProxy?: boolean | string | string[];
  readonly checkReady?: () => Promise<{ ok: boolean; detail?: string }>;
  readonly logger?: boolean;
}

export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const app = Fastify({
    logger: options.logger ?? true,
    ...(options.trustProxy !== undefined
      ? { trustProxy: options.trustProxy }
      : {}),
  });

  app.setErrorHandler(sendErrorHandler);
  app.decorateRequest("authUser", undefined);
  app.decorateRequest("sessionId", undefined);
  app.decorateRequest("tenantId", undefined);
  void app.register(cookie);
  void app.register(multipart, {
    limits: {
      fileSize: 2 * 1024 * 1024,
      files: 1,
    },
  });

  if (options.operationLogRepository) {
    registerOperationLogHooks(app, options.operationLogRepository);
  }

  app.get("/health", async (): Promise<HealthResponse> => {
    return { status: "ok" };
  });

  app.get("/ready", async (_request, reply) => {
    if (!options.checkReady) {
      return { status: "ok" };
    }
    const status = await options.checkReady();
    if (!status.ok) {
      return reply.code(503).send({
        status: "not_ready",
        ...(status.detail ? { detail: status.detail } : {}),
      });
    }
    return { status: "ok" };
  });

  if (options.authService) {
    const guards = createAuthGuards(options.authService);
    registerAuthRoutes(app, {
      authService: options.authService,
      guards,
      isProduction: options.isProduction ?? false,
      loginRateLimiter: options.loginRateLimiter,
    });
    registerUserRoutes(app, {
      authService: options.authService,
      guards,
    });
    registerMemberRoutes(app, {
      authService: options.authService,
      guards,
    });
    registerRoleRoutes(app, {
      authService: options.authService,
      guards,
    });
    registerTenantRoutes(app, {
      authService: options.authService,
      guards,
    });
    if (options.operationLogRepository) {
      registerOperationLogRoutes(app, {
        operationLogRepository: options.operationLogRepository,
        guards,
      });
    }
    if (options.schedulerService) {
      registerJobRoutes(app, {
        schedulerService: options.schedulerService,
        guards,
      });
    }
    if (options.modelService) {
      registerModelRoutes(app, {
        modelService: options.modelService,
        guards,
      });
    }
    if (options.playbookService) {
      registerPlaybookRoutes(app, {
        playbookService: options.playbookService,
        agentBuildService: options.agentBuildService,
        guards,
      });
      if (options.playbookCallbackSecret) {
        registerInternalPlaybookRoutes(app, {
          playbookService: options.playbookService,
          modelService: options.modelService,
          callbackSecret: options.playbookCallbackSecret,
        });
      }
    }
    if (options.playbookExecutionRepository) {
      registerPlaybookExecutionRoutes(app, {
        playbookExecutionRepository: options.playbookExecutionRepository,
        playbookService: options.playbookService,
        guards,
      });
    }
    if (options.connectorService) {
      registerConnectorRoutes(app, {
        connectorService: options.connectorService,
        agentBuildService: options.agentBuildService,
        guards,
      });
    }
    if (options.agentBuildService) {
      registerAgentBuildRoutes(app, {
        agentBuildService: options.agentBuildService,
        guards,
      });
    }
    if (options.appCredentialService) {
      registerAppCredentialRoutes(app, {
        appCredentialService: options.appCredentialService,
        guards,
      });
    }
    if (options.oauthService) {
      registerOAuthRoutes(app, {
        oauthService: options.oauthService,
        guards,
      });
    }
    if (options.variableService) {
      registerVariableRoutes(app, {
        variableService: options.variableService,
        guards,
      });
    }
    if (options.dashboardRepository) {
      registerDashboardRoutes(app, {
        dashboardRepository: options.dashboardRepository,
        guards,
      });
    }
    if (options.portalAgentService) {
      registerPortalAgentRoutes(app, {
        portalAgentService: options.portalAgentService,
        guards,
      });
    }
    if (options.playbookScheduleService) {
      registerPlaybookScheduleRoutes(app, {
        playbookScheduleService: options.playbookScheduleService,
        guards,
      });
    }
  }

  if (
    (options.appCredentialService || options.oauthService) &&
    options.playbookService
  ) {
    registerExternalPlaybookRoutes(app, {
      appCredentialService: options.appCredentialService,
      oauthService: options.oauthService,
      playbookService: options.playbookService,
      connectorService: options.connectorService,
      modelService: options.modelService,
      maxTimeoutMs: options.externalMaxTimeoutMs,
    });
  }

  registerCliDistributionRoutes(app, {
    isProduction: options.isProduction ?? false,
    trustProxy: Boolean(options.trustProxy),
  });

  return app;
}
