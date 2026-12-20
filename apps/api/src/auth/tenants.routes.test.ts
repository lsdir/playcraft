import { DEFAULT_TENANT_CODE, SYSTEM_ADMIN_USERNAME } from "@pc/shared";
import { describe, expect, it } from "vitest";
import { buildApp } from "../app.ts";
import { InMemoryOperationLogRepository } from "../operation-log/in-memory-repository.ts";
import {
  SYSTEM_ADMIN_DEFAULT_PASSWORD,
  bootstrapAuthData,
} from "./bootstrap.ts";
import { InMemoryAuthRepository } from "./in-memory-repository.ts";
import { AuthService } from "./service.ts";
import { SESSION_COOKIE_NAME } from "./session.ts";

function extractSessionCookie(
  setCookieHeader: string | string[] | undefined,
): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const found = list.find((item) => item.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!found) {
    throw new Error("Missing session cookie in response");
  }
  return found.split(";")[0] ?? "";
}

async function createTestApp() {
  const repo = new InMemoryAuthRepository();
  await bootstrapAuthData(repo);
  const authService = new AuthService(repo);
  const opLogRepo = new InMemoryOperationLogRepository();
  const app = buildApp({
    authService,
    operationLogRepository: opLogRepo,
    logger: false,
  });
  return { app, repo, authService, opLogRepo };
}

async function loginAsAdmin(app: ReturnType<typeof buildApp>) {
  const loginRes = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: {
      username: SYSTEM_ADMIN_USERNAME,
      password: SYSTEM_ADMIN_DEFAULT_PASSWORD,
    },
  });
  const cookie = extractSessionCookie(loginRes.headers["set-cookie"]);
  await app.inject({
    method: "POST",
    url: "/api/auth/change-password",
    headers: { cookie },
    payload: {
      currentPassword: SYSTEM_ADMIN_DEFAULT_PASSWORD,
      newPassword: "new-admin-password",
    },
  });
  return { cookie, user: loginRes.json().user };
}

