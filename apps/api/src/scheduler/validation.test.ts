import { describe, expect, it } from "vitest";
import { buildOnceJobId } from "./engine.ts";
import { parseScheduleType, validateScheduleConfig } from "./validation.ts";

describe("scheduler validation", () => {
  it("validates cron, interval, and once schedule configs", () => {
    expect(parseScheduleType("cron")).toBe("cron");
    expect(
      validateScheduleConfig("cron", {
        pattern: "  0   * * * *  ",
        timezone: "Asia/Shanghai",
      }),
    ).toEqual({
      pattern: "0 * * * *",
      timezone: "Asia/Shanghai",
    });

    expect(
      validateScheduleConfig("cron", {
        pattern: "0 * * * * ?",
        timezone: "Asia/Shanghai",
      }),
    ).toEqual({
      pattern: "0 * * * * ?",
      timezone: "Asia/Shanghai",
    });

    expect(
      validateScheduleConfig("cron", {
        pattern: "0 9 * * MON-FRI",
        timezone: "Asia/Shanghai",
      }),
    ).toEqual({
      pattern: "0 9 * * MON-FRI",
      timezone: "Asia/Shanghai",
    });

    expect(
      validateScheduleConfig("cron", {
        pattern: "@hourly",
        timezone: "Asia/Shanghai",
      }),
    ).toEqual({
      pattern: "@hourly",
      timezone: "Asia/Shanghai",
    });

    expect(
      validateScheduleConfig("cron", {
        pattern: "0 0 L * *",
        timezone: "Asia/Shanghai",
      }),
    ).toEqual({
      pattern: "0 0 L * *",
      timezone: "Asia/Shanghai",
    });

    expect(validateScheduleConfig("interval", { everyMs: 30_000 })).toEqual({
      everyMs: 30_000,
    });

    expect(
      validateScheduleConfig("once", { runAt: "2026-12-12T03:00:00Z" }),
    ).toEqual({
      runAt: "2026-12-12T03:00:00.000Z",
    });
  });

  it("rejects invalid schedule types, cron expressions, timezones, intervals, and runAt", () => {
    expect(() => parseScheduleType("weekly")).toThrow();
    expect(() =>
      validateScheduleConfig("cron", { pattern: "not a cron" }),
    ).toThrow();
    expect(() =>
      validateScheduleConfig("cron", { pattern: "99 * * * *" }),
    ).toThrow();
    expect(() =>
      validateScheduleConfig("cron", {
        pattern: "0 * * * *",
        timezone: "Mars/Olympus",
      }),
    ).toThrow();
    expect(() =>
      validateScheduleConfig("interval", { everyMs: 500 }),
    ).toThrow();
    expect(() =>
      validateScheduleConfig("once", { runAt: "not-a-date" }),
    ).toThrow();
  });

  it("builds BullMQ-safe once jobIds without colons", () => {
    expect(buildOnceJobId("session.cleanup")).toBe("once__session.cleanup");
    expect(buildOnceJobId("ns:task")).not.toContain(":");
  });
});
