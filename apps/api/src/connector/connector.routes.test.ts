import { type ConnectorDetail, SYSTEM_ADMIN_USERNAME } from "@pc/shared";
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
import { InMemoryConnectorRepository } from "./in-memory-repository.ts";
import { ConnectorService } from "./service.ts";

function extractSessionCookie(
  setCookieHeader: string | string[] | undefined,
): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const found = list.find((item) => item.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!found) throw new Error("Missing session cookie in response");
  return found.split(";")[0] ?? "";
}

async function createTestServer() {
  const authRepo = new InMemoryAuthRepository();
  await bootstrapAuthData(authRepo);
  const authService = new AuthService(authRepo, 7);
  const opLogRepo = new InMemoryOperationLogRepository();
  const connectorRepo = new InMemoryConnectorRepository();
  const connectorService = new ConnectorService(connectorRepo);

  const app = buildApp({
    authService,
    operationLogRepository: opLogRepo,
    connectorService,
    logger: false,
  });

  const loginRes = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: {
      username: SYSTEM_ADMIN_USERNAME,
      password: SYSTEM_ADMIN_DEFAULT_PASSWORD,
    },
  });
  expect(loginRes.statusCode).toBe(200);
  const cookie = extractSessionCookie(loginRes.headers["set-cookie"]);

  const changePwdRes = await app.inject({
    method: "POST",
    url: "/api/auth/change-password",
    headers: { cookie },
    payload: {
      currentPassword: SYSTEM_ADMIN_DEFAULT_PASSWORD,
      newPassword: "NewAdminPassword!123",
    },
  });
  expect(changePwdRes.statusCode).toBe(200);

  return { app, cookie, connectorRepo, authRepo };
}