describe("multi-tenant isolation (global users + tenant-scoped members/roles/logs)", () => {
  it("keeps users global while isolating members, roles, permissions, and operation logs per tenant", async () => {
    const { app } = await createTestApp();
    try {
      const { cookie: adminCookie, user: adminUser } = await loginAsAdmin(app);
      expect(adminUser.currentTenant?.code).toBe(DEFAULT_TENANT_CODE);
      const defaultTenantId = adminUser.tenantId as string;
      expect(defaultTenantId).toBeTruthy();

      // 1. Platform admin creates tenant "acme" and cannot disable default tenant.
      const createTenantRes = await app.inject({
        method: "POST",
        url: "/api/admin/tenants",
        headers: { cookie: adminCookie },
        payload: {
          code: "acme",
          name: "Acme Corp",
          description: "Second tenant",
        },
      });
      expect(createTenantRes.statusCode).toBe(201);
      const acmeTenantId = createTenantRes.json().tenant.id as string;

      const disableDefaultRes = await app.inject({
        method: "PATCH",
        url: `/api/admin/tenants/${defaultTenantId}`,
        headers: { cookie: adminCookie },
        payload: { status: "disabled" },
      });
      expect(disableDefaultRes.statusCode).toBe(400);
      expect(disableDefaultRes.json().error.code).toBe(
        "CANNOT_DISABLE_DEFAULT_TENANT",
      );

      // 2. Platform admin in default tenant CAN grant platform permissions (e.g. job:read / user:read).
      const platformPermsRes = await app.inject({
        method: "GET",
        url: "/api/admin/permissions",
        headers: { cookie: adminCookie },
      });
      expect(platformPermsRes.statusCode).toBe(200);
      expect(
        platformPermsRes
          .json()
          .permissions.map((p: { code: string }) => p.code),
      ).toContain("tenant:read");

      const opsRoleRes = await app.inject({
        method: "POST",
        url: "/api/admin/roles",
        headers: { cookie: adminCookie },
        payload: {
          code: "platform_ops",
          permissions: ["user:read", "job:read", "tenant:read"],
        },
      });
      expect(opsRoleRes.statusCode).toBe(201);

      // 3. Create global users alice and bob (visible across all tenants).
      const createAliceRes = await app.inject({
        method: "POST",
        url: "/api/admin/users",
        headers: { cookie: adminCookie },
        payload: { username: "alice", nickName: "Alice" },
      });
      expect(createAliceRes.statusCode).toBe(201);
      const aliceId = createAliceRes.json().user.id as string;
      const aliceTempPassword = createAliceRes.json()
        .temporaryPassword as string;

      const createBobRes = await app.inject({
        method: "POST",
        url: "/api/admin/users",
        headers: { cookie: adminCookie },
        payload: { username: "bob", nickName: "Bob" },
      });
      expect(createBobRes.statusCode).toBe(201);
      const bobId = createBobRes.json().user.id as string;

      // 4. In default tenant: create role "developer" (member:read) and add alice as member.
      const defaultRoleRes = await app.inject({
        method: "POST",
        url: "/api/admin/roles",
        headers: { cookie: adminCookie },
        payload: {
          code: "developer",
          description: "Default tenant developer",
          permissions: ["member:read"],
        },
      });
      expect(defaultRoleRes.statusCode).toBe(201);
      const defaultRoleId = defaultRoleRes.json().role.id as string;

      const addAliceDefault = await app.inject({
        method: "POST",
        url: "/api/admin/members",
        headers: { cookie: adminCookie },
        payload: { userId: aliceId, roleIds: [defaultRoleId] },
      });
      expect(addAliceDefault.statusCode).toBe(201);
      expect(addAliceDefault.json().member.roles).toEqual([
        { id: defaultRoleId, code: "developer" },
      ]);

      // 5. Switch admin to "acme": global /api/admin/users STILL lists both alice & bob,
      //    while /api/admin/members is empty until members are added to acme.
      const switchAdminRes = await app.inject({
        method: "POST",
        url: "/api/auth/switch-tenant",
        headers: { cookie: adminCookie },
        payload: { tenantId: acmeTenantId },
      });
      expect(switchAdminRes.statusCode).toBe(200);
      expect(switchAdminRes.json().user.tenantId).toBe(acmeTenantId);

      const globalUsersInAcme = await app.inject({
        method: "GET",
        url: "/api/admin/users",
        headers: { cookie: adminCookie },
      });
      expect(globalUsersInAcme.statusCode).toBe(200);
      expect(globalUsersInAcme.json().total).toBe(2);

      const acmeMembersBefore = await app.inject({
        method: "GET",
        url: "/api/admin/members",
        headers: { cookie: adminCookie },
      });
      expect(acmeMembersBefore.json().total).toBe(0);

      // Non-default tenant roles cannot be granted platform-level permissions.
      for (const perm of ["user:write", "tenant:write", "job:write"]) {
        const illegalRoleRes = await app.inject({
          method: "POST",
          url: "/api/admin/roles",
          headers: { cookie: adminCookie },
          payload: {
            code: `escalator_${perm.replace(":", "_")}`,
            permissions: [perm],
          },
        });
        expect(illegalRoleRes.statusCode).toBe(400);
        expect(illegalRoleRes.json().error.code).toBe("INVALID_PERMISSION");
      }

      // Create same-code role "developer" (role:read) in acme, add bob and alice.
      const acmeRoleRes = await app.inject({
        method: "POST",
        url: "/api/admin/roles",
        headers: { cookie: adminCookie },
        payload: {
          code: "developer",
          description: "Acme developer",
          permissions: ["role:read"],
        },
      });
      expect(acmeRoleRes.statusCode).toBe(201);
      const acmeRoleId = acmeRoleRes.json().role.id as string;
      expect(acmeRoleId).not.toBe(defaultRoleId);

      // Cannot assign acme role to alice before she is a member of acme.
      const assignBeforeJoin = await app.inject({
        method: "PUT",
        url: `/api/admin/members/${aliceId}/roles`,
        headers: { cookie: adminCookie },
        payload: { roleIds: [acmeRoleId] },
      });
      expect(assignBeforeJoin.statusCode).toBe(404);

      await app.inject({
        method: "POST",
        url: "/api/admin/members",
        headers: { cookie: adminCookie },
        payload: { userId: bobId, roleIds: [acmeRoleId] },
      });

      const addAliceAcme = await app.inject({
        method: "POST",
        url: "/api/admin/members",
        headers: { cookie: adminCookie },
        payload: { userId: aliceId, roleIds: [acmeRoleId] },
      });
      expect(addAliceAcme.statusCode).toBe(201);

      // Global user options endpoint works for dropdown pickers.
      const optionsRes = await app.inject({
        method: "GET",
        url: "/api/admin/users/options?q=ali",
        headers: { cookie: adminCookie },
      });
      expect(optionsRes.statusCode).toBe(200);
      expect(
        optionsRes.json().items.map((u: { username: string }) => u.username),
      ).toEqual(["alice"]);

      // 6. Alice logs in -> starts in default tenant with member:read only.
      const aliceLoginRes = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "alice", password: aliceTempPassword },
      });
      const aliceCookie = extractSessionCookie(
        aliceLoginRes.headers["set-cookie"],
      );
      await app.inject({
        method: "POST",
        url: "/api/auth/change-password",
        headers: { cookie: aliceCookie },
        payload: {
          currentPassword: aliceTempPassword,
          newPassword: "alice-password-123",
        },
      });

      const aliceMeDefault = await app.inject({
        method: "GET",
        url: "/api/auth/me",
        headers: { cookie: aliceCookie },
      });
      expect(aliceMeDefault.json().user.tenantId).toBe(defaultTenantId);
      expect(aliceMeDefault.json().user.permissions).toEqual(["member:read"]);
      expect(aliceMeDefault.json().user.tenants).toHaveLength(2);

      // In default tenant: sees only alice in /api/admin/members (not bob), cannot read roles or global users.
      const aliceMembersDefault = await app.inject({
        method: "GET",
        url: "/api/admin/members",
        headers: { cookie: aliceCookie },
      });
      expect(aliceMembersDefault.statusCode).toBe(200);
      expect(
        aliceMembersDefault
          .json()
          .items.map((m: { username: string }) => m.username),
      ).toEqual(["alice"]);

      const aliceGlobalUsersDenied = await app.inject({
        method: "GET",
        url: "/api/admin/users",
        headers: { cookie: aliceCookie },
      });
      expect(aliceGlobalUsersDenied.statusCode).toBe(403);

      // 7. Alice switches to acme -> now has role:read, loses member:read!
      const aliceSwitchRes = await app.inject({
        method: "POST",
        url: "/api/auth/switch-tenant",
        headers: { cookie: aliceCookie },
        payload: { tenantId: acmeTenantId },
      });
      expect(aliceSwitchRes.statusCode).toBe(200);
      expect(aliceSwitchRes.json().user.tenantId).toBe(acmeTenantId);
      expect(aliceSwitchRes.json().user.permissions).toEqual(["role:read"]);

      const aliceRolesAcme = await app.inject({
        method: "GET",
        url: "/api/admin/roles",
        headers: { cookie: aliceCookie },
      });
      expect(aliceRolesAcme.statusCode).toBe(200);
      expect(aliceRolesAcme.json().items).toHaveLength(1);
      expect(aliceRolesAcme.json().items[0].id).toBe(acmeRoleId);

      const aliceMembersAcmeDenied = await app.inject({
        method: "GET",
        url: "/api/admin/members",
        headers: { cookie: aliceCookie },
      });
      expect(aliceMembersAcmeDenied.statusCode).toBe(403);

      // 8. Operation logs are strictly scoped to the active tenant.
      const acmeLogsRes = await app.inject({
        method: "GET",
        url: "/api/admin/operation-logs",
        headers: { cookie: adminCookie },
      });
      expect(acmeLogsRes.statusCode).toBe(200);
      const acmeLogs = acmeLogsRes.json().items as Array<{
        tenantId: string | null;
      }>;
      expect(acmeLogs.length).toBeGreaterThan(0);
      expect(acmeLogs.every((log) => log.tenantId === acmeTenantId)).toBe(true);

      // 9. Disabling acme automatically falls back alice's session to default tenant.
      const disableAcmeRes = await app.inject({
        method: "PATCH",
        url: `/api/admin/tenants/${acmeTenantId}`,
        headers: { cookie: adminCookie },
        payload: { status: "disabled" },
      });
      expect(disableAcmeRes.statusCode).toBe(200);

      const aliceMeAfterDisable = await app.inject({
        method: "GET",
        url: "/api/auth/me",
        headers: { cookie: aliceCookie },
      });
      expect(aliceMeAfterDisable.statusCode).toBe(200);
      expect(aliceMeAfterDisable.json().user.tenantId).toBe(defaultTenantId);
      expect(aliceMeAfterDisable.json().user.permissions).toEqual([
        "member:read",
      ]);

      const switchDisabledRes = await app.inject({
        method: "POST",
        url: "/api/auth/switch-tenant",
        headers: { cookie: aliceCookie },
        payload: { tenantId: acmeTenantId },
      });
      expect(switchDisabledRes.statusCode).toBe(403);
      expect(switchDisabledRes.json().error.code).toBe("TENANT_ACCESS_DENIED");
    } finally {
      await app.close();
    }
  });
});
