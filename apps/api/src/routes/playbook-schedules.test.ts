import { describe, expect, it, vi } from "vitest";
import { InMemoryPlaybookScheduleRepository } from "../playbook-schedule/repository.ts";
import { PlaybookScheduleService } from "../playbook-schedule/service.ts";
import { resolveScheduleInput } from "../playbook-schedule/time-vars.ts";
import type { PlaybookService } from "../playbook/service.ts";

describe("PlaybookScheduleService", () => {
  it("creates, updates, triggers with triggerType/triggerId, and deletes schedules", async () => {
    const repo = new InMemoryPlaybookScheduleRepository(() => ({
      code: "daily_report",
      name: "日报生成",
      status: "published",
    }));
    const submitPublishedPlaybookByCode = vi.fn(async () => ({
      executionId: "exec-99",
      traceId: "trace-99",
      status: "pending" as const,
    }));
    const playbookService = {
      getPlaybookDetail: vi.fn(async (_tenantId: string, id: string) => ({
        id,
        code: "daily_report",
        name: "日报生成",
        status: "published",
      })),
      submitPublishedPlaybookByCode,
    } as unknown as PlaybookService;

    const service = new PlaybookScheduleService(repo, playbookService);

    const created = await service.createSchedule("t-1", "admin", {
      playbookId: "pb-1",
      name: "每日 9 点",
      description: "自动生成日报",
      scheduleType: "cron",
      scheduleConfig: { pattern: "0 9 * * *", timezone: "Asia/Shanghai" },
      input: { region: "cn" },
      enabled: true,
    });
    expect(created.name).toBe("每日 9 点");
    expect(created.nextRunAt).toBeTruthy();

    // Tenant isolation
    const t2List = await service.listSchedules({
      tenantId: "t-2",
      page: 1,
      pageSize: 20,
    });
    expect(t2List.total).toBe(0);

    // Manual trigger passes source=schedule and triggerType/triggerId
    const triggered = await service.triggerNow("t-1", created.id, "admin");
    expect(triggered.executionId).toBe("exec-99");
    expect(submitPublishedPlaybookByCode).toHaveBeenCalledWith(
      "t-1",
      "daily_report",
      {
        input: { region: "cn" },
        actorUsername: "admin",
        source: "schedule",
        triggerType: "schedule",
        triggerId: created.id,
      },
    );

    const reloaded = await service.getSchedule("t-1", created.id);
    expect(reloaded.lastExecutionId).toBe("exec-99");
    expect(reloaded.lastStatus).toBe("submitted");

    // Disable & delete
    const updated = await service.updateSchedule("t-1", created.id, "admin", {
      enabled: false,
    });
    expect(updated.enabled).toBe(false);
    expect(updated.nextRunAt).toBeNull();

    await service.deleteSchedule("t-1", created.id);
    await expect(service.getSchedule("t-1", created.id)).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("rejects creating a schedule for a draft playbook", async () => {
    const repo = new InMemoryPlaybookScheduleRepository();
    const playbookService = {
      getPlaybookDetail: vi.fn(async (_tenantId: string, id: string) => ({
        id,
        code: "draft_pb",
        name: "草稿剧本",
        status: "draft",
      })),
    } as unknown as PlaybookService;

    const service = new PlaybookScheduleService(repo, playbookService);
    await expect(
      service.createSchedule("t-1", "admin", {
        playbookId: "pb-draft",
        name: "无效规则",
        scheduleType: "interval",
        scheduleConfig: { everyMs: 60_000 },
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("resolves DataWorks-style scheduling time expressions in schedule input", () => {
    // 2027-01-02 18:30:00 UTC -> 2027-01-03 02:30:00 Asia/Shanghai
    const now = new Date("2027-01-02T18:30:00.000Z");
    const resolved = resolveScheduleInput(
      {
        bizdate: "${bizdate}",
        today: "$[yyyy-mm-dd]",
        todayCompact: "$[yyyymmdd]",
        yesterday: "$[yyyy-mm-dd-1]",
        weekAgo: "$[yyyymmdd-7]",
        lastMonth: "$[yyyymm-1]",
        twoHoursAgo: "$[yyyy-mm-dd hh24:mi:ss-2/24]",
        thirtyMinAgo: "$[hh24:mi:ss-30/1440]",
        nested: [{ date: "$[yyyy-mm-dd+1]" }],
        connectorVar: "{{feishu.TOKEN}}",
      },
      now,
      "Asia/Shanghai",
    );

    expect(resolved).toEqual({
      bizdate: "20270102",
      today: "2027-01-03",
      todayCompact: "20270103",
      yesterday: "2027-01-02",
      weekAgo: "20261227",
      lastMonth: "202612",
      twoHoursAgo: "2027-01-03 00:30:00",
      thirtyMinAgo: "02:00:00",
      nested: [{ date: "2027-01-04" }],
      connectorVar: "{{feishu.TOKEN}}",
    });
  });
});
