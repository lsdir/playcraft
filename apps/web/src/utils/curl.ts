export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type HttpBodyType = "none" | "json" | "raw";

export interface HttpKeyValue {
  key: string;
  value: string;
  enabled: boolean;
}

export interface HttpConnectorConfig {
  method: HttpMethod;
  url: string;
  headers: HttpKeyValue[];
  query: HttpKeyValue[];
  bodyType: HttpBodyType;
  body: string;
  timeoutMs: number;
}

export type ConnectorParamType =
  | "string"
  | "number"
  | "boolean"
  | "object"
  | "array";

export interface ConnectorParamDef {
  name: string;
  type: ConnectorParamType;
  required: boolean;
  defaultValue: string;
  description: string;
}

const HTTP_METHODS: readonly HttpMethod[] = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
];

function isHttpMethod(value: string): value is HttpMethod {
  return (HTTP_METHODS as readonly string[]).includes(value);
}

function tokenizeShell(input: string): string[] {
  const normalized = input.replace(/\\\r?\n/g, " ");
  const tokens: string[] = [];
  let i = 0;

  while (i < normalized.length) {
    while (i < normalized.length && /\s/.test(normalized[i] ?? "")) i++;
    if (i >= normalized.length) break;

    let token = "";
    let quote: "'" | '"' | null = null;

    while (i < normalized.length) {
      const ch = normalized[i] ?? "";
      if (quote) {
        if (ch === quote) {
          quote = null;
          i++;
          continue;
        }
        if (ch === "\\" && quote === '"' && i + 1 < normalized.length) {
          token += normalized[i + 1] ?? "";
          i += 2;
          continue;
        }
        token += ch;
        i++;
      } else {
        if (ch === "'" || ch === '"') {
          quote = ch;
          i++;
          continue;
        }
        if (ch === "\\" && i + 1 < normalized.length) {
          token += normalized[i + 1] ?? "";
          i += 2;
          continue;
        }
        if (/\s/.test(ch)) break;
        token += ch;
        i++;
      }
    }

    if (quote) {
      throw new Error("UNCLOSED_QUOTE");
    }
    tokens.push(token);
  }

  return tokens;
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseCurl(raw: string): HttpConnectorConfig {
  const tokens = tokenizeShell(raw.trim());
  if (tokens.length === 0) {
    throw new Error("EMPTY_CURL");
  }
  if (tokens[0]?.toLowerCase() === "curl") {
    tokens.shift();
  }

  let method: HttpMethod | "" = "";
  let url = "";
  const headers: HttpKeyValue[] = [];
  const query: HttpKeyValue[] = [];
  let body = "";
  let bodyType: HttpBodyType = "none";
  let useGet = false;

  const appendBody = (data: string, forceJson: boolean) => {
    if (data.startsWith("@")) {
      throw new Error("FILE_ARG_NOT_ALLOWED");
    }
    body = body ? `${body}&${data}` : data;
    if (forceJson) {
      bodyType = "json";
      if (!headers.some((h) => h.key.toLowerCase() === "content-type")) {
        headers.push({
          key: "Content-Type",
          value: "application/json",
          enabled: true,
        });
      }
    } else if (bodyType === "none") {
      const trimmed = data.trim();
      bodyType =
        trimmed.startsWith("{") || trimmed.startsWith("[") ? "json" : "raw";
    }
  };

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] ?? "";
    const next = () => {
      i += 1;
      return tokens[i] ?? "";
    };

    if (token === "-X" || token === "--request") {
      const m = next().toUpperCase();
      if (isHttpMethod(m)) {
        method = m;
      }
    } else if (token === "--url") {
      url = next();
    } else if (token === "-H" || token === "--header") {
      const header = next();
      const idx = header.indexOf(":");
      if (idx > -1) {
        headers.push({
          key: header.slice(0, idx).trim(),
          value: header.slice(idx + 1).trim(),
          enabled: true,
        });
      }
    } else if (
      token === "-d" ||
      token === "--data" ||
      token === "--data-raw" ||
      token === "--data-binary" ||
      token === "--data-urlencode"
    ) {
      appendBody(next(), false);
    } else if (token === "--json") {
      appendBody(next(), true);
    } else if (token === "-G" || token === "--get") {
      useGet = true;
    } else if (token === "-A" || token === "--user-agent") {
      headers.push({ key: "User-Agent", value: next(), enabled: true });
    } else if (token === "-b" || token === "--cookie") {
      headers.push({ key: "Cookie", value: next(), enabled: true });
    } else if (token === "-e" || token === "--referer") {
      headers.push({ key: "Referer", value: next(), enabled: true });
    } else if (token === "-u" || token === "--user") {
      const pair = next();
      headers.push({
        key: "Authorization",
        value: `Basic ${pair}`,
        enabled: true,
      });
    } else if (token === "-F" || token === "--form") {
      const value = next();
      if (value.includes("=@")) {
        throw new Error("FILE_ARG_NOT_ALLOWED");
      }
      appendBody(value, false);
    } else if (!token.startsWith("-") && !url) {
      url = token;
    }
  }

  if (!url) {
    throw new Error("MISSING_URL");
  }
  if (!/^https?:\/\//i.test(url)) {
    throw new Error("INVALID_PROTOCOL");
  }

  const queryIndex = url.indexOf("?");
  if (queryIndex > -1) {
    const queryString = url.slice(queryIndex + 1);
    url = url.slice(0, queryIndex);
    for (const pair of queryString.split("&")) {
      if (!pair) continue;
      const eq = pair.indexOf("=");
      if (eq > -1) {
        query.push({
          key: decodeSafe(pair.slice(0, eq)),
          value: decodeSafe(pair.slice(eq + 1)),
          enabled: true,
        });
      } else {
        query.push({ key: decodeSafe(pair), value: "", enabled: true });
      }
    }
  }

  if (useGet && body) {
    for (const pair of body.split("&")) {
      if (!pair) continue;
      const eq = pair.indexOf("=");
      if (eq > -1) {
        query.push({
          key: decodeSafe(pair.slice(0, eq)),
          value: decodeSafe(pair.slice(eq + 1)),
          enabled: true,
        });
      }
    }
    body = "";
    bodyType = "none";
    if (!method) method = "GET";
  }

  return {
    method: method || (body ? "POST" : "GET"),
    url,
    headers,
    query,
    bodyType,
    body,
    timeoutMs: 15_000,
  };
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function formatCurl(config: HttpConnectorConfig): string {
  const activeQuery = config.query.filter((q) => q.enabled && q.key.trim());
  const qs = activeQuery.map((q) => `${q.key}=${q.value}`).join("&");
  const fullUrl = qs
    ? `${config.url}${config.url.includes("?") ? "&" : "?"}${qs}`
    : config.url;

  const lines = [`curl -X ${config.method} ${shellQuote(fullUrl)}`];
  for (const header of config.headers) {
    if (!header.enabled || !header.key.trim()) continue;
    lines.push(`  -H ${shellQuote(`${header.key}: ${header.value}`)}`);
  }
  if (config.bodyType !== "none" && config.body.trim()) {
    lines.push(`  -d ${shellQuote(config.body)}`);
  }
  return lines.join(" \\\n");
}

export function extractPlaceholders(config: HttpConnectorConfig): string[] {
  const names = new Set<string>();
  const scan = (text: string) => {
    if (!text) return;
    const regex = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g;
    let match = regex.exec(text);
    while (match) {
      if (match[1]) names.add(match[1]);
      match = regex.exec(text);
    }
  };

  scan(config.url);
  for (const h of config.headers) {
    if (!h.enabled) continue;
    scan(h.key);
    scan(h.value);
  }
  for (const q of config.query) {
    if (!q.enabled) continue;
    scan(q.key);
    scan(q.value);
  }
  if (config.bodyType !== "none") {
    scan(config.body);
  }
  return Array.from(names);
}

export function syncParamsWithConfig(
  config: HttpConnectorConfig,
  existing: ConnectorParamDef[],
): ConnectorParamDef[] {
  const existingMap = new Map(existing.map((item) => [item.name, item]));
  return extractPlaceholders(config).map(
    (name) =>
      existingMap.get(name) ?? {
        name,
        type: "string",
        required: true,
        defaultValue: "",
        description: "",
      },
  );
}
