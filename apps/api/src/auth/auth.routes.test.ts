import type { LightMyRequestResponse } from "fastify";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { buildApp } from "../app.ts";
import { InMemoryObjectStorage } from "../storage/object-storage.ts";
import {
  SYSTEM_ADMIN_DEFAULT_PASSWORD,
  bootstrapAuthData,
} from "./bootstrap.ts";
import { InMemoryAuthRepository } from "./in-memory-repository.ts";
import {
  InMemoryLoginRateLimiter,
  type LoginRateLimiter,
} from "./rate-limit.ts";
import { AuthService } from "./service.ts";
import { SESSION_COOKIE_NAME, hashSessionToken } from "./session.ts";

async function createSamplePng(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 22, g: 119, b: 255 },
    },
  })
    .png()
    .toBuffer();
}

function buildMultipartPayload(
  filename: string,
  contentType: string,
  content: Buffer,
) {
  const boundary = "----afTestBoundary";
  const header = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    payload: Buffer.concat([header, content, footer]),
  };
}

function extractSessionCookie(response: LightMyRequestResponse): string {
  const match = response.cookies.find((c) => c.name === SESSION_COOKIE_NAME);
  if (!match) {
    throw new Error(`Expected ${SESSION_COOKIE_NAME} cookie in response`);
  }
  return `${match.name}=${match.value}`;
}

async function createTestServer(loginRateLimiter?: LoginRateLimiter) {
  const repo = new InMemoryAuthRepository();
  const storage = new InMemoryObjectStorage();
  await bootstrapAuthData(repo);
  const authService = new AuthService(repo, 7, storage);
  const app = buildApp({ authService, loginRateLimiter, logger: false });
  return { app, repo, authService, storage };
}

