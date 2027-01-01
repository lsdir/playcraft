import { createHash, randomBytes } from "node:crypto";
import {
  type ExternalExecutionDetail,
  type ExternalExecutionItem,
  type ExternalPlaybookDetail,
  type ExternalPlaybookDraft,
  type ExternalPlaybookSummary,
  type ExternalSubmitExecutionResponse,
  type ExternalTestPlaybookResponse,
  type ExternalWhoamiResponse,
  OAUTH_ACCESS_TOKEN_PREFIX,
  OAUTH_CLI_CLIENT_ID,
  OAUTH_REFRESH_TOKEN_PREFIX,
  type OAuthAuthorizeResponse,
  type OAuthTokenResponse,
  type OAuthTokenSessionItem,
  type PaginatedResult,
  type PlaybookDetail,
  type PlaybookExecutionResult,
  SYSTEM_ADMIN_USERNAME,
  isPlaybookExecutionTerminal,
} from "@pc/shared";
import { describe, expect, it } from "vitest";
import { buildApp } from "../app.ts";
import {
  SYSTEM_ADMIN_DEFAULT_PASSWORD,
  bootstrapAuthData,
} from "../auth/bootstrap.ts";
import { InMemoryAuthRepository } from "../auth/in-memory-repository.ts";
import { AuthService } from "../auth/service.ts";
import { SESSION_COOKIE_NAME } from "../auth/session.ts";
import { InMemoryOperationLogRepository } from "../operation-log/in-memory-repository.ts";
import { InMemoryPlaybookExecutionRepository } from "../playbook/execution-repository.ts";
import { InMemoryPlaybookRepository } from "../playbook/in-memory-repository.ts";
import type { PlaybookRunner } from "../playbook/runner.ts";
import { PlaybookService } from "../playbook/service.ts";
import { InMemoryOAuthCodeStore } from "./code-store.ts";
import { InMemoryOAuthTokenRepository } from "./repository.ts";
import { OAuthService } from "./service.ts";

function extractSessionCookie(
  setCookieHeader: string | string[] | undefined,
): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const found = list.find((item) => item.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!found) throw new Error("Missing session cookie");
  return found.split(";")[0] ?? "";
}

