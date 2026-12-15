import type {
  PaginatedResult,
  ScheduledJobItem,
  ScheduledJobLogItem,
} from "@af/shared";
import type { LightMyRequestResponse } from "fastify";
import { describe, expect, it } from "vitest";
import { buildApp } from "../app.ts";
import {
  SYSTEM_ADMIN_DEFAULT_PASSWORD,
  bootstrapAuthData,
} from "../auth/bootstrap.ts";
import { InMemoryAuthRepository } from "../auth/in-memory-repository.ts";
import { AuthService } from "../auth/service.ts";
import { SESSION_COOKIE_NAME, hashSessionToken } from "../auth/session.ts";
import { InMemoryOperationLogRepository } from "../operation-log/in-memory-repository.ts";
import { InMemoryObjectStorage } from "../storage/object-storage.ts";
import {
  SESSION_CLEANUP_JOB_CODE,
  registerBuiltinJobs,
} from "./builtin-jobs.ts";
import { InMemoryJobScheduler } from "./engine.ts";
import { InMemoryScheduledJobRepository } from "./in-memory-repository.ts";
import { SchedulerService } from "./service.ts";

function extractSessionCookie(response: LightMyRequestResponse): string {
  const match = response.cookies.find((c) => c.name === SESSION_COOKIE_NAME);
  if (!match) {
    throw new Error(`Expected ${SESSION_COOKIE_NAME} cookie in response`);
  }
  return `${match.name}=${match.value}`;
}

async function createSchedulerTestServer() {
  const authRepo = new InMemoryAuthRepository();
  const storage = new InMemoryObjectStorage();
  const operationLogRepository = new InMemoryOperationLogRepository();
  const jobRepo = new InMemoryScheduledJobRepository();
  const jobScheduler = new InMemoryJobScheduler();

  await bootstrapAuthData(authRepo);
  const authService = new AuthService(authRepo, 7, storage);
  const schedulerService = new SchedulerService(
    jobRepo,
    jobScheduler,
    "test-worker:1",
  );
  registerBuiltinJobs(schedulerService, authService);
  await schedulerService.start();

  const app = buildApp({
    authService,
    operationLogRepository,
    schedulerService,
    logger: false,
  });

  return { app, authRepo, jobScheduler, schedulerService };
}

