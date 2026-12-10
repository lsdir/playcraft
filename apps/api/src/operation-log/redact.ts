const REDACTED_VALUE = "******";
const MAX_DEPTH = 8;
const MAX_STRING_LENGTH = 2048;
const MAX_ARRAY_ITEMS = 50;
const MAX_OBJECT_KEYS = 100;
const MAX_TOTAL_BYTES = 16 * 1024;

const GLOBAL_SENSITIVE_KEYS: ReadonlySet<string> = new Set([
  "password",
  "currentpassword",
  "newpassword",
  "temporarypassword",
  "passwordhash",
  "token",
  "sessiontoken",
  "accesstoken",
  "refreshtoken",
  "secret",
  "secretkey",
  "cookie",
  "authorization",
  "apikey",
]);

export function redactPayload(
  value: unknown,
  extraSensitiveKeys?: readonly string[],
): unknown | null {
  if (value === undefined || value === null) return null;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return null;

  const sensitiveKeys = buildSensitiveKeySet(extraSensitiveKeys);
  const sanitized = sanitizeValue(value, sensitiveKeys, 0);
  if (sanitized === null) return null;

  const serialized = JSON.stringify(sanitized);
  if (serialized && Buffer.byteLength(serialized, "utf8") > MAX_TOTAL_BYTES) {
    return {
      _truncated: true,
      maxBytes: MAX_TOTAL_BYTES,
    };
  }
  return sanitized;
}

function buildSensitiveKeySet(
  extraKeys?: readonly string[],
): ReadonlySet<string> {
  if (!extraKeys || extraKeys.length === 0) {
    return GLOBAL_SENSITIVE_KEYS;
  }
  const merged = new Set(GLOBAL_SENSITIVE_KEYS);
  for (const key of extraKeys) {
    const normalized = key.trim().toLowerCase();
    if (normalized) merged.add(normalized);
  }
  return merged;
}

function sanitizeValue(
  value: unknown,
  sensitiveKeys: ReadonlySet<string>,
  depth: number,
): unknown {
  if (value === null || value === undefined) return null;
  if (depth >= MAX_DEPTH) return "[TRUNCATED]";

  if (typeof value === "string") {
    return value.length > MAX_STRING_LENGTH
      ? `${value.slice(0, MAX_STRING_LENGTH)}...[TRUNCATED]`
      : value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "boolean") {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return "[BINARY]";
  }
  if (Array.isArray(value)) {
    const items = value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((item) => sanitizeValue(item, sensitiveKeys, depth + 1));
    if (value.length > MAX_ARRAY_ITEMS) {
      items.push(`[TRUNCATED ${value.length - MAX_ARRAY_ITEMS} ITEMS]`);
    }
    return items;
  }
  if (typeof value === "object") {
    const result: Record<string, unknown> = {};
    let keyCount = 0;
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (entry === undefined || typeof entry === "function") continue;
      if (keyCount >= MAX_OBJECT_KEYS) {
        result._truncatedKeys = true;
        break;
      }
      keyCount += 1;
      if (sensitiveKeys.has(key.toLowerCase())) {
        result[key] = REDACTED_VALUE;
      } else {
        result[key] = sanitizeValue(entry, sensitiveKeys, depth + 1);
      }
    }
    return result;
  }

  return null;
}
