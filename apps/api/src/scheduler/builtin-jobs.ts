import type { AuthService } from "../auth/service.ts";
import type { PlaybookExecutionRepository } from "../playbook/execution-repository.ts";
import type { SchedulerService } from "./service.ts";
import { DEFAULT_TIMEZONE } from "./validation.ts";

export const SESSION_CLEANUP_JOB_CODE = "session.cleanup";
export const PLAYBOOK_INVOCATION_CLEANUP_JOB_CODE =
  "playbook_invocation.cleanup";
const DEFAULT_EXECUTION_RETENTION_DAYS = 30;

export function registerBuiltinJobs(
  scheduler: SchedulerService,
  authService: AuthService,
  playbookExecutionRepository?: PlaybookExecutionRepository,
): void {
  scheduler.register({
    code: SESSION_CLEANUP_JOB_CODE,
    name: "清理过期会话",
    description: "定期清理数据库中已过期的用户登录会话记录",
    scheduleType: "cron",
    scheduleConfig: {
      pattern: "0 * * * *",
      timezone: DEFAULT_TIMEZONE,
    },
    enabled: true,
    async handler() {
      const deletedSessions = await authService.cleanupExpiredSessions();
      return { deletedSessions };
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
}
