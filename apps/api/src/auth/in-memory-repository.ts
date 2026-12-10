import { randomUUID } from "node:crypto";
import type {
  AdminUserItem,
  PaginatedResult,
  PermissionCode,
  RoleItem,
  RoleRef,
  UserStatus,
} from "@af/shared";
import type {
  AuthRepository,
  CreateUserRecordInput,
  PermissionRecord,
  RoleListFilter,
  SessionRecord,
  UserListFilter,
  UserRecord,
} from "./repository.ts";

interface InternalRole {
  id: string;
  code: string;
  description: string;
  permissions: Set<PermissionCode>;
  createdAt: Date;
  updatedAt: Date;
}

export class InMemoryAuthRepository implements AuthRepository {
  readonly #permissions = new Map<PermissionCode, PermissionRecord>();
  readonly #users = new Map<string, UserRecord>();
  readonly #roles = new Map<string, InternalRole>();
  readonly #userRoles = new Map<string, Set<string>>();
  readonly #sessions = new Map<string, SessionRecord>();

  async upsertPermissions(items: readonly PermissionRecord[]): Promise<void> {
    for (const item of items) {
      this.#permissions.set(item.code, { ...item });
    }
  }

  async listPermissions(): Promise<PermissionRecord[]> {
    return Array.from(this.#permissions.values()).sort((a, b) =>
      a.code.localeCompare(b.code),
    );
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    const user = this.#users.get(id);
    return user ? { ...user } : null;
  }

  async findAdminUserById(id: string): Promise<AdminUserItem | null> {
    const user = this.#users.get(id);
    if (!user) return null;
    const { roles } = await this.getUserRolesAndPermissions(user.id);
    return this.#toAdminUserItem(user, roles);
  }

  async findUserByUsername(username: string): Promise<UserRecord | null> {
    for (const user of this.#users.values()) {
      if (user.username === username) {
        return { ...user };
      }
    }
    return null;
  }

  async createUser(input: CreateUserRecordInput): Promise<UserRecord> {
    const now = new Date();
    const record: UserRecord = {
      id: randomUUID(),
      username: input.username,
      nickName: input.nickName,
      email: input.email,
      avatar: input.avatar,
      passwordHash: input.passwordHash,
      status: input.status,
      resetPassword: input.resetPassword,
      createdAt: now,
      updatedAt: now,
    };
    this.#users.set(record.id, record);
    this.#userRoles.set(record.id, new Set(input.roleIds));
    return { ...record };
  }

  async updateUser(
    id: string,
    patch: {
      nickName?: string;
      email?: string;
      avatar?: string;
      status?: UserStatus;
    },
  ): Promise<UserRecord | null> {
    const user = this.#users.get(id);
    if (!user) return null;
    if (patch.nickName !== undefined) user.nickName = patch.nickName;
    if (patch.email !== undefined) user.email = patch.email;
    if (patch.avatar !== undefined) user.avatar = patch.avatar;
    if (patch.status !== undefined) user.status = patch.status;
    user.updatedAt = new Date();
    return { ...user };
  }

  async updateUserPassword(
    id: string,
    passwordHash: string,
    resetPassword: boolean,
  ): Promise<void> {
    const user = this.#users.get(id);
    if (!user) return;
    user.passwordHash = passwordHash;
    user.resetPassword = resetPassword;
    user.updatedAt = new Date();
  }

  async setUserRoles(userId: string, roleIds: string[]): Promise<void> {
    const user = this.#users.get(userId);
    if (!user) return;
    this.#userRoles.set(userId, new Set(roleIds));
    user.updatedAt = new Date();
  }

  async getUserRolesAndPermissions(userId: string): Promise<{
    roles: RoleRef[];
    permissions: PermissionCode[];
  }> {
    const roleIds = this.#userRoles.get(userId) ?? new Set<string>();
    const assignedRoles: RoleRef[] = [];
    const permSet = new Set<PermissionCode>();

    for (const roleId of roleIds) {
      const role = this.#roles.get(roleId);
      if (!role) continue;
      assignedRoles.push({ id: role.id, code: role.code });
      for (const perm of role.permissions) {
        permSet.add(perm);
      }
    }

    assignedRoles.sort((a, b) => a.code.localeCompare(b.code));
    return {
      roles: assignedRoles,
      permissions: Array.from(permSet).sort(),
    };
  }

