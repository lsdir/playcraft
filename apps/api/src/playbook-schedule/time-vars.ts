const DEFAULT_TIMEZONE = "Asia/Shanghai";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/**
 * Matches standard DataWorks scheduling parameter expressions:
 *   - `${bizdate}` (T-1 in yyyymmdd)
 *   - `$[yyyy-mm-dd]` / `$[yyyymmdd]`
 *   - `$[yyyy-mm-dd-7]` / `$[yyyymmdd+1]` (day offset)
 *   - `$[yyyymm-1]` (month offset when pattern has mm without dd)
 *   - `$[yyyy-mm-dd hh24:mi:ss]` (current timestamp)
 *   - `$[hh24miss-2/24]` (hour offset: N/24)
 *   - `$[yyyy-mm-dd hh24:mi:ss-30/1440]` (minute offset: N/1440)
 *
 * Uses `$[...]` / `${bizdate}` so it never collides with connector `{{app.KEY}}` syntax.
 */
const BIZDATE_PATTERN = /\$\{\s*bizdate\s*\}/gi;
const DATAWORKS_EXPR_PATTERN =
  /\$\[\s*([yYmMdDhH24iIsS: _/-]+?)(?:\s*([+-]\d+)(?:\/(24|1440))?)?\s*\]/g;

interface DateParts {
  yyyy: string;
  mm: string;
  dd: string;
  hh24: string;
  mi: string;
  ss: string;
}

function getDatePartsInTimezone(date: Date, timezone: string): DateParts {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  } catch {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: DEFAULT_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  }

  const map: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    map[part.type] = part.value;
  }
  const hour = map.hour === "24" ? "00" : (map.hour ?? "00");
  return {
    yyyy: map.year ?? "1970",
    mm: map.month ?? "01",
    dd: map.day ?? "01",
    hh24: hour,
    mi: map.minute ?? "00",
    ss: map.second ?? "00",
  };
}

function applyMonthOffset(base: Date, months: number, timezone: string): Date {
  const parts = getDatePartsInTimezone(base, timezone);
  const year = Number(parts.yyyy);
  const monthIdx = Number(parts.mm) - 1 + months;
  const shifted = new Date(Date.UTC(year, monthIdx, 1, 12, 0, 0));
  return shifted;
}

function formatDataWorksPattern(parts: DateParts, pattern: string): string {
  return pattern
    .replace(/yyyy/gi, parts.yyyy)
    .replace(/hh24/gi, parts.hh24)
    .replace(/mi/gi, parts.mi)
    .replace(/ss/gi, parts.ss)
    .replace(/dd/gi, parts.dd)
    .replace(/mm/gi, parts.mm);
}

export function resolveScheduleTimeString(
  raw: string,
  now: Date,
  timezone = DEFAULT_TIMEZONE,
): string {
  if (!raw.includes("${") && !raw.includes("$[")) return raw;

  const withBizdate = raw.replace(BIZDATE_PATTERN, () => {
    const yesterday = new Date(now.getTime() - DAY_MS);
    return formatDataWorksPattern(
      getDatePartsInTimezone(yesterday, timezone),
      "yyyymmdd",
    );
  });

  return withBizdate.replace(
    DATAWORKS_EXPR_PATTERN,
    (match, rawPattern: string, offsetStr?: string, divisor?: string) => {
      const pattern = rawPattern.trim();
      if (!/(yyyy|mm|dd|hh24|mi|ss)/i.test(pattern)) {
        return match;
      }

      const offset = offsetStr ? Number(offsetStr) : 0;
      let targetDate = now;
      if (offset !== 0) {
        if (divisor === "24") {
          targetDate = new Date(now.getTime() + offset * HOUR_MS);
        } else if (divisor === "1440") {
          targetDate = new Date(now.getTime() + offset * MINUTE_MS);
        } else if (/mm/i.test(pattern) && !/dd/i.test(pattern)) {
          targetDate = applyMonthOffset(now, offset, timezone);
        } else {
          targetDate = new Date(now.getTime() + offset * DAY_MS);
        }
      }

      return formatDataWorksPattern(
        getDatePartsInTimezone(targetDate, timezone),
        pattern,
      );
    },
  );
}

/**
 * Recursively resolves DataWorks-style scheduling parameters (`${bizdate}`,
 * `$[yyyy-mm-dd-1]`, `$[hh24:mi:ss-2/24]`, etc.) in a schedule's input JSON
 * using the trigger instant and schedule timezone.
 */
export function resolveScheduleInput(
  value: Record<string, unknown>,
  now: Date,
  timezone = DEFAULT_TIMEZONE,
): Record<string, unknown> {
  return resolveAny(value, now, timezone) as Record<string, unknown>;
}

function resolveAny(value: unknown, now: Date, timezone: string): unknown {
  if (typeof value === "string") {
    return resolveScheduleTimeString(value, now, timezone);
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveAny(item, now, timezone));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = resolveAny(v, now, timezone);
    }
    return out;
  }
  return value;
}
