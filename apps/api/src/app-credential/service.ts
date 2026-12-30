import {
  APP_CREDENTIAL_LOG_OUTCOMES,
  APP_CREDENTIAL_STATUSES,
  APP_CREDENTIAL_STATUS_FILTERS,
  type AppCredentialItem,
  type AppCredentialLogItem,
  type AppCredentialLogOutcome,
  type AppCredentialStatus,
  type AppCredentialStatusFilter,
  type CreateAppCredentialRequest,
  type CreateAppCredentialResponse,
  DEFAULT_APP_CREDENTIAL_RPS_LIMIT,
  type ListAppCredentialLogsQuery,
  type ListAppCredentialsQuery,
  MAX_APP_CREDENTIAL_RPS_LIMIT,
  type PaginatedResult,
  type PlaybookAppCredentialGrantItem,
  type UpdateAppCredentialRequest,
} from "@pc/shared";
import {
  normalizePage,
  normalizePageSize,
  normalizeSearchTerm,
} from "../db/query.ts";
import { AppError } from "../errors.ts";
import {
  extractBearerApiKey,
  generateAppCredentialKey,
  hashAppCredentialKey,
} from "./key.ts";
import type {
  AppCredentialRateLimitDecision,
  AppCredentialRateLimiter,
} from "./rate-limit.ts";
import type {
  AppCredentialAuthRecord,
  AppCredentialRepository,
  AppendAppCredentialLogInput,
} from "./repository.ts";

const MAX_NAME_LENGTH = 128;
const MAX_DESCRIPTION_LENGTH = 1000;
const MAX_PLAYBOOK_GRANTS_PER_CREDENTIAL = 500;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUniqueViolationError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const direct = (error as { code?: unknown }).code;
  if (direct === "23505") return true;
  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    return (cause as { code?: unknown }).code === "23505";
  }
  return false;
}

function normalizeName(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new AppError(400, "INVALID_NAME", "请输入应用凭证名称");
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_NAME_LENGTH) {
    throw new AppError(
      400,
      "INVALID_NAME",
      `应用凭证名称长度须为 1 至 ${MAX_NAME_LENGTH} 个字符`,
    );
  }
  return trimmed;
}

function normalizeDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") {
    throw new AppError(400, "INVALID_DESCRIPTION", "描述必须为字符串");
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_DESCRIPTION_LENGTH) {
    throw new AppError(
      400,
      "INVALID_DESCRIPTION",
      `描述长度不能超过 ${MAX_DESCRIPTION_LENGTH} 个字符`,
    );
  }
  return trimmed;
}

function normalizeRpsLimit(raw: unknown): number | null {
  if (raw === null) return null;
  if (
    typeof raw !== "number" ||
    !Number.isInteger(raw) ||
    raw < 1 ||
    raw > MAX_APP_CREDENTIAL_RPS_LIMIT
  ) {
    throw new AppError(
      400,
      "INVALID_RPS_LIMIT",
      `每秒请求上限须为 1 至 ${MAX_APP_CREDENTIAL_RPS_LIMIT} 的整数，或留空表示不限制`,
    );
  }
  return raw;
}

function normalizeExpiresAt(raw: unknown, requireFuture: boolean): Date | null {
  if (raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new AppError(400, "INVALID_EXPIRES_AT", "过期时间格式不正确");
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError(400, "INVALID_EXPIRES_AT", "过期时间格式不正确");
  }
  if (requireFuture && parsed.getTime() <= Date.now()) {
    throw new AppError(400, "INVALID_EXPIRES_AT", "过期时间必须晚于当前时间");
  }
  return parsed;
}

function normalizeStatus(raw: unknown): AppCredentialStatus {
  if (
    typeof raw !== "string" ||
    !(APP_CREDENTIAL_STATUSES as readonly string[]).includes(raw)
  ) {
    throw new AppError(400, "INVALID_STATUS", "无效的应用凭证状态");
  }
  return raw as AppCredentialStatus;
}

function normalizeStatusFilter(
  raw: string | undefined,
): AppCredentialStatusFilter | undefined {
  if (!raw) return undefined;
  if (!(APP_CREDENTIAL_STATUS_FILTERS as readonly string[]).includes(raw)) {
    throw new AppError(400, "INVALID_STATUS", "无效的状态筛选参数");
  }
  return raw as AppCredentialStatusFilter;
}

function normalizeOutcomeFilter(
  raw: string | undefined,
): AppCredentialLogOutcome | undefined {
  if (!raw) return undefined;
  if (!(APP_CREDENTIAL_LOG_OUTCOMES as readonly string[]).includes(raw)) {
    throw new AppError(400, "INVALID_OUTCOME", "无效的结果筛选参数");
  }
  return raw as AppCredentialLogOutcome;
}

function normalizePlaybookIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    throw new AppError(400, "INVALID_PLAYBOOK_IDS", "授权剧本列表格式不正确");
  }
  const unique = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string" || !UUID_RE.test(item.trim())) {
      throw new AppError(
        400,
        "INVALID_PLAYBOOK_IDS",
        "授权剧本列表中包含无效的剧本 ID",
      );
    }
    unique.add(item.trim());
  }
  if (unique.size > MAX_PLAYBOOK_GRANTS_PER_CREDENTIAL) {
    throw new AppError(
      400,
      "INVALID_PLAYBOOK_IDS",
      `单个应用凭证最多授权 ${MAX_PLAYBOOK_GRANTS_PER_CREDENTIAL} 个剧本`,
    );
  }
  return Array.from(unique);
}

function assertCredentialId(id: string): void {
  if (!UUID_RE.test(id)) {
    throw new AppError(404, "APP_CREDENTIAL_NOT_FOUND", "应用凭证不存在");
  }
}

function assertPlaybookId(id: string): void {
  if (!UUID_RE.test(id)) {
    throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
  }
}

async function withNameConflictCheck<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (isUniqueViolationError(error)) {
      throw new AppError(
        409,
        "APP_CREDENTIAL_NAME_CONFLICT",
        "当前租户下已存在同名应用凭证",
      );
    }
    throw error;
  }
}

function parseOptionalDate(
  raw: string | undefined,
  field: string,
): Date | undefined {
  if (!raw) return undefined;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError(400, "INVALID_DATE_FILTER", `${field} 时间格式不正确`);
  }
  return parsed;
}

export interface AppCredentialServiceOptions {
  readonly rateLimiter?: AppCredentialRateLimiter;
  readonly onLogError?: (error: unknown) => void;
}

export class AppCredentialService {
  readonly #repo: AppCredentialRepository;
  readonly #rateLimiter?: AppCredentialRateLimiter;
  readonly #onLogError?: (error: unknown) => void;

  constructor(
    repo: AppCredentialRepository,
    options: AppCredentialServiceOptions = {},
  ) {
    this.#repo = repo;
    this.#rateLimiter = options.rateLimiter;
    this.#onLogError = options.onLogError;
  }

