import {
  type AppCredentialLogOutcome,
  type ExternalWhoamiResponse,
  OAUTH_ACCESS_TOKEN_PREFIX,
  type PermissionCode,
  type TenantRef,
} from "@pc/shared";
import {
  APP_CREDENTIAL_KEY_PREFIX,
  formatAppCredentialActor,
} from "../app-credential/key.ts";
import type { AppCredentialRateLimitDecision } from "../app-credential/rate-limit.ts";
import type { AppCredentialAuthRecord } from "../app-credential/repository.ts";
import type { AppCredentialService } from "../app-credential/service.ts";
import { AppError } from "../errors.ts";
import type { AuthenticatedOAuthUser, OAuthService } from "../oauth/service.ts";

export type ExternalPrincipal =
  | {
      readonly kind: "app_credential";
      readonly tenant: TenantRef;
      readonly tenantId: string;
      readonly actor: string;
      readonly credentialId: string;
      readonly credentialName: string;
      readonly allowedPlaybookIds: ReadonlySet<string>;
      readonly rawAppAuth: AppCredentialAuthRecord;
    }
  | {
      readonly kind: "oauth_user";
      readonly tenant: TenantRef;
      readonly tenantId: string;
      readonly actor: string;
      readonly tokenId: string;
      readonly userId: string;
      readonly username: string;
      readonly roleIds: readonly string[];
      readonly permissions: readonly PermissionCode[];
      readonly isAdmin: boolean;
      readonly rawOAuthUser: AuthenticatedOAuthUser;
    };

export interface ExternalAuthGatewayOptions {
  readonly appCredentialService?: AppCredentialService;
  readonly oauthService?: OAuthService;
}

/**
 * Unified external authentication and authorization gateway for `/api/v1/*`.
 * Routes `Bearer pc_sk_...` to `AppCredentialService` and `Bearer pc_oat_...`
 * to `OAuthService`, exposing a single `ExternalPrincipal` to Open API handlers.
 */
export class ExternalAuthGateway {
  readonly #appCredentialService?: AppCredentialService;
  readonly #oauthService?: OAuthService;

  constructor(options: ExternalAuthGatewayOptions) {
    this.#appCredentialService = options.appCredentialService;
    this.#oauthService = options.oauthService;
  }

  async authenticateBearer(
    authorizationHeader: string | undefined,
  ): Promise<ExternalPrincipal> {
    const trimmed = authorizationHeader?.trim() ?? "";
    const match = /^Bearer\s+(\S+)$/.exec(trimmed);
    const token = match?.[1] ?? "";
    if (!token) {
      throw new AppError(401, "UNAUTHENTICATED", "缺少有效的 Bearer 凭证");
    }

    if (token.startsWith(APP_CREDENTIAL_KEY_PREFIX)) {
      if (!this.#appCredentialService) {
        throw new AppError(401, "UNAUTHENTICATED", "应用凭证鉴权未启用");
      }
      const auth =
        await this.#appCredentialService.authenticateBearerHeader(trimmed);
      return {
        kind: "app_credential",
        tenant: {
          id: auth.tenantId,
          code: auth.tenantCode,
          name: auth.tenantName,
          status: auth.tenantStatus,
        },
        tenantId: auth.tenantId,
        actor: formatAppCredentialActor(auth.name),
        credentialId: auth.id,
        credentialName: auth.name,
        allowedPlaybookIds: auth.playbookIds,
        rawAppAuth: auth,
      };
    }

    if (token.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)) {
      if (!this.#oauthService) {
        throw new AppError(401, "UNAUTHENTICATED", "OAuth 鉴权未启用");
      }
      const user = await this.#oauthService.authenticateAccessToken(token);
      return {
        kind: "oauth_user",
        tenant: user.tenant,
        tenantId: user.tenant.id,
        actor: user.username,
        tokenId: user.tokenId,
        userId: user.userId,
        username: user.username,
        roleIds: user.roleIds,
        permissions: user.permissions,
        isAdmin: user.isAdmin,
        rawOAuthUser: user,
      };
    }

    throw new AppError(401, "UNAUTHENTICATED", "无效或已过期的凭证");
  }

  async consumeRateLimit(
    principal: ExternalPrincipal,
  ): Promise<AppCredentialRateLimitDecision | null> {
    if (principal.kind !== "app_credential" || !this.#appCredentialService) {
      return null;
    }
    return this.#appCredentialService.consumeRateLimit(principal.rawAppAuth);
  }

  async recordAuditLog(
    principal: ExternalPrincipal,
    entry: {
      method: string;
      path: string;
      playbookCode: string;
      statusCode: number;
      outcome: AppCredentialLogOutcome;
      errorCode: string;
      traceId: string;
      ip: string;
      durationMs: number;
    },
  ): Promise<void> {
    if (principal.kind !== "app_credential" || !this.#appCredentialService) {
      return;
    }
    await this.#appCredentialService.recordCallLog({
      tenantId: principal.tenantId,
      credentialId: principal.credentialId,
      credentialName: principal.credentialName,
      ...entry,
    });
  }

  requireOAuthUser(
    principal: ExternalPrincipal,
  ): Extract<ExternalPrincipal, { kind: "oauth_user" }> {
    if (principal.kind !== "oauth_user") {
      throw new AppError(
        403,
        "FORBIDDEN",
        "该接口仅允许已授权用户令牌调用，不支持应用凭证",
      );
    }
    return principal;
  }

  requirePermission(
    principal: ExternalPrincipal,
    permission: PermissionCode,
  ): void {
    this.requireAnyPermission(principal, [permission]);
  }

  requireAnyPermission(
    principal: ExternalPrincipal,
    permissions: readonly PermissionCode[],
  ): void {
    if (principal.kind === "app_credential") {
      // App credentials are authorized via explicit playbook whitelist grants.
      return;
    }
    if (!permissions.some((p) => principal.permissions.includes(p))) {
      throw new AppError(403, "FORBIDDEN", "当前令牌缺少执行该操作的权限");
    }
  }

  toWhoamiResponse(principal: ExternalPrincipal): ExternalWhoamiResponse {
    if (principal.kind === "app_credential") {
      return {
        authType: "app_credential",
        actor: principal.actor,
        tenant: principal.tenant,
        permissions: ["playbook:read"],
        credentialId: principal.credentialId,
        credentialName: principal.credentialName,
      };
    }
    return {
      authType: "oauth_user",
      actor: principal.actor,
      tenant: principal.tenant,
      permissions: [...principal.permissions],
      userId: principal.userId,
      username: principal.username,
    };
  }
}