describe("connector management routes", () => {
  it("rejects unauthenticated requests", async () => {
    const { app } = await createTestServer();
    const res = await app.inject({ method: "GET", url: "/api/connectors" });
    expect(res.statusCode).toBe(401);
  });

  it("supports CRUD, kebab-case validation, immutable publish, reset-draft, grants, and reference-protected delete", async () => {
    const { app, cookie, connectorRepo } = await createTestServer();

    // Rejects snake_case / invalid code
    const badCode = await app.inject({
      method: "POST",
      url: "/api/connectors",
      headers: { cookie },
      payload: { code: "bad_code", name: "Bad" },
    });
    expect(badCode.statusCode).toBe(400);

    // Creates connector in draft status
    const createRes = await app.inject({
      method: "POST",
      url: "/api/connectors",
      headers: { cookie },
      payload: {
        code: "github-issues",
        name: "GitHub Issues",
        description: "Create issues",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<ConnectorDetail>();
    expect(created.status).toBe("draft");
    expect(created.activeVersionId).toBeNull();
    expect(created.hasUnpublishedChanges).toBe(true);

    // Duplicate code returns 409
    const dupRes = await app.inject({
      method: "POST",
      url: "/api/connectors",
      headers: { cookie },
      payload: { code: "github-issues", name: "Duplicate" },
    });
    expect(dupRes.statusCode).toBe(409);

    // Cannot enable unpublished connector
    const badEnable = await app.inject({
      method: "PATCH",
      url: `/api/connectors/${created.id}`,
      headers: { cookie },
      payload: { status: "enabled" },
    });
    expect(badEnable.statusCode).toBe(400);

    // Publishes v1 -> activeVersionId set, status enabled, draft cleared
    const pub1 = await app.inject({
      method: "POST",
      url: `/api/connectors/${created.id}/publish`,
      headers: { cookie },
      payload: { changelog: "init v1" },
    });
    expect(pub1.statusCode).toBe(200);
    const v1 = pub1.json<ConnectorDetail>();
    expect(v1.status).toBe("enabled");
    expect(v1.activeVersion).toBe(1);
    expect(v1.activeVersionId).toBeTruthy();
    expect(v1.hasUnpublishedChanges).toBe(false);
    expect(v1.versions[0]?.isActive).toBe(true);

    // Rejects CRLF header injection in draft update
    const badHeader = await app.inject({
      method: "PATCH",
      url: `/api/connectors/${created.id}`,
      headers: { cookie },
      payload: {
        draft: {
          config: {
            method: "POST",
            url: "https://api.github.com/repos/a/b/issues",
            headers: [{ key: "X-Test", value: "foo\r\nbar", enabled: true }],
            query: [],
            bodyType: "json",
            body: "{}",
            timeoutMs: 10000,
          },
          schemas: {
            input: { type: "object", properties: {} },
            output: {
              type: "json",
              schema: { type: "object", properties: {} },
            },
          },
        },
      },
    });
    expect(badHeader.statusCode).toBe(400);

    // Valid draft update then reset-draft clears draft and preserves v1
    const patchDraft = await app.inject({
      method: "PATCH",
      url: `/api/connectors/${created.id}`,
      headers: { cookie },
      payload: {
        draft: {
          config: {
            method: "POST",
            url: "https://api.github.com/repos/{{owner}}/{{repo}}/issues",
            headers: [
              {
                key: "Authorization",
                value: "Bearer {{token}}",
                enabled: true,
              },
            ],
            query: [],
            bodyType: "json",
            body: '{"title":"{{title}}"}',
            timeoutMs: 10000,
          },
          schemas: {
            input: { type: "object", properties: {} },
            output: {
              type: "json",
              schema: { type: "object", properties: {} },
            },
          },
        },
      },
    });
    expect(patchDraft.statusCode).toBe(200);
    expect(patchDraft.json<ConnectorDetail>().hasUnpublishedChanges).toBe(true);

    const resetRes = await app.inject({
      method: "POST",
      url: `/api/connectors/${created.id}/reset-draft`,
      headers: { cookie },
    });
    expect(resetRes.statusCode).toBe(200);
    expect(resetRes.json<ConnectorDetail>().hasUnpublishedChanges).toBe(false);
    expect(resetRes.json<ConnectorDetail>().activeVersionId).toBe(
      v1.activeVersionId,
    );

    // Grants add/list/remove
    const addGrant = await app.inject({
      method: "POST",
      url: `/api/connectors/${created.id}/grants`,
      headers: { cookie },
      payload: { subjectType: "role", subjectId: "role-1" },
    });
    expect(addGrant.statusCode).toBe(201);

    const listGrants = await app.inject({
      method: "GET",
      url: `/api/connectors/${created.id}/grants`,
      headers: { cookie },
    });
    expect(listGrants.statusCode).toBe(200);
    expect(listGrants.json()).toHaveLength(1);

    const rmGrant = await app.inject({
      method: "DELETE",
      url: `/api/connectors/${created.id}/grants/role/role-1`,
      headers: { cookie },
    });
    expect(rmGrant.statusCode).toBe(204);

    // Delete blocked when referenced by a playbook version
    connectorRepo.setReferenceCount(created.id, 1);
    const blockedDel = await app.inject({
      method: "DELETE",
      url: `/api/connectors/${created.id}`,
      headers: { cookie },
    });
    expect(blockedDel.statusCode).toBe(409);

    // Delete succeeds once unreferenced
    connectorRepo.setReferenceCount(created.id, 0);
    const okDel = await app.inject({
      method: "DELETE",
      url: `/api/connectors/${created.id}`,
      headers: { cookie },
    });
    expect(okDel.statusCode).toBe(204);
  });

  it("enforces connector:use and explicit grants for non-admin users", async () => {
    const { app, cookie: adminCookie } = await createTestServer();

    // Admin creates & publishes a connector
    const createConn = await app.inject({
      method: "POST",
      url: "/api/connectors",
      headers: { cookie: adminCookie },
      payload: { code: "ext-api", name: "Ext API" },
    });
    expect(createConn.statusCode).toBe(201);
    const conn = createConn.json<ConnectorDetail>();
    await app.inject({
      method: "POST",
      url: `/api/connectors/${conn.id}/publish`,
      headers: { cookie: adminCookie },
      payload: { changelog: "v1" },
    });

    // Create a role with only connector:use permission and assign to a new user
    const createRole = await app.inject({
      method: "POST",
      url: "/api/admin/roles",
      headers: { cookie: adminCookie },
      payload: {
        code: "connector-user",
        description: "Connector User",
        permissions: ["connector:use"],
      },
    });
    expect(createRole.statusCode).toBe(201);
    const roleBody = createRole.json<{ id?: string; role?: { id: string } }>();
    const roleId = roleBody.id ?? roleBody.role?.id ?? "";

    const createUser = await app.inject({
      method: "POST",
      url: "/api/admin/users",
      headers: { cookie: adminCookie },
      payload: {
        username: "alice",
        nickName: "Alice",
        password: "AlicePassword!123",
      },
    });
    expect(createUser.statusCode).toBe(201);
    const userBody = createUser.json<{
      id?: string;
      user?: { id: string };
      temporaryPassword?: string;
    }>();
    const aliceId = userBody.id ?? userBody.user?.id ?? "";
    const aliceTempPwd = userBody.temporaryPassword ?? "AlicePassword!123";

    const addMember = await app.inject({
      method: "POST",
      url: "/api/admin/members",
      headers: { cookie: adminCookie },
      payload: { userId: aliceId, roleIds: [roleId] },
    });
    expect(addMember.statusCode).toBe(201);

    const aliceLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "alice", password: aliceTempPwd },
    });
    expect(aliceLogin.statusCode).toBe(200);
    const aliceCookie = extractSessionCookie(aliceLogin.headers["set-cookie"]);

    await app.inject({
      method: "POST",
      url: "/api/auth/change-password",
      headers: { cookie: aliceCookie },
      payload: {
        currentPassword: aliceTempPwd,
        newPassword: "AliceNewPassword!123",
      },
    });

    // Before grant: Alice cannot see connector in usableOnly list
    const beforeGrant = await app.inject({
      method: "GET",
      url: "/api/connectors?usableOnly=true",
      headers: { cookie: aliceCookie },
    });
    expect(beforeGrant.statusCode).toBe(200);
    expect(beforeGrant.json().items).toHaveLength(0);

    // Grant to Alice -> visible
    const grantRes = await app.inject({
      method: "POST",
      url: `/api/connectors/${conn.id}/grants`,
      headers: { cookie: adminCookie },
      payload: { subjectType: "user", subjectId: aliceId },
    });
    expect(grantRes.statusCode).toBe(201);

    const afterGrant = await app.inject({
      method: "GET",
      url: "/api/connectors?usableOnly=true",
      headers: { cookie: aliceCookie },
    });
    expect(afterGrant.statusCode).toBe(200);
    expect(afterGrant.json().items).toHaveLength(1);
    expect(afterGrant.json().items[0]?.id).toBe(conn.id);

    // Remove grant -> hidden again
    await app.inject({
      method: "DELETE",
      url: `/api/connectors/${conn.id}/grants/user/${aliceId}`,
      headers: { cookie: adminCookie },
    });
    const afterRevoke = await app.inject({
      method: "GET",
      url: "/api/connectors?usableOnly=true",
      headers: { cookie: aliceCookie },
    });
    expect(afterRevoke.statusCode).toBe(200);
    expect(afterRevoke.json().items).toHaveLength(0);
  });
});
