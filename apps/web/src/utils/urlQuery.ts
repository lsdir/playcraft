export const TENANT_QUERY_KEY = "tenant";

export function withTenantQuery(
  path: string,
  tenantCode: string | null | undefined,
): string {
  const code = tenantCode?.trim();
  if (!code) return path;
  const [pathname = path, rawSearch = ""] = path.split("?");
  const params = new URLSearchParams(rawSearch);
  params.set(TENANT_QUERY_KEY, code);
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

export function parsePositiveInt(
  raw: string | null,
  fallback: number,
  max?: number,
): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return fallback;
  }
  if (max !== undefined && parsed > max) {
    return max;
  }
  return parsed;
}

export function parseEnumParam<T extends string>(
  raw: string | null,
  allowed: readonly T[],
): T | undefined {
  if (!raw) return undefined;
  return (allowed as readonly string[]).includes(raw) ? (raw as T) : undefined;
}

export function buildCleanSearchParams(
  entries: Record<string, string | number | undefined>,
  defaults: Record<string, string | number> = {},
  current?: URLSearchParams,
): URLSearchParams {
  const next = new URLSearchParams();
  const existingTenant = current?.get(TENANT_QUERY_KEY)?.trim();
  if (existingTenant && entries[TENANT_QUERY_KEY] === undefined) {
    next.set(TENANT_QUERY_KEY, existingTenant);
  }
  for (const [key, value] of Object.entries(entries)) {
    if (value === undefined) continue;
    const str = String(value).trim();
    if (!str) continue;
    if (defaults[key] !== undefined && str === String(defaults[key])) continue;
    next.set(key, str);
  }
  return next;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function resolveSafeRedirect(state: unknown): string {
  if (!state || typeof state !== "object") return "/";
  const from = (state as { from?: unknown }).from;
  if (
    typeof from !== "string" ||
    !from.startsWith("/") ||
    from.startsWith("//") ||
    from.includes("\\") ||
    hasControlChar(from) ||
    from.startsWith("/login")
  ) {
    return "/";
  }
  return from;
}