function makePkcePair() {
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

async function createOAuthTestEnv() {
  const authRepo = new InMemoryAuthRepository();
  await bootstrapAuthData(authRepo);
  const authService = new AuthService(authRepo, 7);
  const operationLogRepo = new InMemoryOperationLogRepository();
  const playbookRepo = new InMemoryPlaybookRepository();

  const playbookMeta = new Map<string, { code: string; name: string }>();
  const executionRepo = new InMemoryPlaybookExecutionRepository(
    (_tenantId, playbookId) => {
      const meta = playbookMeta.get(playbookId);
      return {
        playbookCode: meta?.code ?? "",
        playbookName: meta?.name ?? "",
        versionNumber: 1,
      };
    },
  );

  const runner: PlaybookRunner = {
    capabilities: {
      mode: "http",
      isolationLevel: "container",
      supportsNetworkPolicy: true,
      supportsHardMemoryLimit: true,
    },
    async healthCheck() {
      return { ok: true, mode: "http", detail: "test" };
    },
    async run(request): Promise<PlaybookExecutionResult> {
      return {
        invocationId: request.invocationId,
        ok: true,
        output: { ok: true, received: request.input },
        logs: [
          {
            timestamp: new Date().toISOString(),
            level: "info",
            message: "ran playbook",
          },
        ],
        executor: { hostname: "worker-1" },
        durationMs: 8,
      };
    },
  };

  const playbookService = new PlaybookService(
    playbookRepo,
    undefined,
    runner,
    undefined,
    executionRepo,
  );

  const oauthRepo = new InMemoryOAuthTokenRepository((tenantId) => ({
    code: tenantId === "tenant-default" ? "default" : "t",
    name: "Default Tenant",
  }));
  const codeStore = new InMemoryOAuthCodeStore();
  const oauthService = new OAuthService(oauthRepo, codeStore, authService);
  authService.setOnRevokeUserSessions(async (userId) => {
    await oauthService.revokeAllForUser(userId);
  });

  const app = buildApp({
    authService,
    operationLogRepository: operationLogRepo,
    playbookService,
    playbookExecutionRepository: executionRepo,
    oauthService,
    logger: false,
  });

  // Login admin and complete forced password change
  const loginRes = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: {
      username: SYSTEM_ADMIN_USERNAME,
      password: SYSTEM_ADMIN_DEFAULT_PASSWORD,
    },
  });
  const adminCookie = extractSessionCookie(loginRes.headers["set-cookie"]);
  await app.inject({
    method: "POST",
    url: "/api/auth/change-password",
    headers: { cookie: adminCookie },
    payload: {
      currentPassword: SYSTEM_ADMIN_DEFAULT_PASSWORD,
      newPassword: "AdminPassword123!",
    },
  });

  const meRes = await app.inject({
    method: "GET",
    url: "/api/auth/me",
    headers: { cookie: adminCookie },
  });
  const tenantId = (meRes.json() as { user: { tenantId: string } }).user
    .tenantId;

  const createPublishedPlaybook = async (code: string, name: string) => {
    const createRes = await app.inject({
      method: "POST",
      url: "/api/playbooks",
      headers: { cookie: adminCookie },
      payload: { code, name, sop: "test" },
    });
    const pb = createRes.json() as PlaybookDetail;
    await app.inject({
      method: "PATCH",
      url: `/api/playbooks/${pb.id}/draft`,
      headers: { cookie: adminCookie },
      payload: {
        develop: {
          code: "export async function execute(input: Record<string, unknown>) { return { ok: true, received: input }; }",
        },
        testCases: [],
      },
    });
    for (const stage of ["requirements", "design", "develop"] as const) {
      await app.inject({
        method: "POST",
        url: `/api/playbooks/${pb.id}/stages/${stage}/confirm`,
        headers: { cookie: adminCookie },
      });
    }
    await app.inject({
      method: "POST",
      url: `/api/playbooks/${pb.id}/test`,
      headers: { cookie: adminCookie },
      payload: {},
    });
    const pubRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pb.id}/publish`,
      headers: { cookie: adminCookie },
      payload: { changelog: "v1" },
    });
    playbookMeta.set(pb.id, { code, name });
    return pubRes.json() as PlaybookDetail;
  };

  return {
    app,
    adminCookie,
    tenantId,
    oauthService,
    authRepo,
    createPublishedPlaybook,
  };
}

describe("OAuth 2.0 PKCE routes & unified external API", () => {
  it("completes PKCE S256 authorization, rejects replay/bad verifier/non-loopback, rotates refresh token, and accesses /api/v1/*", async () => {
    const { app, adminCookie, tenantId, createPublishedPlaybook } =
      await createOAuthTestEnv();
    const pb = await createPublishedPlaybook("cli-echo", "CLI 回声剧本");

    const { verifier, challenge } = makePkcePair();
    const redirectUri = "http://127.0.0.1:43210/callback";

    // Reject non-loopback redirect_uri
    const badRedirect = await app.inject({
      method: "POST",
      url: "/api/oauth/authorize",
      headers: { cookie: adminCookie },
      payload: {
        clientId: OAUTH_CLI_CLIENT_ID,
        redirectUri: "https://evil.example.com/callback",
        codeChallenge: challenge,
        codeChallengeMethod: "S256",
        tenantId,
        permissions: ["playbook:read", "playbook_execution:read"],
      },
    });
    expect(badRedirect.statusCode).toBe(400);

    // Approve authorization
    const authRes = await app.inject({
      method: "POST",
      url: "/api/oauth/authorize",
      headers: { cookie: adminCookie },
      payload: {
        clientId: OAUTH_CLI_CLIENT_ID,
        redirectUri,
        state: "state-xyz",
        codeChallenge: challenge,
        codeChallengeMethod: "S256",
        tenantId,
        permissions: ["playbook:read", "playbook_execution:read"],
        deviceLabel: "dev-laptop",
      },
    });
    expect(authRes.statusCode).toBe(200);
    const { redirectUrl } = authRes.json() as OAuthAuthorizeResponse;
    const parsedCallback = new URL(redirectUrl);
    expect(parsedCallback.origin).toBe("http://127.0.0.1:43210");
    expect(parsedCallback.searchParams.get("state")).toBe("state-xyz");
    const code = parsedCallback.searchParams.get("code") ?? "";
    expect(code.length).toBeGreaterThan(20);

    // Wrong verifier consumes code and fails
    const badVerifierRes = await app.inject({
      method: "POST",
      url: "/api/oauth/token",
      payload: {
        grant_type: "authorization_code",
        client_id: OAUTH_CLI_CLIENT_ID,
        code,
        redirect_uri: redirectUri,
        code_verifier:
          "wrong-verifier-value-that-is-at-least-43-characters-long",
      },
    });
    expect(badVerifierRes.statusCode).toBe(400);

    // Replaying consumed code fails
    const replayRes = await app.inject({
      method: "POST",
      url: "/api/oauth/token",
      payload: {
        grant_type: "authorization_code",
        client_id: OAUTH_CLI_CLIENT_ID,
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      },
    });
    expect(replayRes.statusCode).toBe(400);

    // Issue fresh code and exchange with valid verifier
    const authRes2 = await app.inject({
      method: "POST",
      url: "/api/oauth/authorize",
      headers: { cookie: adminCookie },
      payload: {
        clientId: OAUTH_CLI_CLIENT_ID,
        redirectUri,
        codeChallenge: challenge,
        codeChallengeMethod: "S256",
        tenantId,
        permissions: [
          "playbook:read",
          "playbook:write",
          "playbook_execution:read",
        ],
        deviceLabel: "dev-laptop",
      },
    });
    const code2 =
      new URL(
        (authRes2.json() as OAuthAuthorizeResponse).redirectUrl,
      ).searchParams.get("code") ?? "";

    const tokenRes = await app.inject({
      method: "POST",
      url: "/api/oauth/token",
      payload: {
        grant_type: "authorization_code",
        client_id: OAUTH_CLI_CLIENT_ID,
        code: code2,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      },
    });
    expect(tokenRes.statusCode).toBe(200);
    const tokens = tokenRes.json() as OAuthTokenResponse;
    expect(tokens.accessToken.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)).toBe(true);
    expect(tokens.refreshToken.startsWith(OAUTH_REFRESH_TOKEN_PREFIX)).toBe(
      true,
    );

    // Access /api/v1/whoami, /api/v1/playbooks, /api/v1/playbooks/:code/executions
    const whoamiRes = await app.inject({
      method: "GET",
      url: "/api/v1/whoami",
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(whoamiRes.statusCode).toBe(200);
    const whoami = whoamiRes.json() as ExternalWhoamiResponse;
    expect(whoami.authType).toBe("oauth_user");
    expect(whoami.username).toBe(SYSTEM_ADMIN_USERNAME);

    const listRes = await app.inject({
      method: "GET",
      url: "/api/v1/playbooks",
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as PaginatedResult<ExternalPlaybookSummary>;
    expect(listBody.items.map((i) => i.code)).toEqual([pb.code]);

    const submitRes = await app.inject({
      method: "POST",
      url: `/api/v1/playbooks/${pb.code}/executions`,
      headers: { authorization: `Bearer ${tokens.accessToken}` },
      payload: { input: { hello: "cli" } },
    });
    expect(submitRes.statusCode).toBe(202);
    const accepted = submitRes.json() as ExternalSubmitExecutionResponse;

    let detail: ExternalExecutionDetail | null = null;
    for (let i = 0; i < 30; i++) {
      const poll = await app.inject({
        method: "GET",
        url: `/api/v1/executions/${accepted.executionId}`,
        headers: { authorization: `Bearer ${tokens.accessToken}` },
      });
      expect(poll.statusCode).toBe(200);
      detail = poll.json() as ExternalExecutionDetail;
      if (isPlaybookExecutionTerminal(detail.status)) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(detail?.status).toBe("succeeded");
    expect(detail?.output).toEqual({ ok: true, received: { hello: "cli" } });
    expect(detail?.logs.length).toBeGreaterThan(0);

    // List executions via /api/v1/executions
    const listExecRes = await app.inject({
      method: "GET",
      url: `/api/v1/executions?playbookCode=${pb.code}&status=succeeded`,
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(listExecRes.statusCode).toBe(200);
    const execPage =
      listExecRes.json() as PaginatedResult<ExternalExecutionItem>;
    expect(execPage.items.map((item) => item.id)).toContain(
      accepted.executionId,
    );

    // Local authoring workflow: POST create -> GET draft -> PATCH draft -> confirm -> test -> publish
    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/playbooks",
      headers: { authorization: `Bearer ${tokens.accessToken}` },
      payload: {
        code: "cli-created",
        name: "CLI 新建剧本",
        description: "created via external API",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdDraft = createRes.json() as ExternalPlaybookDraft;
    expect(createdDraft.code).toBe("cli-created");
    expect(createdDraft.name).toBe("CLI 新建剧本");
    expect(createdDraft.status).toBe("draft");
    expect(createdDraft.activeVersion).toBeNull();

    const duplicateCreateRes = await app.inject({
      method: "POST",
      url: "/api/v1/playbooks",
      headers: { authorization: `Bearer ${tokens.accessToken}` },
      payload: { code: "cli-created", name: "重复创建" },
    });
    expect(duplicateCreateRes.statusCode).toBe(409);

    const draftRes = await app.inject({
      method: "GET",
      url: `/api/v1/playbooks/${pb.code}/draft`,
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(draftRes.statusCode).toBe(200);
    const draft = draftRes.json() as ExternalPlaybookDraft;
    expect(draft.code).toBe(pb.code);
    expect(draft.activeVersion).toBe(1);

    const nextCode =
      "export async function execute(input: Record<string, unknown>) { return { ok: true, v: 2, received: input }; }";
    const patchDraftRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/playbooks/${pb.code}/draft`,
      headers: { authorization: `Bearer ${tokens.accessToken}` },
      payload: {
        develop: { code: nextCode },
        requirements: "Updated via CLI",
      },
    });
    expect(patchDraftRes.statusCode).toBe(200);
    const patched = patchDraftRes.json() as ExternalPlaybookDraft;
    expect(patched.hasDraft).toBe(true);
    expect(patched.requirements).toBe("Updated via CLI");

    for (const stage of ["requirements", "design", "develop"] as const) {
      const confirmRes = await app.inject({
        method: "POST",
        url: `/api/v1/playbooks/${pb.code}/confirm`,
        headers: { authorization: `Bearer ${tokens.accessToken}` },
        payload: { stage },
      });
      expect(confirmRes.statusCode).toBe(200);
    }

    const testRes = await app.inject({
      method: "POST",
      url: `/api/v1/playbooks/${pb.code}/test`,
      headers: { authorization: `Bearer ${tokens.accessToken}` },
      payload: {},
    });
    expect(testRes.statusCode).toBe(200);
    expect((testRes.json() as ExternalTestPlaybookResponse).ok).toBe(true);

    const publishRes = await app.inject({
      method: "POST",
      url: `/api/v1/playbooks/${pb.code}/publish`,
      headers: { authorization: `Bearer ${tokens.accessToken}` },
      payload: { changelog: "Published from CLI" },
    });
    expect(publishRes.statusCode).toBe(200);
    expect((publishRes.json() as ExternalPlaybookDetail).activeVersion).toBe(2);

    // Refresh token rotation invalidates previous refresh and access tokens
    const refreshRes = await app.inject({
      method: "POST",
      url: "/api/oauth/token",
      payload: {
        grant_type: "refresh_token",
        client_id: OAUTH_CLI_CLIENT_ID,
        refresh_token: tokens.refreshToken,
      },
    });
    expect(refreshRes.statusCode).toBe(200);
    const rotated = refreshRes.json() as OAuthTokenResponse;
    expect(rotated.accessToken).not.toBe(tokens.accessToken);
    expect(rotated.refreshToken).not.toBe(tokens.refreshToken);

    const oldRefreshReplay = await app.inject({
      method: "POST",
      url: "/api/oauth/token",
      payload: {
        grant_type: "refresh_token",
        client_id: OAUTH_CLI_CLIENT_ID,
        refresh_token: tokens.refreshToken,
      },
    });
    expect(oldRefreshReplay.statusCode).toBe(400);

    // List active sessions & revoke via /api/oauth/tokens/:id
    const sessionsRes = await app.inject({
      method: "GET",
      url: "/api/oauth/tokens",
      headers: { cookie: adminCookie },
    });
    expect(sessionsRes.statusCode).toBe(200);
    const { items: sessions } = sessionsRes.json() as {
      items: OAuthTokenSessionItem[];
    };
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.deviceLabel).toBe("dev-laptop");

    const delRes = await app.inject({
      method: "DELETE",
      url: `/api/oauth/tokens/${sessions[0]?.id}`,
      headers: { cookie: adminCookie },
    });
    expect(delRes.statusCode).toBe(204);

    // Revoked token immediately fails on /api/v1/whoami
    const afterRevoke = await app.inject({
      method: "GET",
      url: "/api/v1/whoami",
      headers: { authorization: `Bearer ${rotated.accessToken}` },
    });
    expect(afterRevoke.statusCode).toBe(401);
  });

  it("intersects real-time RBAC permissions and revokes OAuth tokens on password change or user disable", async () => {
    const { app, adminCookie, tenantId } = await createOAuthTestEnv();

    // Create a role with only playbook:read, a user, and add them to the tenant
    const roleRes = await app.inject({
      method: "POST",
      url: "/api/admin/roles",
      headers: { cookie: adminCookie },
      payload: {
        code: "cli_reader",
        name: "CLI 只读角色",
        permissions: ["playbook:read"],
      },
    });
    expect(roleRes.statusCode).toBe(201);
    const roleId = (roleRes.json() as { role: { id: string } }).role.id;

    const userRes = await app.inject({
      method: "POST",
      url: "/api/admin/users",
      headers: { cookie: adminCookie },
      payload: {
        username: "alice",
        nickName: "Alice",
      },
    });
    expect(userRes.statusCode).toBe(201);
    const createdUser = userRes.json() as {
      user: { id: string };
      temporaryPassword: string;
    };
    const userId = createdUser.user.id;

    const memberRes = await app.inject({
      method: "POST",
      url: "/api/admin/members",
      headers: { cookie: adminCookie },
      payload: {
        userId,
        roleIds: [roleId],
      },
    });
    expect(memberRes.statusCode).toBe(201);

    // Alice logs in and changes initial password
    const aliceLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "alice", password: createdUser.temporaryPassword },
    });
    expect(aliceLogin.statusCode).toBe(200);
    const aliceCookie = extractSessionCookie(aliceLogin.headers["set-cookie"]);
    const aliceChangePwd = await app.inject({
      method: "POST",
      url: "/api/auth/change-password",
      headers: { cookie: aliceCookie },
      payload: {
        currentPassword: createdUser.temporaryPassword,
        newPassword: "AliceNewPassword123!",
      },
    });
    expect(aliceChangePwd.statusCode).toBe(200);

    // Alice authorizes CLI requesting playbook:read + playbook:write
    const { verifier, challenge } = makePkcePair();
    const redirectUri = "http://127.0.0.1:43211/callback";
    const authRes = await app.inject({
      method: "POST",
      url: "/api/oauth/authorize",
      headers: { cookie: aliceCookie },
      payload: {
        clientId: OAUTH_CLI_CLIENT_ID,
        redirectUri,
        codeChallenge: challenge,
        codeChallengeMethod: "S256",
        tenantId,
        permissions: ["playbook:read", "playbook:write"],
      },
    });
    expect(authRes.statusCode).toBe(200);
    const code =
      new URL(
        (authRes.json() as OAuthAuthorizeResponse).redirectUrl,
      ).searchParams.get("code") ?? "";
    const tokenRes = await app.inject({
      method: "POST",
      url: "/api/oauth/token",
      payload: {
        grant_type: "authorization_code",
        client_id: OAUTH_CLI_CLIENT_ID,
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      },
    });
    expect(tokenRes.statusCode).toBe(200);
    const tokens = tokenRes.json() as OAuthTokenResponse;

    // Effective permissions must be real-time intersection: only playbook:read!
    const whoamiRes = await app.inject({
      method: "GET",
      url: "/api/v1/whoami",
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(whoamiRes.statusCode).toBe(200);
    expect((whoamiRes.json() as ExternalWhoamiResponse).permissions).toEqual([
      "playbook:read",
    ]);

    // Read-only OAuth user is forbidden from draft authoring endpoints
    const forbiddenCreate = await app.inject({
      method: "POST",
      url: "/api/v1/playbooks",
      headers: { authorization: `Bearer ${tokens.accessToken}` },
      payload: { code: "forbidden-pb", name: "无权创建" },
    });
    expect(forbiddenCreate.statusCode).toBe(403);

    const forbiddenDraft = await app.inject({
      method: "GET",
      url: "/api/v1/playbooks/any-pb/draft",
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(forbiddenDraft.statusCode).toBe(403);

    // Admin disables Alice -> OAuth token is revoked immediately
    const disableRes = await app.inject({
      method: "PATCH",
      url: `/api/admin/users/${userId}`,
      headers: { cookie: adminCookie },
      payload: { status: "disabled" },
    });
    expect(disableRes.statusCode).toBe(200);

    const deniedAfterDisable = await app.inject({
      method: "GET",
      url: "/api/v1/whoami",
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(deniedAfterDisable.statusCode).toBe(401);
  });

  it("allows OAuth token with only playbook_execution:read to list and read executions", async () => {
    const { app, adminCookie, tenantId, createPublishedPlaybook } =
      await createOAuthTestEnv();
    const pb = await createPublishedPlaybook("exec-only-pb", "执行查询剧本");

    const submitRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pb.id}/invoke`,
      headers: { cookie: adminCookie },
      payload: { input: { check: true } },
    });
    expect(submitRes.statusCode).toBe(202);
    const { executionId } = submitRes.json() as { executionId: string };

    const { verifier, challenge } = makePkcePair();
    const redirectUri = "http://127.0.0.1:43212/callback";
    const authRes = await app.inject({
      method: "POST",
      url: "/api/oauth/authorize",
      headers: { cookie: adminCookie },
      payload: {
        clientId: OAUTH_CLI_CLIENT_ID,
        redirectUri,
        codeChallenge: challenge,
        codeChallengeMethod: "S256",
        tenantId,
        permissions: ["playbook_execution:read"],
      },
    });
    expect(authRes.statusCode).toBe(200);
    const code =
      new URL(
        (authRes.json() as OAuthAuthorizeResponse).redirectUrl,
      ).searchParams.get("code") ?? "";
    const tokenRes = await app.inject({
      method: "POST",
      url: "/api/oauth/token",
      payload: {
        grant_type: "authorization_code",
        client_id: OAUTH_CLI_CLIENT_ID,
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      },
    });
    expect(tokenRes.statusCode).toBe(200);
    const tokens = tokenRes.json() as OAuthTokenResponse;

    const listRes = await app.inject({
      method: "GET",
      url: "/api/v1/executions",
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as PaginatedResult<ExternalExecutionItem>;
    expect(listBody.items.some((item) => item.id === executionId)).toBe(true);

    const detailRes = await app.inject({
      method: "GET",
      url: `/api/v1/executions/${executionId}`,
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(detailRes.statusCode).toBe(200);
    expect((detailRes.json() as ExternalExecutionDetail).id).toBe(executionId);

    const playbooksDenied = await app.inject({
      method: "GET",
      url: "/api/v1/playbooks",
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(playbooksDenied.statusCode).toBe(403);
  });
});