describe("auth and RBAC routes", () => {
  it("bootstraps admin, disables public registration, enforces password reset, and bypasses RBAC", async () => {
    const { app } = await createTestServer();

    try {
      const registerRes = await app.inject({
        method: "POST",
        url: "/api/auth/register",
        payload: { username: "outsider", password: "password123" },
      });
      expect(registerRes.statusCode).toBe(404);

      const loginRes = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: {
          username: "admin",
          password: SYSTEM_ADMIN_DEFAULT_PASSWORD,
        },
      });
      expect(loginRes.statusCode).toBe(200);
      expect(loginRes.json().user.resetPassword).toBe(true);
      const adminCookie = extractSessionCookie(loginRes);

      const blockedRes = await app.inject({
        method: "GET",
        url: "/api/admin/users",
        headers: { cookie: adminCookie },
      });
      expect(blockedRes.statusCode).toBe(403);
      expect(blockedRes.json().error.code).toBe("PASSWORD_CHANGE_REQUIRED");

      const changeRes = await app.inject({
        method: "POST",
        url: "/api/auth/change-password",
        headers: { cookie: adminCookie },
        payload: {
          currentPassword: SYSTEM_ADMIN_DEFAULT_PASSWORD,
          newPassword: "new-admin-password",
        },
      });
      expect(changeRes.statusCode).toBe(200);
      expect(changeRes.json().user.resetPassword).toBe(false);

      const usersRes = await app.inject({
        method: "GET",
        url: "/api/admin/users",
        headers: { cookie: adminCookie },
      });
      expect(usersRes.statusCode).toBe(200);
      expect(usersRes.json()).toEqual({
        items: [],
        total: 0,
        page: 1,
        pageSize: 20,
      });
    } finally {
      await app.close();
    }
  });

  it("creates users with random temporary password, enforces RBAC live updates, and kicks sessions on reset/disable", async () => {
    const { app } = await createTestServer();

    try {
      const adminLogin = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: {
          username: "admin",
          password: SYSTEM_ADMIN_DEFAULT_PASSWORD,
        },
      });
      const adminCookie = extractSessionCookie(adminLogin);
      await app.inject({
        method: "POST",
        url: "/api/auth/change-password",
        headers: { cookie: adminCookie },
        payload: {
          currentPassword: SYSTEM_ADMIN_DEFAULT_PASSWORD,
          newPassword: "new-admin-password",
        },
      });

      const createAliceRes = await app.inject({
        method: "POST",
        url: "/api/admin/users",
        headers: { cookie: adminCookie },
        payload: {
          username: "alice",
          nickName: "Alice",
        },
      });
      expect(createAliceRes.statusCode).toBe(201);
      const aliceId = createAliceRes.json().user.id as string;
      const initialPassword = createAliceRes.json().temporaryPassword as string;
      expect(initialPassword).toHaveLength(12);
      expect(createAliceRes.json().user.resetPassword).toBe(true);

      const aliceLoginRes = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "alice", password: initialPassword },
      });
      expect(aliceLoginRes.statusCode).toBe(200);
      const aliceCookie = extractSessionCookie(aliceLoginRes);

      await app.inject({
        method: "POST",
        url: "/api/auth/change-password",
        headers: { cookie: aliceCookie },
        payload: {
          currentPassword: initialPassword,
          newPassword: "alice-new-password",
        },
      });

      const forbiddenRes = await app.inject({
        method: "GET",
        url: "/api/admin/members",
        headers: { cookie: aliceCookie },
      });
      expect(forbiddenRes.statusCode).toBe(403);
      expect(forbiddenRes.json().error.code).toBe("FORBIDDEN");

      const roleRes = await app.inject({
        method: "POST",
        url: "/api/admin/roles",
        headers: { cookie: adminCookie },
        payload: {
          code: "member_viewer",
          description: "Can inspect tenant members",
          permissions: ["member:read"],
        },
      });
      expect(roleRes.statusCode).toBe(201);
      const roleId = roleRes.json().role.id as string;

      await app.inject({
        method: "POST",
        url: "/api/admin/members",
        headers: { cookie: adminCookie },
        payload: { userId: aliceId, roleIds: [roleId] },
      });

      const allowedRead = await app.inject({
        method: "GET",
        url: "/api/admin/members",
        headers: { cookie: aliceCookie },
      });
      expect(allowedRead.statusCode).toBe(200);
      expect(allowedRead.json().total).toBe(1);
      expect(
        allowedRead.json().items.map((u: { username: string }) => u.username),
      ).toEqual(["alice"]);

      const resetRes = await app.inject({
        method: "POST",
        url: `/api/admin/users/${aliceId}/reset-password`,
        headers: { cookie: adminCookie },
      });
      expect(resetRes.statusCode).toBe(200);
      const resetPassword = resetRes.json().temporaryPassword as string;
      expect(resetPassword).toHaveLength(12);

      const kickedAfterReset = await app.inject({
        method: "GET",
        url: "/api/auth/me",
        headers: { cookie: aliceCookie },
      });
      expect(kickedAfterReset.statusCode).toBe(401);

      const reloginRes = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "alice", password: resetPassword },
      });
      expect(reloginRes.statusCode).toBe(200);
      expect(reloginRes.json().user.resetPassword).toBe(true);
      const aliceCookie2 = extractSessionCookie(reloginRes);

      const disableRes = await app.inject({
        method: "PATCH",
        url: `/api/admin/users/${aliceId}`,
        headers: { cookie: adminCookie },
        payload: { status: "disabled" },
      });
      expect(disableRes.statusCode).toBe(200);

      const kickedAfterDisable = await app.inject({
        method: "GET",
        url: "/api/auth/me",
        headers: { cookie: aliceCookie2 },
      });
      expect(kickedAfterDisable.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it("protects admin from being disabled or password-reset via admin endpoints", async () => {
    const { app } = await createTestServer();

    try {
      const loginRes = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: {
          username: "admin",
          password: SYSTEM_ADMIN_DEFAULT_PASSWORD,
        },
      });
      const adminId = loginRes.json().user.id as string;
      const adminCookie = extractSessionCookie(loginRes);

      await app.inject({
        method: "POST",
        url: "/api/auth/change-password",
        headers: { cookie: adminCookie },
        payload: {
          currentPassword: SYSTEM_ADMIN_DEFAULT_PASSWORD,
          newPassword: "new-admin-password",
        },
      });

      const disableAdmin = await app.inject({
        method: "PATCH",
        url: `/api/admin/users/${adminId}`,
        headers: { cookie: adminCookie },
        payload: { status: "disabled" },
      });
      expect(disableAdmin.statusCode).toBe(400);
      expect(disableAdmin.json().error.code).toBe(
        "CANNOT_DISABLE_SYSTEM_ADMIN",
      );

      const resetAdmin = await app.inject({
        method: "POST",
        url: `/api/admin/users/${adminId}/reset-password`,
        headers: { cookie: adminCookie },
      });
      expect(resetAdmin.statusCode).toBe(400);
      expect(resetAdmin.json().error.code).toBe("CANNOT_RESET_SYSTEM_ADMIN");
    } finally {
      await app.close();
    }
  });

  it("updates profile nickName/email and uploads/serves validated avatars via ObjectStorage", async () => {
    const { app } = await createTestServer();

    try {
      const loginRes = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: {
          username: "admin",
          password: SYSTEM_ADMIN_DEFAULT_PASSWORD,
        },
      });
      const adminCookie = extractSessionCookie(loginRes);

      await app.inject({
        method: "POST",
        url: "/api/auth/change-password",
        headers: { cookie: adminCookie },
        payload: {
          currentPassword: SYSTEM_ADMIN_DEFAULT_PASSWORD,
          newPassword: "new-admin-password",
        },
      });

      const badEmail = await app.inject({
        method: "PATCH",
        url: "/api/auth/me",
        headers: { cookie: adminCookie },
        payload: { email: "not-an-email" },
      });
      expect(badEmail.statusCode).toBe(400);
      expect(badEmail.json().error.code).toBe("INVALID_EMAIL");

      const updateRes = await app.inject({
        method: "PATCH",
        url: "/api/auth/me",
        headers: { cookie: adminCookie },
        payload: { nickName: "Root Admin", email: "admin@example.com" },
      });
      expect(updateRes.statusCode).toBe(200);
      expect(updateRes.json().user.nickName).toBe("Root Admin");
      expect(updateRes.json().user.email).toBe("admin@example.com");

      const invalidUpload = buildMultipartPayload(
        "evil.html",
        "image/png",
        Buffer.from("<script>alert(1)</script>"),
      );
      const rejectRes = await app.inject({
        method: "POST",
        url: "/api/auth/me/avatar",
        headers: {
          cookie: adminCookie,
          "content-type": invalidUpload.contentType,
        },
        payload: invalidUpload.payload,
      });
      expect(rejectRes.statusCode).toBe(400);
      expect(rejectRes.json().error.code).toBe("INVALID_AVATAR_TYPE");

      const largePng = await createSamplePng(1000, 800);
      const validUpload = buildMultipartPayload(
        "avatar.png",
        "image/png",
        largePng,
      );
      const uploadRes = await app.inject({
        method: "POST",
        url: "/api/auth/me/avatar",
        headers: {
          cookie: adminCookie,
          "content-type": validUpload.contentType,
        },
        payload: validUpload.payload,
      });
      expect(uploadRes.statusCode).toBe(200);
      const avatarUrl = uploadRes.json().user.avatar as string;
      expect(avatarUrl).toMatch(/^\/api\/files\/avatars\/.+\.webp$/);

      const fileRes = await app.inject({
        method: "GET",
        url: avatarUrl,
        headers: { cookie: adminCookie },
      });
      expect(fileRes.statusCode).toBe(200);
      expect(fileRes.headers["content-type"]).toBe("image/webp");
      expect(fileRes.headers["x-content-type-options"]).toBe("nosniff");
      const meta = await sharp(fileRes.rawPayload).metadata();
      expect(meta.format).toBe("webp");
      expect(meta.width).toBe(512);
      expect(meta.height).toBe(512);
    } finally {
      await app.close();
    }
  });

  it("supports server-side pagination/filtering for users and roles, login rate limiting, and expired session cleanup", async () => {
    const limiter = new InMemoryLoginRateLimiter({
      windowMs: 60_000,
      maxAttemptsPerIp: 20,
      maxAttemptsPerAccount: 2,
    });
    const { app, repo, authService } = await createTestServer(limiter);

    try {
      // Trigger login rate limit after 2 failed attempts for admin.
      for (let i = 0; i < 2; i += 1) {
        const failRes = await app.inject({
          method: "POST",
          url: "/api/auth/login",
          payload: { username: "admin", password: "wrong-password" },
        });
        expect(failRes.statusCode).toBe(401);
      }

      const throttledRes = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: {
          username: "admin",
          password: SYSTEM_ADMIN_DEFAULT_PASSWORD,
        },
      });
      expect(throttledRes.statusCode).toBe(429);
      expect(throttledRes.json().error.code).toBe("RATE_LIMITED");
      expect(Number(throttledRes.headers["retry-after"])).toBeGreaterThan(0);

      // Login from another IP succeeds and sets up data for pagination tests.
      const loginRes = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        remoteAddress: "10.0.0.9",
        payload: {
          username: "admin",
          password: SYSTEM_ADMIN_DEFAULT_PASSWORD,
        },
      });
      expect(loginRes.statusCode).toBe(200);
      const adminId = loginRes.json().user.id as string;
      const adminCookie = extractSessionCookie(loginRes);

      await app.inject({
        method: "POST",
        url: "/api/auth/change-password",
        headers: { cookie: adminCookie },
        payload: {
          currentPassword: SYSTEM_ADMIN_DEFAULT_PASSWORD,
          newPassword: "new-admin-password",
        },
      });

      // Expired session cleanup removes expired rows while keeping active ones.
      const expiredToken = "expired-session-token";
      await repo.createSession(
        adminId,
        hashSessionToken(expiredToken),
        new Date(Date.now() - 10_000),
        null,
      );
      const purgedCount = await authService.cleanupExpiredSessions();
      expect(purgedCount).toBe(1);
      const stillValid = await app.inject({
        method: "GET",
        url: "/api/auth/me",
        headers: { cookie: adminCookie },
      });
      expect(stillValid.statusCode).toBe(200);

      // Create 3 users + disable one to test server-side pagination & filtering.
      const createdIds: string[] = [];
      for (const spec of [
        { username: "dev_alpha", nickName: "Alpha Dev" },
        { username: "dev_beta", nickName: "Beta Dev" },
        { username: "ops_gamma", nickName: "Gamma Ops" },
      ]) {
        const res = await app.inject({
          method: "POST",
          url: "/api/admin/users",
          headers: { cookie: adminCookie },
          payload: spec,
        });
        expect(res.statusCode).toBe(201);
        createdIds.push(res.json().user.id as string);
      }

      await app.inject({
        method: "PATCH",
        url: `/api/admin/users/${createdIds[1]}`,
        headers: { cookie: adminCookie },
        payload: { status: "disabled" },
      });

      const page2 = await app.inject({
        method: "GET",
        url: "/api/admin/users?page=2&pageSize=2",
        headers: { cookie: adminCookie },
      });
      expect(page2.statusCode).toBe(200);
      expect(page2.json().total).toBe(3);
      expect(page2.json().page).toBe(2);
      expect(page2.json().pageSize).toBe(2);
      expect(page2.json().items).toHaveLength(1);

      const filteredUsers = await app.inject({
        method: "GET",
        url: "/api/admin/users?username=dev_&status=disabled",
        headers: { cookie: adminCookie },
      });
      expect(filteredUsers.statusCode).toBe(200);
      expect(filteredUsers.json().total).toBe(1);
      expect(
        filteredUsers.json().items.map((u: { username: string }) => u.username),
      ).toEqual(["dev_beta"]);

      // Create 3 roles to test server-side role pagination & filtering.
      for (const code of ["auditor", "editor", "viewer"]) {
        const res = await app.inject({
          method: "POST",
          url: "/api/admin/roles",
          headers: { cookie: adminCookie },
          payload: { code, description: code, permissions: ["member:read"] },
        });
        expect(res.statusCode).toBe(201);
      }

      const rolesPage = await app.inject({
        method: "GET",
        url: "/api/admin/roles?page=1&pageSize=2",
        headers: { cookie: adminCookie },
      });
      expect(rolesPage.statusCode).toBe(200);
      expect(rolesPage.json().total).toBe(3);
      expect(rolesPage.json().items).toHaveLength(2);

      const rolesFiltered = await app.inject({
        method: "GET",
        url: "/api/admin/roles?code=edit",
        headers: { cookie: adminCookie },
      });
      expect(rolesFiltered.statusCode).toBe(200);
      expect(rolesFiltered.json().total).toBe(1);
      expect(
        rolesFiltered.json().items.map((r: { code: string }) => r.code),
      ).toEqual(["editor"]);
    } finally {
      await app.close();
    }
  });
});