describe("scheduled jobs routes and execution", () => {
  it("seeds session.cleanup, supports updating schedules, manual trigger with logs, and RBAC", async () => {
    const { app, authRepo, jobScheduler } = await createSchedulerTestServer();

    try {
      const loginRes = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: {
          username: "admin",
          password: SYSTEM_ADMIN_DEFAULT_PASSWORD,
        },
      });
      const adminId = loginRes.json().user.id as string;
      const adminCookie = extractSessionCookie(loginRes);

      await app.inject({
        method: "POST",
        url: "/api/auth/change-password",
        headers: { cookie: adminCookie },
        payload: {
          currentPassword: SYSTEM_ADMIN_DEFAULT_PASSWORD,
          newPassword: "new-admin-password",
        },
      });

      // 1. Built-in session.cleanup job is seeded and synced to scheduler.
      const listRes = await app.inject({
        method: "GET",
        url: "/api/admin/jobs?page=1&pageSize=10",
        headers: { cookie: adminCookie },
      });
      expect(listRes.statusCode).toBe(200);
      const listBody = listRes.json() as PaginatedResult<ScheduledJobItem>;
      expect(listBody.total).toBe(1);
      const cleanupJob = listBody.items[0];
      expect(cleanupJob?.code).toBe(SESSION_CLEANUP_JOB_CODE);
      expect(cleanupJob?.scheduleType).toBe("cron");
      expect(cleanupJob?.nextRunAt).toBeTruthy();
      expect(jobScheduler.syncedJobs.has(SESSION_CLEANUP_JOB_CODE)).toBe(true);

      // 2. Insert an expired session and trigger cleanup manually.
      await authRepo.createSession(
        adminId,
        hashSessionToken("stale-session-token"),
        new Date(Date.now() - 60_000),
        null,
      );

      const triggerRes = await app.inject({
        method: "POST",
        url: `/api/admin/jobs/${cleanupJob?.id}/trigger`,
        headers: { cookie: adminCookie },
      });
      expect(triggerRes.statusCode).toBe(200);
      expect(triggerRes.json().job.lastStatus).toBe("success");

      // 3. Verify execution log recorded workerId, manual trigger, and deletedSessions summary.
      const logsRes = await app.inject({
        method: "GET",
        url: `/api/admin/jobs/${cleanupJob?.id}/logs?page=1&pageSize=10`,
        headers: { cookie: adminCookie },
      });
      expect(logsRes.statusCode).toBe(200);
      const logsBody = logsRes.json() as PaginatedResult<ScheduledJobLogItem>;
      expect(logsBody.total).toBe(1);
      expect(logsBody.items[0]).toMatchObject({
        jobCode: SESSION_CLEANUP_JOB_CODE,
        triggerType: "manual",
        status: "success",
        workerId: "test-worker:1",
        summary: { deletedSessions: 1 },
      });

      // 4. Switch scheduleType to interval and pause -> removed from active scheduler.
      const updateRes = await app.inject({
        method: "PATCH",
        url: `/api/admin/jobs/${cleanupJob?.id}`,
        headers: { cookie: adminCookie },
        payload: {
          scheduleType: "interval",
          scheduleConfig: { everyMs: 60_000 },
          enabled: false,
        },
      });
      expect(updateRes.statusCode).toBe(200);
      expect(updateRes.json().job.scheduleType).toBe("interval");
      expect(updateRes.json().job.enabled).toBe(false);
      expect(updateRes.json().job.nextRunAt).toBeNull();
      expect(jobScheduler.syncedJobs.has(SESSION_CLEANUP_JOB_CODE)).toBe(false);

      // 5. Switch to once schedule and simulate scheduled run -> auto-disables after execution.
      const onceRes = await app.inject({
        method: "PATCH",
        url: `/api/admin/jobs/${cleanupJob?.id}`,
        headers: { cookie: adminCookie },
        payload: {
          scheduleType: "once",
          scheduleConfig: {
            runAt: new Date(Date.now() + 60_000).toISOString(),
          },
          enabled: true,
        },
      });
      expect(onceRes.statusCode).toBe(200);
      await jobScheduler.runScheduled(onceRes.json().job as ScheduledJobItem);

      const afterOnce = await app.inject({
        method: "GET",
        url: "/api/admin/jobs?code=session.cleanup",
        headers: { cookie: adminCookie },
      });
      expect(afterOnce.json().items[0].enabled).toBe(false);

      // 6. Audit logs captured job.trigger and job.update.
      const auditRes = await app.inject({
        method: "GET",
        url: "/api/admin/operation-logs?action=job.trigger",
        headers: { cookie: adminCookie },
      });
      expect(auditRes.statusCode).toBe(200);
      expect(auditRes.json().total).toBe(1);

      // 7. RBAC: user without job:read gets 403.
      const createUserRes = await app.inject({
        method: "POST",
        url: "/api/admin/users",
        headers: { cookie: adminCookie },
        payload: { username: "job_guest", nickName: "Guest" },
      });
      const guestTempPwd = createUserRes.json().temporaryPassword as string;
      const guestLogin = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "job_guest", password: guestTempPwd },
      });
      const guestCookie = extractSessionCookie(guestLogin);
      await app.inject({
        method: "POST",
        url: "/api/auth/change-password",
        headers: { cookie: guestCookie },
        payload: {
          currentPassword: guestTempPwd,
          newPassword: "guest-new-password",
        },
      });

      const deniedRes = await app.inject({
        method: "GET",
        url: "/api/admin/jobs",
        headers: { cookie: guestCookie },
      });
      expect(deniedRes.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });
});
