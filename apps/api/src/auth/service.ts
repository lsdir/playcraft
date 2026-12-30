import { randomUUID } from "node:crypto";
import {
  type AddTenantMemberRequest,
  type AdminUserItem,
  type AssignUserRolesRequest,
  type AuthUser,
  type ChangePasswordRequest,
  type CreateRoleRequest,
  type CreateTenantRequest,
  type CreateUserRequest,
  type CreateUserResponse,
  DEFAULT_TENANT_CODE,
  type ListMembersQuery,
  type ListRolesQuery,
  type ListTenantsQuery,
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
  TENANT_PERMISSION_CATALOG,
  TENANT_PERMISSION_CODE_SET,
  TENANT_STATUSES,
  type TenantItem,
  type TenantMemberItem,
  type TenantRef,
  type TenantStatus,
  USER_STATUSES,
  type UpdateProfileRequest,
  type UpdateRoleRequest,
  type UpdateTenantRequest,
  type UpdateUserRequest,
  type UserOptionItem,
  type UserStatus,
  isSystemAdmin,
} from "@pc/shared";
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
const TENANT_CODE_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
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
  #onRevokeUserSessions?: (userId: string) => Promise<void>;

  constructor(
    repo: AuthRepository,
    sessionTtlDays = 7,
    storage?: ObjectStorage,
  ) {
    this.#repo = repo;
    this.#sessionTtlDays = sessionTtlDays;
    this.#storage = storage;
  }

  setOnRevokeUserSessions(hook: (userId: string) => Promise<void>): void {
    this.#onRevokeUserSessions = hook;
  }

  async resolveUserForTenant(
    userId: string,
    tenantId: string,
  ): Promise<{ user: AuthUser; tenant: TenantRef } | null> {
    const user = await this.#repo.findUserById(userId);
    if (!user || user.status !== "active") return null;

    const accessibleTenants = await this.#listAccessibleTenants(user);
    const target = accessibleTenants.find((t) => t.id === tenantId);
    if (!target) return null;

    return {
      user: await this.#toAuthUser(user, target, accessibleTenants),
      tenant: target,
    };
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

    const accessibleTenants = await this.#listAccessibleTenants(user);
    const activeTenant = pickActiveTenant(accessibleTenants, session.tenantId);
    const resolvedTenantId = activeTenant?.id ?? null;

    if (resolvedTenantId !== session.tenantId) {
      await this.#repo.updateSessionTenant(session.id, resolvedTenantId);
    }

    return {
      user: await this.#toAuthUser(user, activeTenant, accessibleTenants),
      sessionId: session.id,
    };
  }

  async switchTenant(
    userId: string,
    sessionId: string,
    tenantId: string,
  ): Promise<AuthUser> {
    const trimmed = (tenantId ?? "").trim();
    if (!trimmed) {
      throw new AppError(400, "INVALID_TENANT_ID", "请选择要切换的租户");
    }

    const user = await this.#repo.findUserById(userId);
    if (!user || user.status !== "active") {
      throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
    }

    const accessibleTenants = await this.#listAccessibleTenants(user);
    const target = accessibleTenants.find((t) => t.id === trimmed);
    if (!target) {
      throw new AppError(
        403,
        "TENANT_ACCESS_DENIED",
        "无权访问该租户或租户已禁用",
      );
    }

    await this.#repo.updateSessionTenant(sessionId, target.id);
    return this.#toAuthUser(user, target, accessibleTenants);
  }

  async updateProfile(
    userId: string,
    tenantId: string | null,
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
    return this.#buildAuthUserForTenant(updated, tenantId);
  }

  async uploadAvatar(
    userId: string,
    tenantId: string | null,
    buffer: Buffer,
  ): Promise<AuthUser> {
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

    return this.#buildAuthUserForTenant(updated, tenantId);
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
    tenantId: string | null,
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
    await this.#onRevokeUserSessions?.(userId);

    const updated = await this.#repo.findUserById(userId);
    if (!updated) {
      throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
    }
    return this.#buildAuthUserForTenant(updated, tenantId);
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

  async listUserOptions(query?: string): Promise<UserOptionItem[]> {
    return this.#repo.listUserOptions(query, SYSTEM_ADMIN_USERNAME, 50);
  }

  async createUser(input: CreateUserRequest): Promise<CreateUserResponse> {
    const username = normalizeUsername(input.username);
    const nickName = normalizeNickName(input.nickName, username);
    const email = normalizeOptionalEmail(input.email);

    const existing = await this.#repo.findUserByUsername(username);
    if (existing) {
      throw new AppError(409, "USERNAME_EXISTS", "用户名已存在");
    }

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
      await this.#onRevokeUserSessions?.(targetUserId);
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
    await this.#onRevokeUserSessions?.(targetUserId);
    return { temporaryPassword };
  }

  async listMembers(
    tenantId: string,
    query: ListMembersQuery = {},
  ): Promise<PaginatedResult<TenantMemberItem>> {
    const status = parseOptionalStatus(query.status);
    return this.#repo.listTenantMembersPage({
      tenantId,
      page: normalizePage(query.page),
      pageSize: normalizePageSize(query.pageSize),
      username: normalizeSearchTerm(query.username),
      nickName: normalizeSearchTerm(query.nickName),
      status,
      excludeUsername: SYSTEM_ADMIN_USERNAME,
    });
  }

  async addMember(
    tenantId: string,
    input: AddTenantMemberRequest,
  ): Promise<TenantMemberItem> {
    const target = await this.#resolveUserByIdOrUsername(input);
    if (isSystemAdmin(target.username)) {
      throw new AppError(
        400,
        "CANNOT_MODIFY_SYSTEM_ADMIN",
        "系统管理员无需手动加入租户",
      );
    }
    const roleIds = deduplicateStrings(input.roleIds ?? []);
    await this.#assertRoleIdsExist(tenantId, roleIds);

    await this.#repo.addTenantMember(tenantId, target.id);
    if (input.roleIds !== undefined) {
      await this.#repo.setUserRoles(target.id, tenantId, roleIds);
    }

    const member = await this.#repo.findTenantMemberByUserId(
      tenantId,
      target.id,
    );
    if (!member) {
      throw new AppError(404, "TENANT_MEMBER_NOT_FOUND", "租户成员不存在");
    }
    return member;
  }

  async assignMemberRoles(
    tenantId: string,
    targetUserId: string,
    input: AssignUserRolesRequest,
  ): Promise<TenantMemberItem> {
    await this.#assertTenantMember(tenantId, targetUserId);

    const roleIds = deduplicateStrings(input.roleIds ?? []);
    await this.#assertRoleIdsExist(tenantId, roleIds);
    await this.#repo.setUserRoles(targetUserId, tenantId, roleIds);

    const updated = await this.#repo.findTenantMemberByUserId(
      tenantId,
      targetUserId,
    );
    if (!updated) {
      throw new AppError(404, "TENANT_MEMBER_NOT_FOUND", "租户成员不存在");
    }
    return updated;
  }

  async removeMember(
    tenantId: string,
    actorUserId: string,
    targetUserId: string,
  ): Promise<void> {
    const target = await this.#repo.findUserById(targetUserId);
    if (!target) {
      throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
    }
    if (isSystemAdmin(target.username)) {
      throw new AppError(
        400,
        "CANNOT_MODIFY_SYSTEM_ADMIN",
        "不能将内置超级管理员移出租户",
      );
    }
    if (target.id === actorUserId) {
      throw new AppError(
        400,
        "CANNOT_REMOVE_SELF",
        "不能将当前登录账号移出当前租户",
      );
    }
    const removed = await this.#repo.removeTenantMember(tenantId, targetUserId);
    if (!removed) {
      throw new AppError(
        404,
        "TENANT_MEMBER_NOT_FOUND",
        "该用户不属于当前租户",
      );
    }
  }

  async listPermissions(
    includePlatform = false,
  ): Promise<PermissionDefinition[]> {
    const stored = await this.#repo.listPermissions();
    const storedDesc = new Map(
      stored.map((item) => [item.code, item.description]),
    );
    const catalog = includePlatform
      ? PERMISSION_CATALOG
      : TENANT_PERMISSION_CATALOG;
    return catalog.map((item) => ({
      ...item,
      description: storedDesc.get(item.code) ?? item.description,
    }));
  }

  async listRoles(
    tenantId: string,
    query: ListRolesQuery = {},
  ): Promise<PaginatedResult<RoleItem>> {
    return this.#repo.listRoles({
      tenantId,
      page: normalizePage(query.page),
      pageSize: normalizePageSize(query.pageSize),
      code: normalizeSearchTerm(query.code),
    });
  }

  async createRole(
    tenantId: string,
    input: CreateRoleRequest,
    allowPlatformPermissions = false,
  ): Promise<RoleItem> {
    const code = normalizeRoleCode(input.code);
    const description = (input.description ?? "").trim();
    const permissions = validatePermissionCodes(
      input.permissions ?? [],
      allowPlatformPermissions,
    );

    const existing = await this.#repo.findRoleByCode(tenantId, code);
    if (existing) {
      throw new AppError(409, "ROLE_CODE_EXISTS", "角色编码已存在");
    }

    return this.#repo.createRole({ tenantId, code, description, permissions });
  }

  async updateRole(
    tenantId: string,
    roleId: string,
    input: UpdateRoleRequest,
    allowPlatformPermissions = false,
  ): Promise<RoleItem> {
    const existing = await this.#repo.findRoleById(tenantId, roleId);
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
      const conflict = await this.#repo.findRoleByCode(tenantId, code);
      if (conflict && conflict.id !== roleId) {
        throw new AppError(409, "ROLE_CODE_EXISTS", "角色编码已存在");
      }
      patch.code = code;
    }

    if (input.description !== undefined) {
      patch.description = input.description.trim();
    }

    if (input.permissions !== undefined) {
      patch.permissions = validatePermissionCodes(
        input.permissions,
        allowPlatformPermissions,
      );
    }

    const updated = await this.#repo.updateRole(tenantId, roleId, patch);
    if (!updated) {
      throw new AppError(404, "ROLE_NOT_FOUND", "角色不存在");
    }
    return updated;
  }

  async deleteRole(tenantId: string, roleId: string): Promise<void> {
    const deleted = await this.#repo.deleteRole(tenantId, roleId);
    if (!deleted) {
      throw new AppError(404, "ROLE_NOT_FOUND", "角色不存在");
    }
  }

  async listTenants(
    query: ListTenantsQuery = {},
  ): Promise<PaginatedResult<TenantItem>> {
    const status = parseOptionalTenantStatus(query.status);
    return this.#repo.listTenants({
      page: normalizePage(query.page),
      pageSize: normalizePageSize(query.pageSize),
      code: normalizeSearchTerm(query.code),
      name: normalizeSearchTerm(query.name),
      status,
    });
  }

  async createTenant(input: CreateTenantRequest): Promise<TenantItem> {
    const code = normalizeTenantCode(input.code);
    const name = normalizeTenantName(input.name);
    const description = (input.description ?? "").trim();

    const existing = await this.#repo.findTenantByCode(code);
    if (existing) {
      throw new AppError(409, "TENANT_CODE_EXISTS", "租户编码已存在");
    }

    return this.#repo.createTenant({ code, name, description });
  }

  async updateTenant(
    id: string,
    input: UpdateTenantRequest,
  ): Promise<TenantItem> {
    const existing = await this.#repo.findTenantById(id);
    if (!existing) {
      throw new AppError(404, "TENANT_NOT_FOUND", "租户不存在");
    }

    const patch: {
      name?: string;
      description?: string;
      status?: TenantStatus;
    } = {};

    if (input.name !== undefined) {
      patch.name = normalizeTenantName(input.name);
    }
    if (input.description !== undefined) {
      patch.description = input.description.trim();
    }
    if (input.status !== undefined) {
      if (!TENANT_STATUSES.includes(input.status)) {
        throw new AppError(400, "INVALID_TENANT_STATUS", "非法的租户状态");
      }
      if (
        input.status === "disabled" &&
        existing.code === DEFAULT_TENANT_CODE
      ) {
        throw new AppError(
          400,
          "CANNOT_DISABLE_DEFAULT_TENANT",
          "默认租户不允许禁用",
        );
      }
      patch.status = input.status;
    }

    const updated = await this.#repo.updateTenant(id, patch);
    if (!updated) {
      throw new AppError(404, "TENANT_NOT_FOUND", "租户不存在");
    }
    return updated;
  }

  async listTenantMembers(tenantId: string): Promise<TenantMemberItem[]> {
    const tenant = await this.#repo.findTenantById(tenantId);
    if (!tenant) {
      throw new AppError(404, "TENANT_NOT_FOUND", "租户不存在");
    }
    const members = await this.#repo.listTenantMembers(tenantId);
    return members.filter((m) => !isSystemAdmin(m.username));
  }

  async addTenantMember(
    tenantId: string,
    input: AddTenantMemberRequest,
  ): Promise<TenantMemberItem[]> {
    const tenant = await this.#repo.findTenantById(tenantId);
    if (!tenant) {
      throw new AppError(404, "TENANT_NOT_FOUND", "租户不存在");
    }
    const user = await this.#resolveUserByIdOrUsername(input);
    if (isSystemAdmin(user.username)) {
      throw new AppError(
        400,
        "CANNOT_MODIFY_SYSTEM_ADMIN",
        "系统管理员无需手动加入租户",
      );
    }
    await this.#repo.addTenantMember(tenantId, user.id);
    return this.listTenantMembers(tenantId);
  }

  async removeTenantMember(tenantId: string, userId: string): Promise<void> {
    const tenant = await this.#repo.findTenantById(tenantId);
    if (!tenant) {
      throw new AppError(404, "TENANT_NOT_FOUND", "租户不存在");
    }
    const user = await this.#repo.findUserById(userId);
    if (
      user &&
      isSystemAdmin(user.username) &&
      tenant.code === DEFAULT_TENANT_CODE
    ) {
      throw new AppError(
        400,
        "CANNOT_MODIFY_SYSTEM_ADMIN",
        "不能将内置超级管理员移出默认租户",
      );
    }
    const removed = await this.#repo.removeTenantMember(tenantId, userId);
    if (!removed) {
      throw new AppError(404, "TENANT_MEMBER_NOT_FOUND", "成员不存在");
    }
  }

  async #createLoginResult(user: UserRecord): Promise<LoginResult> {
    const sessionToken = generateSessionToken();
    const tokenHash = hashSessionToken(sessionToken);
    const expiresAt = new Date(Date.now() + this.#sessionTtlDays * DAY_MS);

    const accessibleTenants = await this.#listAccessibleTenants(user);
    const activeTenant = pickActiveTenant(accessibleTenants, null);

    await this.#repo.createSession(
      user.id,
      tokenHash,
      expiresAt,
      activeTenant?.id ?? null,
    );

    return {
      user: await this.#toAuthUser(user, activeTenant, accessibleTenants),
      sessionToken,
      expiresAt,
    };
  }

  async #buildAuthUserForTenant(
    user: UserRecord,
    preferredTenantId: string | null,
  ): Promise<AuthUser> {
    const accessibleTenants = await this.#listAccessibleTenants(user);
    const activeTenant = pickActiveTenant(accessibleTenants, preferredTenantId);
    return this.#toAuthUser(user, activeTenant, accessibleTenants);
  }

  async #listAccessibleTenants(user: UserRecord): Promise<TenantRef[]> {
    if (isSystemAdmin(user.username)) {
      return this.#repo.listActiveTenants();
    }
    return this.#repo.listUserActiveTenants(user.id);
  }

  async #toAuthUser(
    user: UserRecord,
    activeTenant: TenantRef | null,
    tenants: TenantRef[],
  ): Promise<AuthUser> {
    const tenantId = activeTenant?.id ?? null;
    const { roles, permissions } = await this.#repo.getUserRolesAndPermissions(
      user.id,
      tenantId,
    );
    return {
      id: user.id,
      username: user.username,
      nickName: user.nickName,
      email: user.email,
      avatar: user.avatar ? `/api/files/${user.avatar}` : "",
      status: user.status,
      resetPassword: user.resetPassword,
      tenantId,
      currentTenant: activeTenant,
      tenants,
      roles,
      permissions: isSystemAdmin(user.username)
        ? PERMISSION_CATALOG.map((p) => p.code)
        : permissions,
    };
  }

  async #resolveUserByIdOrUsername(
    input: AddTenantMemberRequest,
  ): Promise<UserRecord> {
    const userId = input.userId?.trim();
    if (userId) {
      const user = await this.#repo.findUserById(userId);
      if (!user) {
        throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
      }
      return user;
    }
    const username = input.username?.trim();
    if (!username) {
      throw new AppError(400, "INVALID_USERNAME", "请选择或输入用户");
    }
    const user = await this.#repo.findUserByUsername(username);
    if (!user) {
      throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
    }
    return user;
  }

  async #assertTenantMember(
    tenantId: string,
    targetUserId: string,
  ): Promise<UserRecord> {
    const target = await this.#repo.findUserById(targetUserId);
    if (!target) {
      throw new AppError(404, "USER_NOT_FOUND", "用户不存在");
    }
    const isMember = await this.#repo.isTenantMember(tenantId, targetUserId);
    if (!isMember) {
      throw new AppError(
        404,
        "TENANT_MEMBER_NOT_FOUND",
        "该用户不属于当前租户",
      );
    }
    return target;
  }

  async #assertRoleIdsExist(
    tenantId: string,
    roleIds: string[],
  ): Promise<void> {
    if (roleIds.length === 0) return;
    const found = await this.#repo.findRolesByIds(tenantId, roleIds);
    if (found.length !== roleIds.length) {
      throw new AppError(
        400,
        "INVALID_ROLE_IDS",
        "包含不存在或不属于当前租户的角色",
      );
    }
  }
}

