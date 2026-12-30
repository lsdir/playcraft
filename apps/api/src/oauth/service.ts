import {
  OAUTH_ALLOWED_PERMISSIONS,
  OAUTH_CLI_CLIENT_ID,
  OAUTH_DEFAULT_CLI_PERMISSIONS,
  OAUTH_REFRESH_TOKEN_PREFIX,
  type OAuthAuthorizeRequest,
  type OAuthAuthorizeResponse,
  type OAuthTokenResponse,
  type OAuthTokenSessionItem,
  type PermissionCode,
  type TenantRef,
  isSystemAdmin,
} from "@pc/shared";
import type { AuthService } from "../auth/service.ts";
import { AppError } from "../errors.ts";
import type { OAuthCodeStore } from "./code-store.ts";
import {
  assertValidPkceChallenge,
  extractBearerOAuthToken,
  generateOAuthCode,
  generateOAuthTokenPair,
  hashOAuthToken,
  validateLoopbackRedirectUri,
  verifyPkceS256,
} from "./crypto.ts";
import type { OAuthTokenRepository } from "./repository.ts";

const AUTH_CODE_TTL_SECONDS = 5 * 60;
const ACCESS_TOKEN_TTL_SECONDS = 60 * 60; // 1 hour
const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const LAST_USED_TOUCH_INTERVAL_MS = 60_000;
const REVOKED_RETENTION_MS = 7 * 24 * 60 * 60 * 1_000;
const MAX_DEVICE_LABEL_LENGTH = 128;

const ALLOWED_PERMISSION_SET: ReadonlySet<string> = new Set(
  OAUTH_ALLOWED_PERMISSIONS,
);

export interface AuthenticatedOAuthUser {
  readonly tokenId: string;
  readonly clientId: string;
  readonly userId: string;
  readonly username: string;
  readonly roleIds: string[];
  readonly tenant: TenantRef;
  readonly permissions: PermissionCode[];
  readonly isAdmin: boolean;
}

export interface OAuthServiceOptions {
  readonly accessTokenTtlSeconds?: number;
  readonly refreshTokenTtlSeconds?: number;
  readonly authCodeTtlSeconds?: number;
}

function normalizeClientId(raw: unknown): string {
  const clientId = typeof raw === "string" ? raw.trim() : "";
  if (clientId !== OAUTH_CLI_CLIENT_ID) {
    throw new AppError(400, "INVALID_CLIENT", "不支持的 OAuth 客户端标识");
  }
  return clientId;
}

function normalizePermissions(raw: unknown): PermissionCode[] {
  if (raw === undefined || raw === null) {
    return [...OAUTH_DEFAULT_CLI_PERMISSIONS];
  }
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new AppError(400, "INVALID_SCOPE", "请至少选择一项授权权限");
  }
  const unique: PermissionCode[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "string" || !ALLOWED_PERMISSION_SET.has(entry)) {
      throw new AppError(
        400,
        "INVALID_SCOPE",
        `不支持的授权权限：${String(entry)}`,
      );
    }
    if (!seen.has(entry)) {
      seen.add(entry);
      unique.push(entry as PermissionCode);
    }
  }
  return unique;
}

function normalizeDeviceLabel(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, MAX_DEVICE_LABEL_LENGTH);
}

export class OAuthService {
  readonly #repo: OAuthTokenRepository;
  readonly #codeStore: OAuthCodeStore;
  readonly #authService: AuthService;
  readonly #accessTtlSeconds: number;
  readonly #refreshTtlSeconds: number;
  readonly #authCodeTtlSeconds: number;

  constructor(
    repo: OAuthTokenRepository,
    codeStore: OAuthCodeStore,
    authService: AuthService,
    options: OAuthServiceOptions = {},
  ) {
    this.#repo = repo;
    this.#codeStore = codeStore;
    this.#authService = authService;
    this.#accessTtlSeconds =
      options.accessTokenTtlSeconds ?? ACCESS_TOKEN_TTL_SECONDS;
    this.#refreshTtlSeconds =
      options.refreshTokenTtlSeconds ?? REFRESH_TOKEN_TTL_SECONDS;
    this.#authCodeTtlSeconds =
      options.authCodeTtlSeconds ?? AUTH_CODE_TTL_SECONDS;
  }

