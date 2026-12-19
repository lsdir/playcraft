import {
  type CronScheduleConfig,
  type IntervalScheduleConfig,
  type OnceScheduleConfig,
  SCHEDULE_TYPES,
  type ScheduleConfig,
  type ScheduleType,
} from "@pc/shared";
import { getNextMillis } from "bullmq";
import { AppError } from "../errors.ts";

export const DEFAULT_TIMEZONE = "Asia/Shanghai";
export const MIN_INTERVAL_MS = 1000;
export const MAX_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;

export function parseScheduleType(raw: unknown): ScheduleType {
  if (
    typeof raw !== "string" ||
    !SCHEDULE_TYPES.includes(raw as ScheduleType)
  ) {
    throw new AppError(400, "INVALID_SCHEDULE_TYPE", "不支持的调度类型");
  }
  return raw as ScheduleType;
}

export function validateScheduleConfig(
  type: ScheduleType,
  raw: unknown,
): ScheduleConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError(400, "INVALID_SCHEDULE_CONFIG", "调度配置格式不正确");
  }

  const obj = raw as Record<string, unknown>;

  if (type === "cron") {
    return validateCronConfig(obj);
  }
  if (type === "interval") {
    return validateIntervalConfig(obj);
  }
  return validateOnceConfig(obj);
}

function validateCronConfig(obj: Record<string, unknown>): CronScheduleConfig {
  const pattern =
    typeof obj.pattern === "string"
      ? obj.pattern.trim().replace(/\s+/g, " ")
      : "";
  if (!pattern) {
    throw new AppError(400, "INVALID_CRON_EXPRESSION", "Cron 表达式不能为空");
  }

  const timezone =
    typeof obj.timezone === "string" && obj.timezone.trim()
      ? obj.timezone.trim()
      : DEFAULT_TIMEZONE;

  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    throw new AppError(400, "INVALID_TIMEZONE", "无效的时区标识");
  }

  try {
    const next = getNextMillis(Date.now(), { pattern, tz: timezone });
    if (next === undefined) {
      throw new AppError(
        400,
        "INVALID_CRON_EXPRESSION",
        "Cron 表达式无法计算出下一次执行时间",
      );
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(400, "INVALID_CRON_EXPRESSION", "Cron 表达式格式不正确");
  }

  return { pattern, timezone };
}

function validateIntervalConfig(
  obj: Record<string, unknown>,
): IntervalScheduleConfig {
  const everyMs = Number(obj.everyMs);
  if (
    !Number.isInteger(everyMs) ||
    everyMs < MIN_INTERVAL_MS ||
    everyMs > MAX_INTERVAL_MS
  ) {
    throw new AppError(
      400,
      "INVALID_INTERVAL",
      "固定间隔需为 1000 毫秒至 30 天之间的整数",
    );
  }
  return { everyMs };
}

function validateOnceConfig(obj: Record<string, unknown>): OnceScheduleConfig {
  const raw = typeof obj.runAt === "string" ? obj.runAt.trim() : "";
  const parsed = raw ? new Date(raw) : null;
  if (!parsed || Number.isNaN(parsed.getTime())) {
    throw new AppError(400, "INVALID_RUN_AT", "单次执行时间格式不正确");
  }
  return { runAt: parsed.toISOString() };
}
