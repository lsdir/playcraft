import type { AppCredentialService } from "../app-credential/service.ts";
import type { AuthService } from "../auth/service.ts";
import type { OAuthService } from "../oauth/service.ts";
import type { PlaybookExecutionRepository } from "../playbook/execution-repository.ts";
import type { SchedulerService } from "./service.ts";
import { DEFAULT_TIMEZONE } from "./validation.ts";

export const SESSION_CLEANUP_JOB_CODE = "session.cleanup";
export const PLAYBOOK_INVOCATION_CLEANUP_JOB_CODE =
  "playbook_invocation.cleanup";
export const APP_CREDENTIAL_LOG_CLEANUP_JOB_CODE = "app_credential_log.cleanup";
const DEFAULT_EXECUTION_RETENTION_DAYS = 30;
const DEFAULT_CREDENTIAL_LOG_RETENTION_DAYS = 30;

export function registerBuiltinJobs(
  scheduler: SchedulerService,
  authService: AuthService,
  playbookExecutionRepository?: PlaybookExecutionRepository,
  appCredentialService?: AppCredentialService,
  oauthService?: OAuthService,
): void {
  scheduler.register({
    code: SESSION_CLEANUP_JOB_CODE,
    name: "清理过期会话",
    description: "定期清理数据库中已过期的用户登录会话与 OAuth 令牌记录",
    scheduleType: "cron",
    scheduleConfig: {
      pattern: "0 * * * *",
      timezone: DEFAULT_TIMEZONE,
    },
    enabled: true,
    async handler() {
      const deletedSessions = await authService.cleanupExpiredSessions();
      const deletedOAuthTokens = oauthService
        ? await oauthService.cleanupExpiredTokens()
        : 0;
      return { deletedSessions, deletedOAuthTokens };
    },
  });

  if (playbookExecutionRepository) {
    scheduler.register({
      code: PLAYBOOK_INVOCATION_CLEANUP_JOB_CODE,
      name: "清理过期剧本执行记录",
      description: `定期清理超过 ${DEFAULT_EXECUTION_RETENTION_DAYS} 天的剧本执行审计记录`,
      scheduleType: "cron",
      scheduleConfig: {
        pattern: "0 3 * * *",
        timezone: DEFAULT_TIMEZONE,
      },
      enabled: true,
      async handler() {
        const cutoff = new Date(
          Date.now() - DEFAULT_EXECUTION_RETENTION_DAYS * 24 * 60 * 60 * 1000,
        );
        const deletedExecutions =
          await playbookExecutionRepository.deleteOlderThan(cutoff);
        return {
          deletedExecutions,
          retentionDays: DEFAULT_EXECUTION_RETENTION_DAYS,
        };
      },
    });
  }

  if (appCredentialService) {
    scheduler.register({
      code: APP_CREDENTIAL_LOG_CLEANUP_JOB_CODE,
      name: "清理过期应用凭证调用日志",
      description: `定期清理超过 ${DEFAULT_CREDENTIAL_LOG_RETENTION_DAYS} 天的应用凭证调用审计日志`,
      scheduleType: "cron",
      scheduleConfig: {
        pattern: "30 3 * * *",
        timezone: DEFAULT_TIMEZONE,
      },
      enabled: true,
      async handler() {
        const cutoff = new Date(
          Date.now() -
            DEFAULT_CREDENTIAL_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000,
        );
        const deletedLogs =
          await appCredentialService.cleanupExpiredLogs(cutoff);
        return {
          deletedLogs,
          retentionDays: DEFAULT_CREDENTIAL_LOG_RETENTION_DAYS,
        };
      },
    });
  }
}
