import { lookup } from "node:dns/promises";
import {
  type HttpConnectorConfig,
  isBlockedHostname,
  isMetadataHostOrIp,
  isPrivateOrReservedIp,
} from "@pc/shared";

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g;

export interface ConnectorExecutionRequest {
  readonly config: HttpConnectorConfig;
  readonly params: Record<string, unknown>;
}

export interface ConnectorExecutionResult {
  readonly ok: boolean;
  readonly status?: number;
  readonly durationMs: number;
  readonly originCheck: "passed" | "blocked";
  readonly message?: string;
  readonly contentType?: string;
  readonly body?: unknown;
}

function resolveTemplateValue(
  params: Record<string, unknown>,
  name: string,
): unknown {
  if (!Object.hasOwn(params, name)) {
    throw new Error(`Missing required parameter: ${name}`);
  }
  return params[name];
}

function shouldBlockPrivateHosts(): boolean {
  return (
    process.env.NODE_ENV === "production" &&
    process.env.ALLOW_PRIVATE_CONNECTOR_HOSTS !== "true"
  );
}

function isBlockedTargetHost(hostname: string): boolean {
  return isBlockedHostname(hostname, {
    blockPrivate: shouldBlockPrivateHosts(),
  });
}

async function assertResolvedHostAllowed(rawUrl: string): Promise<void> {
  const target = new URL(rawUrl);
  const blockPrivate = shouldBlockPrivateHosts();
  if (isBlockedHostname(target.hostname, { blockPrivate })) {
    throw new Error(`Target host is blocked: ${target.hostname}`);
  }
  const cleanHost = target.hostname.replace(/^\[|\]$/g, "");
  let records: Array<{ address: string }>;
  try {
    records = await lookup(cleanHost, { all: true });
  } catch {
    // Let fetch report DNS failure normally if unresolvable
    return;
  }
  for (const record of records) {
    if (
      isMetadataHostOrIp(record.address) ||
      (blockPrivate && isPrivateOrReservedIp(record.address))
    ) {
      throw new Error(
        `Target host resolves to a blocked IP address: ${target.hostname}`,
      );
    }
  }
}

function renderUrlWithParams(
  template: string,
  params: Record<string, unknown>,
): string {
  return template.replace(PLACEHOLDER_RE, (_, name: string) =>
    encodeURIComponent(String(resolveTemplateValue(params, name) ?? "")),
  );
}

function renderHeaderValue(
  template: string,
  params: Record<string, unknown>,
): string {
  const rendered = template.replace(PLACEHOLDER_RE, (_, name: string) =>
    String(resolveTemplateValue(params, name) ?? ""),
  );
  if (/[\r\n]/.test(rendered)) {
    throw new Error("Header value must not contain CR or LF characters");
  }
  return rendered;
}

function renderJsonBody(
  template: string,
  params: Record<string, unknown>,
): string {
  const trimmed = template.trim();
  if (!trimmed) return "";
  // Distinguish quoted strings (JSON-escape inner content) from unquoted placeholders (JSON.stringify value)
  const rendered = trimmed.replace(
    /"(?:\\.|[^"\\])*"|\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g,
    (match, unquotedName: string | undefined) => {
      if (unquotedName !== undefined) {
        const val = resolveTemplateValue(params, unquotedName);
        return JSON.stringify(val ?? null);
      }
      return match.replace(PLACEHOLDER_RE, (_, quotedName: string) => {
        const val = resolveTemplateValue(params, quotedName);
        return JSON.stringify(String(val ?? "")).slice(1, -1);
      });
    },
  );
  JSON.parse(rendered);
  return rendered;
}

function renderBody(
  config: HttpConnectorConfig,
  params: Record<string, unknown>,
): string | undefined {
  if (
    config.method === "GET" ||
    config.bodyType === "none" ||
    !config.body.trim()
  ) {
    return undefined;
  }
  if (config.bodyType === "json") {
    return renderJsonBody(config.body, params);
  }
  if (config.bodyType === "form") {
    return config.body.replace(PLACEHOLDER_RE, (_, name: string) =>
      encodeURIComponent(String(resolveTemplateValue(params, name) ?? "")),
    );
  }
  return config.body.replace(PLACEHOLDER_RE, (_, name: string) =>
    String(resolveTemplateValue(params, name) ?? ""),
  );
}

async function readBoundedText(
  response: Response,
  maxBytes: number,
): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new Error(`Response exceeds limit of ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function buildConnectorRequest(
  config: HttpConnectorConfig,
  params: Record<string, unknown>,
): {
  url: string;
  origin: string;
  headers: Record<string, string>;
  body: string | undefined;
} {
  const baseTemplateOrigin = new URL(
    config.url.replace(PLACEHOLDER_RE, "placeholder"),
  ).origin;
  const renderedUrl = renderUrlWithParams(config.url, params);
  const target = new URL(renderedUrl);

  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new Error(`Unsupported protocol: ${target.protocol}`);
  }
  if (isBlockedTargetHost(target.hostname)) {
    throw new Error(`Blocked target host: ${target.hostname}`);
  }
  if (target.origin !== baseTemplateOrigin) {
    throw new Error("Origin mismatch detected after parameter substitution");
  }

  for (const item of config.query) {
    if (!item.enabled || !item.key) continue;
    const key = item.key.trim();
    const val = item.value.replace(PLACEHOLDER_RE, (_, name: string) =>
      String(resolveTemplateValue(params, name) ?? ""),
    );
    target.searchParams.append(key, val);
  }

  const headers: Record<string, string> = {};
  for (const item of config.headers) {
    if (!item.enabled || !item.key) continue;
    const key = item.key.trim();
    if (/[\r\n]/.test(key)) {
      throw new Error("Header name must not contain CR or LF characters");
    }
    headers[key] = renderHeaderValue(item.value, params);
  }

  return {
    url: target.toString(),
    origin: target.origin,
    headers,
    body: renderBody(config, params),
  };
}

export async function executeHttpConnector(
  request: ConnectorExecutionRequest,
  externalSignal?: AbortSignal,
): Promise<ConnectorExecutionResult> {
  const startedAt = Date.now();
  let prepared: ReturnType<typeof buildConnectorRequest>;
  try {
    prepared = buildConnectorRequest(request.config, request.params);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      durationMs: Date.now() - startedAt,
      originCheck: message.includes("Origin mismatch") ? "blocked" : "passed",
      message,
    };
  }

  const timeoutMs = Math.min(
    120_000,
    Math.max(500, Math.round(request.config.timeoutMs || 15_000)),
  );
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = externalSignal
    ? AbortSignal.any([timeoutSignal, externalSignal])
    : timeoutSignal;

  try {
    await assertResolvedHostAllowed(prepared.url);
    const response = await fetch(prepared.url, {
      method: request.config.method,
      headers: prepared.headers,
      body: prepared.body,
      redirect: "manual",
      signal,
    });

    const contentType = response.headers.get("content-type") ?? "";
    const text = await readBoundedText(response, MAX_RESPONSE_BYTES);
    let body: unknown = text;
    if (contentType.includes("application/json") && text.trim()) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }

    return {
      ok: response.ok,
      status: response.status,
      durationMs: Date.now() - startedAt,
      originCheck: "passed",
      contentType,
      body,
    };
  } catch (err) {
    return {
      ok: false,
      durationMs: Date.now() - startedAt,
      originCheck: "passed",
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