function pickActiveTenant(
  accessible: readonly TenantRef[],
  preferredTenantId: string | null,
): TenantRef | null {
  if (accessible.length === 0) return null;
  if (preferredTenantId) {
    const matched = accessible.find((t) => t.id === preferredTenantId);
    if (matched) return matched;
  }
  const defaultTenant = accessible.find((t) => t.code === DEFAULT_TENANT_CODE);
  return defaultTenant ?? accessible[0] ?? null;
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

function normalizeTenantCode(raw: string): string {
  const code = (raw ?? "").trim().toLowerCase();
  if (!TENANT_CODE_RE.test(code)) {
    throw new AppError(
      400,
      "INVALID_TENANT_CODE",
      "租户编码需为 2-64 位小写字母、数字或连字符，且以字母或数字开头",
    );
  }
  return code;
}

function normalizeTenantName(raw: string): string {
  const name = (raw ?? "").trim();
  if (!name || name.length > 128) {
    throw new AppError(400, "INVALID_TENANT_NAME", "租户名称需为 1-128 个字符");
  }
  return name;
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

function validatePermissionCodes(
  codes: readonly string[],
  allowPlatformPermissions: boolean,
): PermissionCode[] {
  const allowed = allowPlatformPermissions
    ? PERMISSION_CODE_SET
    : TENANT_PERMISSION_CODE_SET;
  const unique = deduplicateStrings(codes);
  for (const code of unique) {
    if (!allowed.has(code)) {
      throw new AppError(
        400,
        "INVALID_PERMISSION",
        `不允许分配的权限码: ${code}`,
      );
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

function parseOptionalTenantStatus(
  raw: TenantStatus | string | undefined,
): TenantStatus | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (!TENANT_STATUSES.includes(trimmed as TenantStatus)) {
    throw new AppError(400, "INVALID_TENANT_STATUS", "非法的租户状态");
  }
  return trimmed as TenantStatus;
}
