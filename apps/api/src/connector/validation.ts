import {
  CONNECTOR_CODE_PATTERN,
  CONNECTOR_GRANT_SUBJECT_TYPES,
  CONNECTOR_OUTPUT_TYPES,
  CONNECTOR_STATUSES,
  CONNECTOR_TYPES,
  type ConnectorConfig,
  type ConnectorDraft,
  type ConnectorGrantSubjectType,
  type ConnectorSchemas,
  type ConnectorStatus,
  type ConnectorType,
  HTTP_CONNECTOR_BODY_TYPES,
  HTTP_CONNECTOR_METHODS,
  type HttpConnectorBodyType,
  type HttpConnectorMethod,
  type HttpKeyValue,
} from "@pc/shared";
import { AppError } from "../errors.ts";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseEnumFilter<T extends string>(
  raw: string | undefined,
  allowed: readonly T[],
): T | undefined {
  if (!raw) return undefined;
  return (allowed as readonly string[]).includes(raw) ? (raw as T) : undefined;
}

function assertEnum<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  code: string,
  message: string,
): T {
  if (
    typeof raw !== "string" ||
    !(allowed as readonly string[]).includes(raw)
  ) {
    throw new AppError(400, code, message);
  }
  return raw as T;
}

export function parseConnectorTypeFilter(
  raw: string | undefined,
): ConnectorType | undefined {
  return parseEnumFilter(raw, CONNECTOR_TYPES);
}

export function parseConnectorStatusFilter(
  raw: string | undefined,
): ConnectorStatus | undefined {
  return parseEnumFilter(raw, CONNECTOR_STATUSES);
}

export function assertConnectorCode(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new AppError(400, "INVALID_CONNECTOR_CODE", "连接器编码必须为字符串");
  }
  const code = raw.trim();
  if (!CONNECTOR_CODE_PATTERN.test(code)) {
    throw new AppError(
      400,
      "INVALID_CONNECTOR_CODE",
      "连接器编码仅限小写字母、数字和连字符（2-64 位）",
    );
  }
  return code;
}

export function assertConnectorName(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new AppError(400, "INVALID_CONNECTOR_NAME", "连接器名称不能为空");
  }
  const name = raw.trim();
  if (name.length > 128) {
    throw new AppError(
      400,
      "INVALID_CONNECTOR_NAME",
      "连接器名称不能超过 128 个字符",
    );
  }
  return name;
}

export function assertConnectorType(raw: unknown): ConnectorType {
  return assertEnum(
    raw,
    CONNECTOR_TYPES,
    "INVALID_CONNECTOR_TYPE",
    "不支持的连接器类型",
  );
}

export function assertConnectorStatus(raw: unknown): ConnectorStatus {
  return assertEnum(
    raw,
    CONNECTOR_STATUSES,
    "INVALID_CONNECTOR_STATUS",
    "不支持的连接器状态",
  );
}

export function assertGrantSubjectType(
  raw: unknown,
): ConnectorGrantSubjectType {
  return assertEnum(
    raw,
    CONNECTOR_GRANT_SUBJECT_TYPES,
    "INVALID_SUBJECT_TYPE",
    "不支持的授权对象类型",
  );
}

function validateKeyValues(raw: unknown, label: string): HttpKeyValue[] {
  if (!Array.isArray(raw)) {
    throw new AppError(400, "INVALID_CONNECTOR_CONFIG", `${label} 必须为数组`);
  }
  return raw.map((item) => {
    if (!item || typeof item !== "object") {
      throw new AppError(
        400,
        "INVALID_CONNECTOR_CONFIG",
        `${label} 条目格式无效`,
      );
    }
    const kv = item as Record<string, unknown>;
    const key = typeof kv.key === "string" ? kv.key : "";
    const value = typeof kv.value === "string" ? kv.value : "";
    if (/[\r\n]/.test(key) || /[\r\n]/.test(value)) {
      throw new AppError(
        400,
        "INVALID_CONNECTOR_CONFIG",
        `${label} 不允许包含换行符`,
      );
    }
    return {
      key,
      value,
      enabled: kv.enabled !== false,
    };
  });
}

