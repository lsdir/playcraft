import type { AuthService } from "../auth/service.ts";
import type { SchedulerService } from "./service.ts";
import { DEFAULT_TIMEZONE } from "./validation.ts";

export const SESSION_CLEANUP_JOB_CODE = "session.cleanup";

export function registerBuiltinJobs(
  scheduler: SchedulerService,
  authService: AuthService,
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
}