  async authorize(
    userId: string,
    input: OAuthAuthorizeRequest,
  ): Promise<OAuthAuthorizeResponse> {
    const clientId = normalizeClientId(input.clientId);
    const redirectUri = validateLoopbackRedirectUri(input.redirectUri);
    if (input.codeChallengeMethod !== "S256") {
      throw new AppError(
        400,
        "INVALID_CODE_CHALLENGE_METHOD",
        "仅支持 PKCE S256 校验方式",
      );
    }
    const codeChallenge = assertValidPkceChallenge(input.codeChallenge);
    const permissions = normalizePermissions(input.permissions);
    const tenantId =
      typeof input.tenantId === "string" ? input.tenantId.trim() : "";
    if (!tenantId) {
      throw new AppError(400, "INVALID_TENANT_ID", "请选择目标授权租户");
    }

    const resolved = await this.#authService.resolveUserForTenant(
      userId,
      tenantId,
    );
    if (!resolved) {
      throw new AppError(
        403,
        "TENANT_ACCESS_DENIED",
        "当前账号无权访问所选租户或租户已禁用",
      );
    }

    const { code, codeHash } = generateOAuthCode();
    await this.#codeStore.store(
      codeHash,
      {
        clientId,
        userId,
        tenantId: resolved.tenant.id,
        redirectUri,
        codeChallenge,
        permissions,
        deviceLabel: normalizeDeviceLabel(input.deviceLabel),
      },
      this.#authCodeTtlSeconds,
    );

    const callbackUrl = new URL(redirectUri);
    callbackUrl.searchParams.set("code", code);
    if (typeof input.state === "string" && input.state.trim()) {
      callbackUrl.searchParams.set("state", input.state.trim().slice(0, 256));
    }
    return { redirectUrl: callbackUrl.toString() };
  }

  async exchangeAuthorizationCode(input: {
    clientId: unknown;
    code: unknown;
    redirectUri: unknown;
    codeVerifier: unknown;
  }): Promise<OAuthTokenResponse> {
    const clientId = normalizeClientId(input.clientId);
    const redirectUri = validateLoopbackRedirectUri(input.redirectUri);
    const rawCode = typeof input.code === "string" ? input.code.trim() : "";
    const codeVerifier =
      typeof input.codeVerifier === "string" ? input.codeVerifier.trim() : "";
    if (!rawCode || !codeVerifier) {
      throw new AppError(400, "INVALID_GRANT", "缺少授权码或 code_verifier");
    }

    const payload = await this.#codeStore.consume(hashOAuthToken(rawCode));
    if (!payload) {
      throw new AppError(400, "INVALID_GRANT", "授权码无效或已过期");
    }
    if (
      payload.clientId !== clientId ||
      payload.redirectUri !== redirectUri ||
      !verifyPkceS256(codeVerifier, payload.codeChallenge)
    ) {
      throw new AppError(400, "INVALID_GRANT", "PKCE 校验失败或回调地址不匹配");
    }

    const resolved = await this.#authService.resolveUserForTenant(
      payload.userId,
      payload.tenantId,
    );
    if (!resolved || resolved.user.resetPassword) {
      throw new AppError(
        401,
        "INVALID_GRANT",
        "用户账号不可用或已失去租户权限",
      );
    }

    const now = Date.now();
    const pair = generateOAuthTokenPair();
    const accessExpiresAt = new Date(now + this.#accessTtlSeconds * 1_000);
    const refreshExpiresAt = new Date(now + this.#refreshTtlSeconds * 1_000);

    await this.#repo.create({
      clientId,
      userId: payload.userId,
      tenantId: resolved.tenant.id,
      permissions: payload.permissions,
      accessTokenHash: pair.accessTokenHash,
      refreshTokenHash: pair.refreshTokenHash,
      accessExpiresAt,
      refreshExpiresAt,
      deviceLabel: payload.deviceLabel,
    });

    return {
      tokenType: "Bearer",
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      expiresIn: this.#accessTtlSeconds,
      refreshExpiresIn: this.#refreshTtlSeconds,
      permissions: payload.permissions,
      tenant: resolved.tenant,
    };
  }

  async refreshAccessToken(input: {
    clientId: unknown;
    refreshToken: unknown;
  }): Promise<OAuthTokenResponse> {
    const clientId = normalizeClientId(input.clientId);
    const rawRefresh =
      typeof input.refreshToken === "string" ? input.refreshToken.trim() : "";
    if (!rawRefresh.startsWith(OAUTH_REFRESH_TOKEN_PREFIX)) {
      throw new AppError(400, "INVALID_GRANT", "刷新令牌无效");
    }

    const now = new Date();
    const previousHash = hashOAuthToken(rawRefresh);
    const existing = await this.#repo.findActiveByRefreshHash(
      previousHash,
      now,
    );
    if (!existing || existing.clientId !== clientId) {
      throw new AppError(400, "INVALID_GRANT", "刷新令牌无效或已过期");
    }

    const resolved = await this.#authService.resolveUserForTenant(
      existing.userId,
      existing.tenantId,
    );
    if (!resolved || resolved.user.resetPassword) {
      await this.#repo.revokeByIdForUser(existing.userId, existing.id, now);
      throw new AppError(401, "INVALID_GRANT", "账号已失效或无权访问授权租户");
    }

    const pair = generateOAuthTokenPair();
    const nextAccessExpiresAt = new Date(
      now.getTime() + this.#accessTtlSeconds * 1_000,
    );
    const nextRefreshExpiresAt = new Date(
      now.getTime() + this.#refreshTtlSeconds * 1_000,
    );

    const rotated = await this.#repo.rotateTokens({
      id: existing.id,
      previousRefreshTokenHash: previousHash,
      nextAccessTokenHash: pair.accessTokenHash,
      nextRefreshTokenHash: pair.refreshTokenHash,
      nextAccessExpiresAt,
      nextRefreshExpiresAt,
      now,
    });
    if (!rotated) {
      throw new AppError(400, "INVALID_GRANT", "刷新令牌已被使用或已失效");
    }

    return {
      tokenType: "Bearer",
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      expiresIn: this.#accessTtlSeconds,
      refreshExpiresIn: this.#refreshTtlSeconds,
      permissions: rotated.permissions,
      tenant: resolved.tenant,
    };
  }

  async authenticateBearerHeader(
    authorizationHeader: string | undefined,
  ): Promise<AuthenticatedOAuthUser> {
    const rawToken = extractBearerOAuthToken(authorizationHeader);
    if (!rawToken) {
      throw new AppError(401, "UNAUTHENTICATED", "无效的 OAuth 访问令牌");
    }
    return this.authenticateAccessToken(rawToken);
  }

  async authenticateAccessToken(
    rawToken: string,
  ): Promise<AuthenticatedOAuthUser> {
    const now = new Date();
    const record = await this.#repo.findActiveByAccessHash(
      hashOAuthToken(rawToken),
      now,
    );
    if (!record) {
      throw new AppError(401, "UNAUTHENTICATED", "访问令牌无效或已过期");
    }

    const resolved = await this.#authService.resolveUserForTenant(
      record.userId,
      record.tenantId,
    );
    if (!resolved || resolved.user.resetPassword) {
      throw new AppError(
        401,
        "UNAUTHENTICATED",
        "账号已失效或无权访问授权租户",
      );
    }

    const admin = isSystemAdmin(resolved.user.username);
    const effectivePermissions = admin
      ? [...record.permissions]
      : record.permissions.filter((p) => resolved.user.permissions.includes(p));

    if (
      !record.lastUsedAt ||
      now.getTime() - record.lastUsedAt.getTime() >= LAST_USED_TOUCH_INTERVAL_MS
    ) {
      void this.#repo.touchLastUsed(record.id, now).catch(() => {});
    }

    return {
      tokenId: record.id,
      clientId: record.clientId,
      userId: resolved.user.id,
      username: resolved.user.username,
      roleIds: resolved.user.roles.map((r) => r.id),
      tenant: resolved.tenant,
      permissions: effectivePermissions,
      isAdmin: admin,
    };
  }

  async revokeRawToken(rawToken: unknown): Promise<void> {
    if (typeof rawToken !== "string" || !rawToken.trim()) return;
    await this.#repo.revokeByTokenHash(
      hashOAuthToken(rawToken.trim()),
      new Date(),
    );
  }

  async listUserTokens(userId: string): Promise<OAuthTokenSessionItem[]> {
    return this.#repo.listActiveByUser(userId, new Date());
  }

  async revokeUserToken(userId: string, tokenId: string): Promise<void> {
    const ok = await this.#repo.revokeByIdForUser(userId, tokenId, new Date());
    if (!ok) {
      throw new AppError(404, "OAUTH_TOKEN_NOT_FOUND", "授权会话不存在");
    }
  }

  async revokeAllForUser(userId: string): Promise<number> {
    return this.#repo.revokeAllByUser(userId, new Date());
  }

  async cleanupExpiredTokens(now = new Date()): Promise<number> {
    const revokedCutoff = new Date(now.getTime() - REVOKED_RETENTION_MS);
    return this.#repo.deleteExpiredOrRevoked(now, revokedCutoff);
  }
}
