import { randomUUID } from "node:crypto";
import {
  type AdminUserItem,
  type AssignUserRolesRequest,
  type AuthUser,
  type ChangePasswordRequest,
  type CreateRoleRequest,
  type CreateUserRequest,
  type CreateUserResponse,
  type ListRolesQuery,
  type ListUsersQuery,
  type LoginRequest,
  PERMISSION_CATALOG,
  PERMISSION_CODE_SET,
  type PaginatedResult,
  type PermissionCode,
  type PermissionDefinition,
  type ResetPasswordResponse,
  type RoleItem,
  SYSTEM_ADMIN_USERNAME,
  USER_STATUSES,
  type UpdateProfileRequest,
  type UpdateRoleRequest,
  type UpdateUserRequest,
  type UserStatus,
  isSystemAdmin,
} from "@af/shared";
import {
  normalizePage,
  normalizePageSize,
  normalizeSearchTerm,
} from "../db/query.ts";
import { AppError } from "../errors.ts";
import type { ObjectStorage, StoredObject } from "../storage/object-storage.ts";
import { normalizeAvatarImage } from "./avatar.ts";
import {
  generateRandomPassword,
  hashPassword,
  verifyPassword,
} from "./password.ts";
import type { AuthRepository, UserRecord } from "./repository.ts";
import { generateSessionToken, hashSessionToken } from "./session.ts";

const USERNAME_RE = /^[a-zA-Z0-9._-]{3,64}$/;
const ROLE_CODE_RE = /^[a-zA-Z0-9._:-]{1,64}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface AuthenticatedSession {
  user: AuthUser;
  sessionId: string;
}

export interface LoginResult {
  user: AuthUser;
  sessionToken: string;
  expiresAt: Date;
}

export class AuthService {
  readonly #repo: AuthRepository;
  readonly #sessionTtlDays: number;
  readonly #storage?: ObjectStorage;

  constructor(
    repo: AuthRepository,
    sessionTtlDays = 7,
    storage?: ObjectStorage,
  ) {
    this.#repo = repo;
    this.#sessionTtlDays = sessionTtlDays;
    this.#storage = storage;
  }

  async login(input: LoginRequest): Promise<LoginResult> {
    const username = (input.username ?? "").trim();
    const password = input.password ?? "";
    if (!username || !password) {
      throw new AppError(400, "INVALID_INPUT", "请输入用户名和密码");
    }

    const user = await this.#repo.findUserByUsername(username);
    if (!user) {
      throw new AppError(401, "INVALID_CREDENTIALS", "用户名或密码错误");
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      throw new AppError(401, "INVALID_CREDENTIALS", "用户名或密码错误");
    }

    if (user.status !== "active") {
      throw new AppError(403, "ACCOUNT_DISABLED", "该账号已被禁用");
    }

    return this.#createLoginResult(user);
  }

  async logout(sessionId: string): Promise<void> {
    await this.#repo.deleteSessionById(sessionId);
  }

  async cleanupExpiredSessions(now = new Date()): Promise<number> {
    return this.#repo.deleteExpiredSessions(now);
  }

  async resolveSession(
    rawToken: string | undefined,
  ): Promise<AuthenticatedSession | null> {
    if (!rawToken) return null;

    const tokenHash = hashSessionToken(rawToken);
    const session = await this.#repo.findSessionByTokenHash(tokenHash);
    if (!session) return null;

    if (session.expiresAt.getTime() <= Date.now()) {
      await this.#repo.deleteSessionById(session.id);
      return null;
    }

    const user = await this.#repo.findUserById(session.userId);
    if (!user || user.status !== "active") {
      await this.#repo.deleteSessionById(session.id);
      return null;
    }

    return {
      user: await this.#toAuthUser(user),
      sessionId: session.id,
    };
  }

  async updateProfile(
    userId: string,
    input: UpdateProfileRequest,
  ): Promise<AuthUser> {
    const user = await this.#repo.findUserById(userId);
    if (!user) {
      throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
    }

    const patch: { nickName?: string; email?: string } = {};

    if (input.nickName !== undefined) {
      const trimmed = input.nickName.trim();
      if (trimmed.length > 128) {
        throw new AppError(400, "INVALID_NICK_NAME", "昵称不能超过 128 个字符");
      }
      patch.nickName = trimmed || user.username;
    }

    if (input.email !== undefined) {
      patch.email = normalizeOptionalEmail(input.email);
    }

    const updated = await this.#repo.updateUser(userId, patch);
    if (!updated) {
      throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
    }
    return this.#toAuthUser(updated);
  }