  async listUsers(
    filter: UserListFilter,
  ): Promise<PaginatedResult<AdminUserItem>> {
    const usernameQ = filter.username?.toLowerCase();
    const nickNameQ = filter.nickName?.toLowerCase();

    const matched = Array.from(this.#users.values())
      .filter((user) => {
        if (
          filter.excludeUsername &&
          user.username === filter.excludeUsername
        ) {
          return false;
        }
        if (usernameQ && !user.username.toLowerCase().includes(usernameQ)) {
          return false;
        }
        if (nickNameQ && !user.nickName.toLowerCase().includes(nickNameQ)) {
          return false;
        }
        if (filter.status && user.status !== filter.status) {
          return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() ||
          a.id.localeCompare(b.id),
      );

    const offset = (filter.page - 1) * filter.pageSize;
    const pageUsers = matched.slice(offset, offset + filter.pageSize);
    const items: AdminUserItem[] = [];

    for (const user of pageUsers) {
      const { roles } = await this.getUserRolesAndPermissions(user.id);
      items.push(this.#toAdminUserItem(user, roles));
    }

    return {
      items,
      total: matched.length,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async createSession(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
  ): Promise<SessionRecord> {
    const record: SessionRecord = {
      id: randomUUID(),
      userId,
      tokenHash,
      expiresAt,
      createdAt: new Date(),
    };
    this.#sessions.set(record.id, record);
    return { ...record };
  }

  async findSessionByTokenHash(
    tokenHash: string,
  ): Promise<SessionRecord | null> {
    for (const session of this.#sessions.values()) {
      if (session.tokenHash === tokenHash) {
        return { ...session };
      }
    }
    return null;
  }

  async deleteSessionById(sessionId: string): Promise<void> {
    this.#sessions.delete(sessionId);
  }

  async deleteUserSessions(userId: string): Promise<void> {
    for (const [id, session] of this.#sessions.entries()) {
      if (session.userId === userId) {
        this.#sessions.delete(id);
      }
    }
  }

  async deleteUserSessionsExcept(
    userId: string,
    keepSessionId: string,
  ): Promise<void> {
    for (const [id, session] of this.#sessions.entries()) {
      if (session.userId === userId && id !== keepSessionId) {
        this.#sessions.delete(id);
      }
    }
  }

  async deleteExpiredSessions(now = new Date()): Promise<number> {
    let deleted = 0;
    const cutoff = now.getTime();
    for (const [id, session] of this.#sessions.entries()) {
      if (session.expiresAt.getTime() <= cutoff) {
        this.#sessions.delete(id);
        deleted += 1;
      }
    }
    return deleted;
  }

  async findRolesByIds(ids: string[]): Promise<RoleRef[]> {
    const result: RoleRef[] = [];
    for (const id of ids) {
      const role = this.#roles.get(id);
      if (role) {
        result.push({ id: role.id, code: role.code });
      }
    }
    return result;
  }

  async findRoleByCode(
    code: string,
  ): Promise<{ id: string; code: string } | null> {
    for (const role of this.#roles.values()) {
      if (role.code === code) {
        return { id: role.id, code: role.code };
      }
    }
    return null;
  }

  async findRoleById(id: string): Promise<RoleItem | null> {
    const role = this.#roles.get(id);
    if (!role) return null;
    return this.#toRoleItem(role);
  }

  async listRoles(filter: RoleListFilter): Promise<PaginatedResult<RoleItem>> {
    const codeQ = filter.code?.toLowerCase();
    const matched = Array.from(this.#roles.values())
      .filter((role) =>
        codeQ ? role.code.toLowerCase().includes(codeQ) : true,
      )
      .sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() ||
          a.id.localeCompare(b.id),
      );

    const offset = (filter.page - 1) * filter.pageSize;
    return {
      items: matched
        .slice(offset, offset + filter.pageSize)
        .map((role) => this.#toRoleItem(role)),
      total: matched.length,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async createRole(input: {
    code: string;
    description: string;
    permissions: PermissionCode[];
  }): Promise<RoleItem> {
    const now = new Date();
    const role: InternalRole = {
      id: randomUUID(),
      code: input.code,
      description: input.description,
      permissions: new Set(input.permissions),
      createdAt: now,
      updatedAt: now,
    };
    this.#roles.set(role.id, role);
    return this.#toRoleItem(role);
  }

  async updateRole(
    id: string,
    patch: {
      code?: string;
      description?: string;
      permissions?: PermissionCode[];
    },
  ): Promise<RoleItem | null> {
    const role = this.#roles.get(id);
    if (!role) return null;
    if (patch.code !== undefined) role.code = patch.code;
    if (patch.description !== undefined) role.description = patch.description;
    if (patch.permissions !== undefined) {
      role.permissions = new Set(patch.permissions);
    }
    role.updatedAt = new Date();
    return this.#toRoleItem(role);
  }

  async deleteRole(id: string): Promise<boolean> {
    if (!this.#roles.delete(id)) return false;
    for (const roleSet of this.#userRoles.values()) {
      roleSet.delete(id);
    }
    return true;
  }

  #toAdminUserItem(user: UserRecord, roles: RoleRef[]): AdminUserItem {
    return {
      id: user.id,
      username: user.username,
      nickName: user.nickName,
      email: user.email,
      avatar: user.avatar ? `/api/files/${user.avatar}` : "",
      status: user.status,
      resetPassword: user.resetPassword,
      roles,
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    };
  }

  #toRoleItem(role: InternalRole): RoleItem {
    let userCount = 0;
    for (const roleSet of this.#userRoles.values()) {
      if (roleSet.has(role.id)) userCount += 1;
    }
    return {
      id: role.id,
      code: role.code,
      description: role.description,
      permissions: Array.from(role.permissions).sort(),
      userCount,
      createdAt: role.createdAt.toISOString(),
      updatedAt: role.updatedAt.toISOString(),
    };
  }
}
