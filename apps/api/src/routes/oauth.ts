import type {
  OAuthAuthorizeRequest,
  OAuthAuthorizeResponse,
  OAuthTokenResponse,
  OAuthTokenSessionItem,
} from "@pc/shared";
import type { FastifyInstance } from "fastify";
import type { AuthGuards } from "../auth/guards.ts";
import { AppError } from "../errors.ts";
import type { OAuthService } from "../oauth/service.ts";

export interface OAuthRoutesOptions {
  readonly oauthService: OAuthService;
  readonly guards: AuthGuards;
}

interface RawTokenExchangeBody {
  grantType?: string;
  grant_type?: string;
  clientId?: string;
  client_id?: string;
  code?: string;
  redirectUri?: string;
  redirect_uri?: string;
  codeVerifier?: string;
  code_verifier?: string;
  refreshToken?: string;
  refresh_token?: string;
}

export function registerOAuthRoutes(
  app: FastifyInstance,
  options: OAuthRoutesOptions,
): void {
  const { oauthService, guards } = options;

  app.post<{ Body: OAuthAuthorizeRequest }>(
    "/api/oauth/authorize",
    {
      preHandler: guards.requireActiveSession,
      config: {
        audit: {
          action: "oauth.authorize",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<OAuthAuthorizeResponse> => {
      const userId = request.authUser?.id;
      if (!userId) {
        throw new AppError(401, "UNAUTHENTICATED", "请先登录");
      }
      return oauthService.authorize(
        userId,
        request.body ?? ({} as OAuthAuthorizeRequest),
      );
    },
  );

  app.post<{ Body: RawTokenExchangeBody }>(
    "/api/oauth/token",
    async (request, reply): Promise<OAuthTokenResponse> => {
      reply.header("Cache-Control", "no-store");
      reply.header("Pragma", "no-cache");

      const body = request.body ?? {};
      const grantType = (body.grantType ?? body.grant_type ?? "").trim();
      const clientId = body.clientId ?? body.client_id;

      if (grantType === "authorization_code") {
        return oauthService.exchangeAuthorizationCode({
          clientId,
          code: body.code,
          redirectUri: body.redirectUri ?? body.redirect_uri,
          codeVerifier: body.codeVerifier ?? body.code_verifier,
        });
      }

      if (grantType === "refresh_token") {
        return oauthService.refreshAccessToken({
          clientId,
          refreshToken: body.refreshToken ?? body.refresh_token,
        });
      }

      throw new AppError(
        400,
        "UNSUPPORTED_GRANT_TYPE",
        "不支持的 grant_type，仅支持 authorization_code 与 refresh_token",
      );
    },
  );

  app.post<{ Body: { token?: string } }>(
    "/api/oauth/revoke",
    async (request, reply): Promise<void> => {
      await oauthService.revokeRawToken(request.body?.token);
      return reply.status(204).send();
    },
  );

  app.get(
    "/api/oauth/tokens",
    { preHandler: guards.requireActiveSession },
    async (request): Promise<{ items: OAuthTokenSessionItem[] }> => {
      const userId = request.authUser?.id;
      if (!userId) {
        throw new AppError(401, "UNAUTHENTICATED", "请先登录");
      }
      const items = await oauthService.listUserTokens(userId);
      return { items };
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/oauth/tokens/:id",
    {
      preHandler: guards.requireActiveSession,
      config: {
        audit: {
          action: "oauth.token.revoke",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<void> => {
      const userId = request.authUser?.id;
      if (!userId) {
        throw new AppError(401, "UNAUTHENTICATED", "请先登录");
      }
      await oauthService.revokeUserToken(userId, request.params.id);
      return reply.status(204).send();
    },
  );
}