  async uploadAvatar(userId: string, buffer: Buffer): Promise<AuthUser> {
    if (!this.#storage) {
      throw new AppError(503, "STORAGE_UNAVAILABLE", "对象存储未配置");
    }

    const user = await this.#repo.findUserById(userId);
    if (!user) {
      throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
    }

    const normalized = await normalizeAvatarImage(buffer);
    const key = `avatars/${userId}/${randomUUID()}.${normalized.ext}`;
    await this.#storage.putObject({
      key,
      body: normalized.body,
      contentType: normalized.contentType,
    });

    const previousKey = user.avatar;
    const updated = await this.#repo.updateUser(userId, { avatar: key });
    if (!updated) {
      throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
    }

    if (previousKey && previousKey !== key) {
      try {
        await this.#storage.deleteObject(previousKey);
      } catch {
        // Best-effort cleanup of superseded avatar object.
      }
    }

    return this.#toAuthUser(updated);
  }

  async getAvatarObject(
    userId: string,
    filename: string,
  ): Promise<StoredObject> {
    if (!this.#storage) {
      throw new AppError(503, "STORAGE_UNAVAILABLE", "对象存储未配置");
    }

    if (
      !SAFE_SEGMENT_RE.test(userId) ||
      !SAFE_SEGMENT_RE.test(filename) ||
      userId.includes("..") ||
      filename.includes("..")
    ) {
      throw new AppError(400, "INVALID_FILE_PATH", "非法的文件路径");
    }

    const object = await this.#storage.getObject(
      `avatars/${userId}/${filename}`,
    );
    if (!object) {
      throw new AppError(404, "FILE_NOT_FOUND", "文件不存在");
    }
    return object;
  }

  async changePassword(
    userId: string,
    currentSessionId: string,
    input: ChangePasswordRequest,
  ): Promise<AuthUser> {
    validatePassword(input.newPassword);

    if (input.currentPassword === input.newPassword) {
      throw new AppError(400, "SAME_PASSWORD", "新密码不能与当前密码相同");
    }

    const user = await this.#repo.findUserById(userId);
    if (!user) {
      throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
    }

    const valid = await verifyPassword(
      input.currentPassword,
      user.passwordHash,
    );
    if (!valid) {
      throw new AppError(400, "INVALID_CURRENT_PASSWORD", "当前密码不正确");
    }

    const nextHash = await hashPassword(input.newPassword);
    await this.#repo.updateUserPassword(userId, nextHash, false);
    await this.#repo.deleteUserSessionsExcept(userId, currentSessionId);

    const updated = await this.#repo.findUserById(userId);
    if (!updated) {
      throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
    }
    return this.#toAuthUser(updated);
  }

  async listUsers(
    query: ListUsersQuery = {},
  ): Promise<PaginatedResult<AdminUserItem>> {
    const status = parseOptionalStatus(query.status);
    return this.#repo.listUsers({
      page: normalizePage(query.page),
      pageSize: normalizePageSize(query.pageSize),
      username: normalizeSearchTerm(query.username),
      nickName: normalizeSearchTerm(query.nickName),
      status,
      excludeUsername: SYSTEM_ADMIN_USERNAME,
    });
  }

  async createUser(input: CreateUserRequest): Promise<CreateUserResponse> {
    const username = normalizeUsername(input.username);
    const nickName = normalizeNickName(input.nickName, username);
    const email = normalizeOptionalEmail(input.email);
    const roleIds = deduplicateStrings(input.roleIds ?? []);

    const existing = await this.#repo.findUserByUsername(username);
    if (existing) {
      throw new AppError(409, "USERNAME_EXISTS", "用户名已存在");
    }

    await this.#assertRoleIdsExist(roleIds);

    const temporaryPassword = generateRandomPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    const created = await this.#repo.createUser({
      username,
      nickName,
      email,
      avatar: "",
      passwordHash,
      status: "active",
      resetPassword: true,
      roleIds,
    });

    const user = await this.#repo.findAdminUserById(created.id);
    if (!user) {
      throw new Error("Created user not found");
    }
    return { user, temporaryPassword };
  }

  async updateUser(
    actorUserId: string,
    targetUserId: string,
    input: UpdateUserRequest,
  ): Promise<AdminUserItem> {
    const target = await this.#repo.findUserById(targetUserId);
    if (!target) {
      throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
    }

    const patch: { nickName?: string; email?: string; status?: UserStatus } =
      {};

    if (input.nickName !== undefined) {
      const trimmed = input.nickName.trim();
      if (trimmed.length > 128) {
        throw new AppError(400, "INVALID_NICK_NAME", "昵称过长");
      }
      patch.nickName = trimmed;
    }

    if (input.email !== undefined) {
      patch.email = normalizeOptionalEmail(input.email);
    }

    if (input.status !== undefined) {
      if (!USER_STATUSES.includes(input.status)) {
        throw new AppError(400, "INVALID_STATUS", "非法的用户状态");
      }
      if (input.status === "disabled") {
        if (isSystemAdmin(target.username)) {
          throw new AppError(
            400,
            "CANNOT_DISABLE_SYSTEM_ADMIN",
            "内置超级管理员不允许禁用",
          );
        }
        if (target.id === actorUserId) {
          throw new AppError(
            400,
            "CANNOT_DISABLE_SELF",
            "不能禁用当前登录账号",
          );
        }
      }
      patch.status = input.status;
    }

    await this.#repo.updateUser(targetUserId, patch);

    if (patch.status === "disabled") {
      await this.#repo.deleteUserSessions(targetUserId);
    }

    const updated = await this.#repo.findAdminUserById(targetUserId);
    if (!updated) {
      throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
    }
    return updated;
  }

  async resetUserPassword(
    targetUserId: string,
  ): Promise<ResetPasswordResponse> {
    const target = await this.#repo.findUserById(targetUserId);
    if (!target) {
      throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
    }
    if (isSystemAdmin(target.username)) {
      throw new AppError(
        400,
        "CANNOT_RESET_SYSTEM_ADMIN",
        "内置超级管理员密码需由本人登录后修改",
      );
    }

    const temporaryPassword = generateRandomPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    await this.#repo.updateUserPassword(targetUserId, passwordHash, true);
    await this.#repo.deleteUserSessions(targetUserId);
    return { temporaryPassword };
  }

  async assignUserRoles(
    targetUserId: string,
    input: AssignUserRolesRequest,
  ): Promise<AdminUserItem> {
    const target = await this.#repo.findUserById(targetUserId);
    if (!target) {
      throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
    }

    const roleIds = deduplicateStrings(input.roleIds ?? []);
    await this.#assertRoleIdsExist(roleIds);
    await this.#repo.setUserRoles(targetUserId, roleIds);

    const updated = await this.#repo.findAdminUserById(targetUserId);
    if (!updated) {
      throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
    }
    return updated;
  }

  async listPermissions(): Promise<PermissionDefinition[]> {
    const stored = await this.#repo.listPermissions();
    const storedDesc = new Map(
      stored.map((item) => [item.code, item.description]),
    );
    return PERMISSION_CATALOG.map((item) => ({
      ...item,
      description: storedDesc.get(item.code) ?? item.description,
    }));
  }

  async listRoles(
    query: ListRolesQuery = {},
  ): Promise<PaginatedResult<RoleItem>> {
    return this.#repo.listRoles({
      page: normalizePage(query.page),
      pageSize: normalizePageSize(query.pageSize),
      code: normalizeSearchTerm(query.code),
    });
  }

  async createRole(input: CreateRoleRequest): Promise<RoleItem> {
    const code = normalizeRoleCode(input.code);
    const description = (input.description ?? "").trim();
    const permissions = validatePermissionCodes(input.permissions ?? []);

    const existing = await this.#repo.findRoleByCode(code);
    if (existing) {
      throw new AppError(409, "ROLE_CODE_EXISTS", "角色编码已存在");
    }

    return this.#repo.createRole({ code, description, permissions });
  }

  async updateRole(
    roleId: string,
    input: UpdateRoleRequest,
  ): Promise<RoleItem> {
    const existing = await this.#repo.findRoleById(roleId);
    if (!existing) {
      throw new AppError(404, "ROLE_NOT_FOUND", "角色不存在");
    }

    const patch: {
      code?: string;
      description?: string;
      permissions?: PermissionCode[];
    } = {};

    if (input.code !== undefined) {
      const code = normalizeRoleCode(input.code);
      const conflict = await this.#repo.findRoleByCode(code);
      if (conflict && conflict.id !== roleId) {
        throw new AppError(409, "ROLE_CODE_EXISTS", "角色编码已存在");
      }
      patch.code = code;
    }

    if (input.description !== undefined) {
      patch.description = input.description.trim();
    }

    if (input.permissions !== undefined) {
      patch.permissions = validatePermissionCodes(input.permissions);
    }

    const updated = await this.#repo.updateRole(roleId, patch);
    if (!updated) {
      throw new AppError(404, "ROLE_NOT_FOUND", "角色不存在");
    }
    return updated;
  }

  async deleteRole(roleId: string): Promise<void> {
    const deleted = await this.#repo.deleteRole(roleId);
    if (!deleted) {
      throw new AppError(404, "ROLE_NOT_FOUND", "角色不存在");
    }
  }

  async #createLoginResult(user: UserRecord): Promise<LoginResult> {
    const sessionToken = generateSessionToken();
    const tokenHash = hashSessionToken(sessionToken);
    const expiresAt = new Date(Date.now() + this.#sessionTtlDays * DAY_MS);

    await this.#repo.createSession(user.id, tokenHash, expiresAt);

    return {
      user: await this.#toAuthUser(user),
      sessionToken,
      expiresAt,
    };
  }

  async #toAuthUser(user: UserRecord): Promise<AuthUser> {
    const { roles, permissions } = await this.#repo.getUserRolesAndPermissions(
      user.id,
    );
    return {
      id: user.id,
      username: user.username,
      nickName: user.nickName,
      email: user.email,
      avatar: user.avatar ? `/api/files/${user.avatar}` : "",
      status: user.status,
      resetPassword: user.resetPassword,
      roles,
      permissions: isSystemAdmin(user.username)
        ? PERMISSION_CATALOG.map((p) => p.code)
        : permissions,
    };
  }

  async #assertRoleIdsExist(roleIds: string[]): Promise<void> {
    if (roleIds.length === 0) return;
    const found = await this.#repo.findRolesByIds(roleIds);
    if (found.length !== roleIds.length) {
      throw new AppError(400, "INVALID_ROLE_IDS", "包含不存在的角色");
    }
  }
}