  async #assertPlaybooksInTenant(
    tenantId: string,
    playbookIds: readonly string[],
  ): Promise<void> {
    if (playbookIds.length === 0) return;
    const found = await this.#repo.findPlaybookIdsInTenant(
      tenantId,
      playbookIds,
    );
    if (found.length !== playbookIds.length) {
      throw new AppError(
        400,
        "INVALID_PLAYBOOK_IDS",
        "包含不存在或不属于当前租户的剧本",
      );
    }
  }

  async #assertPlaybookExistsInTenant(
    tenantId: string,
    playbookId: string,
  ): Promise<void> {
    const found = await this.#repo.findPlaybookIdsInTenant(tenantId, [
      playbookId,
    ]);
    if (found.length === 0) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
  }

  async #mutatePlaybookGrant(
    tenantId: string,
    playbookId: string,
    credentialId: string,
    mutate: () => Promise<boolean>,
  ): Promise<PlaybookAppCredentialGrantItem[]> {
    assertPlaybookId(playbookId);
    assertCredentialId(credentialId);
    await this.#assertPlaybookExistsInTenant(tenantId, playbookId);
    const ok = await mutate();
    if (!ok) {
      throw new AppError(404, "APP_CREDENTIAL_NOT_FOUND", "应用凭证不存在");
    }
    return this.#repo.listPlaybookGrants(tenantId, playbookId);
  }

  async listCredentials(
    tenantId: string,
    query: ListAppCredentialsQuery,
  ): Promise<PaginatedResult<AppCredentialItem>> {
    return this.#repo.listPage({
      tenantId,
      page: normalizePage(query.page),
      pageSize: normalizePageSize(query.pageSize),
      keyword: normalizeSearchTerm(query.keyword),
      status: normalizeStatusFilter(query.status),
    });
  }

  async getCredential(
    tenantId: string,
    id: string,
  ): Promise<AppCredentialItem> {
    assertCredentialId(id);
    const item = await this.#repo.findById(tenantId, id);
    if (!item) {
      throw new AppError(404, "APP_CREDENTIAL_NOT_FOUND", "应用凭证不存在");
    }
    return item;
  }

  async createCredential(
    tenantId: string,
    actorUsername: string,
    body: CreateAppCredentialRequest,
  ): Promise<CreateAppCredentialResponse> {
    const name = normalizeName(body.name);
    const description = normalizeDescription(body.description);
    const rpsLimit =
      body.rpsLimit === undefined
        ? DEFAULT_APP_CREDENTIAL_RPS_LIMIT
        : normalizeRpsLimit(body.rpsLimit);
    const expiresAt =
      body.expiresAt === undefined
        ? null
        : normalizeExpiresAt(body.expiresAt, true);
    const playbookIds =
      body.playbookIds === undefined
        ? []
        : normalizePlaybookIds(body.playbookIds);

    await this.#assertPlaybooksInTenant(tenantId, playbookIds);

    const { secretKey, keyHash } = generateAppCredentialKey();
    const credential = await withNameConflictCheck(() =>
      this.#repo.create({
        tenantId,
        name,
        description,
        keyHash,
        rpsLimit,
        expiresAt,
        playbookIds,
        createdBy: actorUsername,
      }),
    );
    return { credential, secretKey };
  }

  async updateCredential(
    tenantId: string,
    id: string,
    actorUsername: string,
    body: UpdateAppCredentialRequest,
  ): Promise<AppCredentialItem> {
    await this.getCredential(tenantId, id);

    const patch: {
      name?: string;
      description?: string;
      rpsLimit?: number | null;
      status?: AppCredentialStatus;
      expiresAt?: Date | null;
      playbookIds?: readonly string[];
      updatedBy: string;
    } = { updatedBy: actorUsername };

    if (body.name !== undefined) patch.name = normalizeName(body.name);
    if (body.description !== undefined) {
      patch.description = normalizeDescription(body.description);
    }
    if (body.rpsLimit !== undefined) {
      patch.rpsLimit = normalizeRpsLimit(body.rpsLimit);
    }
    if (body.status !== undefined) patch.status = normalizeStatus(body.status);
    if (body.expiresAt !== undefined) {
      patch.expiresAt = normalizeExpiresAt(body.expiresAt, false);
    }
    if (body.playbookIds !== undefined) {
      patch.playbookIds = normalizePlaybookIds(body.playbookIds);
      await this.#assertPlaybooksInTenant(tenantId, patch.playbookIds);
    }

    const updated = await withNameConflictCheck(() =>
      this.#repo.update(tenantId, id, patch),
    );
    if (!updated) {
      throw new AppError(404, "APP_CREDENTIAL_NOT_FOUND", "应用凭证不存在");
    }
    return updated;
  }

  async deleteCredential(tenantId: string, id: string): Promise<void> {
    assertCredentialId(id);
    const ok = await this.#repo.delete(tenantId, id);
    if (!ok) {
      throw new AppError(404, "APP_CREDENTIAL_NOT_FOUND", "应用凭证不存在");
    }
  }

  async listPlaybookGrants(
    tenantId: string,
    playbookId: string,
  ): Promise<PlaybookAppCredentialGrantItem[]> {
    assertPlaybookId(playbookId);
    await this.#assertPlaybookExistsInTenant(tenantId, playbookId);
    return this.#repo.listPlaybookGrants(tenantId, playbookId);
  }

  async grantPlaybookToCredential(
    tenantId: string,
    playbookId: string,
    credentialId: string,
  ): Promise<PlaybookAppCredentialGrantItem[]> {
    return this.#mutatePlaybookGrant(tenantId, playbookId, credentialId, () =>
      this.#repo.addPlaybookGrant(tenantId, playbookId, credentialId),
    );
  }

  async revokePlaybookFromCredential(
    tenantId: string,
    playbookId: string,
    credentialId: string,
  ): Promise<PlaybookAppCredentialGrantItem[]> {
    return this.#mutatePlaybookGrant(tenantId, playbookId, credentialId, () =>
      this.#repo.removePlaybookGrant(tenantId, playbookId, credentialId),
    );
  }

  async authenticateBearerHeader(
    authorizationHeader: string | undefined,
  ): Promise<AppCredentialAuthRecord> {
    const rawKey = extractBearerApiKey(authorizationHeader);
    if (!rawKey) {
      throw new AppError(401, "INVALID_API_KEY", "无效或缺失的应用凭证");
    }
    const keyHash = hashAppCredentialKey(rawKey);
    const auth = await this.#repo.findAuthByKeyHash(keyHash);
    if (!auth || auth.tenantStatus !== "active" || auth.status !== "active") {
      throw new AppError(401, "INVALID_API_KEY", "无效或缺失的应用凭证");
    }
    if (auth.expiresAt && auth.expiresAt.getTime() <= Date.now()) {
      throw new AppError(401, "INVALID_API_KEY", "应用凭证已过期");
    }
    return auth;
  }

  async consumeRateLimit(
    auth: AppCredentialAuthRecord,
  ): Promise<AppCredentialRateLimitDecision | null> {
    if (auth.rpsLimit === null || !this.#rateLimiter) {
      return null;
    }
    return this.#rateLimiter.consume(auth.id, auth.rpsLimit);
  }

  async recordCallLog(input: AppendAppCredentialLogInput): Promise<void> {
    try {
      await this.#repo.appendLog(input);
    } catch (error) {
      this.#onLogError?.(error);
    }
  }

  async listLogs(
    tenantId: string,
    query: ListAppCredentialLogsQuery,
  ): Promise<PaginatedResult<AppCredentialLogItem>> {
    if (query.credentialId) {
      assertCredentialId(query.credentialId);
    }
    return this.#repo.listLogsPage({
      tenantId,
      page: normalizePage(query.page),
      pageSize: normalizePageSize(query.pageSize),
      credentialId: query.credentialId,
      outcome: normalizeOutcomeFilter(query.outcome),
      playbookCode: normalizeSearchTerm(query.playbookCode),
      traceId: normalizeSearchTerm(query.traceId),
      from: parseOptionalDate(query.from, "from"),
      to: parseOptionalDate(query.to, "to"),
    });
  }

  async cleanupExpiredLogs(cutoff: Date): Promise<number> {
    return this.#repo.deleteLogsOlderThan(cutoff);
  }
}
