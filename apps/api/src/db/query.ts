export const DEFAULT_PAGE = 1;
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export function normalizePage(raw: string | number | undefined): number {
  if (raw === undefined || raw === "") return DEFAULT_PAGE;
  const parsed = Math.trunc(Number(raw));
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : DEFAULT_PAGE;
}

export function normalizePageSize(raw: string | number | undefined): number {
  if (raw === undefined || raw === "") return DEFAULT_PAGE_SIZE;
  const parsed = Math.trunc(Number(raw));
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_PAGE_SIZE;
  return Math.min(parsed, MAX_PAGE_SIZE);
}

export function normalizeSearchTerm(
  raw: string | undefined,
): string | undefined {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}