function normalizeUsername(raw: string): string {
  const username = (raw ?? "").trim();
  if (!USERNAME_RE.test(username)) {
    throw new AppError(
      400,
      "INVALID_USERNAME",
      "用户名需为 3-64 位字母、数字、点、下划线或连字符",
    );
  }
  return username;
}

function normalizeNickName(raw: string | undefined, fallback: string): string {
  const trimmed = (raw ?? "").trim();
  if (trimmed.length > 128) {
    throw new AppError(400, "INVALID_NICK_NAME", "昵称不能超过 128 个字符");
  }
  return trimmed || fallback;
}

function normalizeOptionalEmail(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.length > 255 || !EMAIL_RE.test(trimmed)) {
    throw new AppError(400, "INVALID_EMAIL", "邮箱格式不正确");
  }
  return trimmed;
}

function normalizeRoleCode(raw: string): string {
  const code = (raw ?? "").trim();
  if (!ROLE_CODE_RE.test(code)) {
    throw new AppError(
      400,
      "INVALID_ROLE_CODE",
      "角色编码需为 1-64 位字母、数字、点、冒号、下划线或连字符",
    );
  }
  return code;
}

function validatePassword(password: string): void {
  if (
    typeof password !== "string" ||
    password.length < MIN_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    throw new AppError(
      400,
      "INVALID_PASSWORD",
      `密码长度需为 ${MIN_PASSWORD_LENGTH}-${MAX_PASSWORD_LENGTH} 个字符`,
    );
  }
}

function validatePermissionCodes(codes: readonly string[]): PermissionCode[] {
  const unique = deduplicateStrings(codes);
  for (const code of unique) {
    if (!PERMISSION_CODE_SET.has(code)) {
      throw new AppError(400, "INVALID_PERMISSION", `未知权限码: ${code}`);
    }
  }
  return unique as PermissionCode[];
}

function deduplicateStrings(items: readonly string[]): string[] {
  return Array.from(new Set(items));
}

function parseOptionalStatus(
  raw: UserStatus | string | undefined,
): UserStatus | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (!USER_STATUSES.includes(trimmed as UserStatus)) {
    throw new AppError(400, "INVALID_STATUS", "非法的用户状态");
  }
  return trimmed as UserStatus;
}