function validateJsonBodyTemplate(raw: string): void {
  const trimmed = raw.trim();
  if (!trimmed) return;
  const normalized = trimmed.replace(
    /"(?:\\.|[^"\\])*"|\{\{\s*[a-zA-Z_][a-zA-Z0-9_]*\s*\}\}/g,
    (match) => (match.startsWith('"') ? match : "null"),
  );
  try {
    JSON.parse(normalized);
  } catch {
    throw new AppError(
      400,
      "INVALID_CONNECTOR_CONFIG",
      "JSON 请求体模板格式无效",
    );
  }
}

export function validateHttpConnectorConfig(raw: unknown): ConnectorConfig {
  if (!isPlainObject(raw)) {
    throw new AppError(400, "INVALID_CONNECTOR_CONFIG", "配置必须为对象");
  }
  const obj = raw;
  const method = assertEnum(
    obj.method,
    HTTP_CONNECTOR_METHODS,
    "INVALID_CONNECTOR_CONFIG",
    "不支持的 HTTP 方法",
  );
  const url = typeof obj.url === "string" ? obj.url.trim() : "";
  if (!/^https?:\/\/\S+$/i.test(url)) {
    throw new AppError(
      400,
      "INVALID_CONNECTOR_CONFIG",
      "URL 必须以 http:// 或 https:// 开头",
    );
  }
  const bodyType = assertEnum(
    obj.bodyType,
    HTTP_CONNECTOR_BODY_TYPES,
    "INVALID_CONNECTOR_CONFIG",
    "不支持的请求体类型",
  );
  const body = typeof obj.body === "string" ? obj.body : "";
  if (bodyType === "json") {
    validateJsonBodyTemplate(body);
  }
  const timeoutMs =
    typeof obj.timeoutMs === "number" && Number.isFinite(obj.timeoutMs)
      ? Math.round(obj.timeoutMs)
      : 15_000;
  if (timeoutMs < 500 || timeoutMs > 120_000) {
    throw new AppError(
      400,
      "INVALID_CONNECTOR_CONFIG",
      "超时时间必须在 500ms 至 120000ms 之间",
    );
  }

  return {
    method: method as HttpConnectorMethod,
    url,
    headers: validateKeyValues(obj.headers ?? [], "Headers"),
    query: validateKeyValues(obj.query ?? [], "Query"),
    bodyType: bodyType as HttpConnectorBodyType,
    body,
    timeoutMs,
  };
}

export function validateConnectorSchemas(raw: unknown): ConnectorSchemas {
  if (!isPlainObject(raw)) {
    throw new AppError(400, "INVALID_CONNECTOR_SCHEMAS", "参数定义必须为对象");
  }
  const obj = raw;
  const input = obj.input;
  if (!isPlainObject(input)) {
    throw new AppError(
      400,
      "INVALID_CONNECTOR_SCHEMAS",
      "入参定义必须为 JSON Schema 对象",
    );
  }
  const out = obj.output;
  if (!isPlainObject(out)) {
    throw new AppError(400, "INVALID_CONNECTOR_SCHEMAS", "出参定义必须为对象");
  }
  const outType = assertEnum(
    out.type,
    CONNECTOR_OUTPUT_TYPES,
    "INVALID_CONNECTOR_SCHEMAS",
    "不支持的出参类型",
  );
  let schema: Record<string, unknown> | undefined;
  if (out.schema !== undefined) {
    if (!isPlainObject(out.schema)) {
      throw new AppError(
        400,
        "INVALID_CONNECTOR_SCHEMAS",
        "出参 JSON Schema 必须为对象",
      );
    }
    schema = out.schema;
  }
  const example = typeof out.example === "string" ? out.example : undefined;

  return {
    input,
    output: {
      type: outType,
      ...(schema !== undefined ? { schema } : {}),
      ...(example !== undefined ? { example } : {}),
    },
  };
}

export function validateConnectorDraft(raw: unknown): ConnectorDraft {
  if (!isPlainObject(raw)) {
    throw new AppError(400, "INVALID_CONNECTOR_DRAFT", "草稿数据必须为对象");
  }
  return {
    config: validateHttpConnectorConfig(raw.config),
    schemas: validateConnectorSchemas(raw.schemas),
  };
}
