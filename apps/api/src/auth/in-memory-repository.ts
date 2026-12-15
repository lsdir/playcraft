import { randomUUID } from "node:crypto";
import {
  type AdminUserItem,
  DEFAULT_TENANT_CODE,
  type PaginatedResult,
  type PermissionCode,
  type RoleItem,
  type RoleRef,
  SYSTEM_ADMIN_USERNAME,
  type TenantItem,
  type TenantMemberItem,
  type TenantRef,
  type TenantStatus,
  type UserOptionItem,
  type UserStatus,
} from "@af/shared";
import type {
  AuthRepository,
  CreateUserRecordInput,
  MemberListFilter,
  PermissionRecord,
  RoleListFilter,
  SessionRecord,
  TenantListFilter,
  TenantRecord,
  UserListFilter,
  UserRecord,
} from "./repository.ts";

interface InternalRole {
  id: string;
  tenantId: string;
  code: string;
  description: string;
  permissions: Set<PermissionCode>;
  createdAt: Date;
  updatedAt: Date;
}

export class InMemoryAuthRepository implements AuthRepository {
  readonly #permissions = new Map<PermissionCode, PermissionRecord>();
  readonly #tenants = new Map<string, TenantRecord>();
  readonly #tenantMembers = new Map<string, Map<string, Date>>();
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

  async ensureDefaultTenant(): Promise<TenantRecord> {
    const existing = await this.findTenantByCode(DEFAULT_TENANT_CODE);
    if (existing) return existing;
    const now = new Date();
    const tenant: TenantRecord = {
      id: randomUUID(),
      code: DEFAULT_TENANT_CODE,
      name: "默认租户",
      status: "active",
      description: "系统默认租户",
      createdAt: now,
      updatedAt: now,
    };
    this.#tenants.set(tenant.id, tenant);
    this.#tenantMembers.set(tenant.id, new Map());
    return { ...tenant };
  }

  async findTenantById(id: string): Promise<TenantRecord | null> {
    const tenant = this.#tenants.get(id);
    return tenant ? { ...tenant } : null;
  }

  async findTenantByCode(code: string): Promise<TenantRecord | null> {
    for (const tenant of this.#tenants.values()) {
      if (tenant.code === code) return { ...tenant };
    }
    return null;
  }

  async listActiveTenants(): Promise<TenantRef[]> {
    return Array.from(this.#tenants.values())
      .filter((t) => t.status === "active")
      .sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() ||
          a.id.localeCompare(b.id),
      )
      .map((t) => ({ id: t.id, code: t.code, name: t.name, status: t.status }));
  }

  async listTenants(
    filter: TenantListFilter,
  ): Promise<PaginatedResult<TenantItem>> {
    const codeQ = filter.code?.toLowerCase();
    const nameQ = filter.name?.toLowerCase();
    const matched = Array.from(this.#tenants.values())
      .filter((t) => {
        if (codeQ && !t.code.toLowerCase().includes(codeQ)) return false;
        if (nameQ && !t.name.toLowerCase().includes(nameQ)) return false;
        if (filter.status && t.status !== filter.status) return false;
        return true;
      })
      .sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() ||
          a.id.localeCompare(b.id),
      );
    const offset = (filter.page - 1) * filter.pageSize;
    return {
      items: matched
        .slice(offset, offset + filter.pageSize)
        .map((t) => this.#toTenantItem(t)),
      total: matched.length,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async createTenant(input: {
    code: string;
    name: string;
    description: string;
  }): Promise<TenantItem> {
    const now = new Date();
    const tenant: TenantRecord = {
      id: randomUUID(),
      code: input.code,
      name: input.name,
      status: "active",
      description: input.description,
      createdAt: now,
      updatedAt: now,
    };
    this.#tenants.set(tenant.id, tenant);
    this.#tenantMembers.set(tenant.id, new Map());
    return this.#toTenantItem(tenant);
  }

  async updateTenant(
    id: string,
    patch: {
      name?: string;
      description?: string;
      status?: TenantStatus;
    },
  ): Promise<TenantItem | null> {
    const tenant = this.#tenants.get(id);
    if (!tenant) return null;
    if (patch.name !== undefined) tenant.name = patch.name;
    if (patch.description !== undefined) tenant.description = patch.description;
    if (patch.status !== undefined) tenant.status = patch.status;
    tenant.updatedAt = new Date();

    if (patch.status === "disabled") {
      for (const session of this.#sessions.values()) {
        if (session.tenantId === id) {
          session.tenantId = null;
        }
      }
    }

    return this.#toTenantItem(tenant);
  }

  async addTenantMember(tenantId: string, userId: string): Promise<void> {
    let members = this.#tenantMembers.get(tenantId);
    if (!members) {
      members = new Map();
      this.#tenantMembers.set(tenantId, members);
    }
    if (!members.has(userId)) {
      members.set(userId, new Date());
    }
  }

  async removeTenantMember(tenantId: string, userId: string): Promise<boolean> {
    const members = this.#tenantMembers.get(tenantId);
    if (!members || !members.delete(userId)) return false;

    const userRoleSet = this.#userRoles.get(userId);
    if (userRoleSet) {
      for (const roleId of Array.from(userRoleSet)) {
        const role = this.#roles.get(roleId);
        if (role && role.tenantId === tenantId) {
          userRoleSet.delete(roleId);
        }
      }
    }

    for (const session of this.#sessions.values()) {
      if (session.userId === userId && session.tenantId === tenantId) {
        session.tenantId = null;
      }
    }
    return true;
  }

  async isTenantMember(tenantId: string, userId: string): Promise<boolean> {
    return this.#tenantMembers.get(tenantId)?.has(userId) ?? false;
  }

  async listUserActiveTenants(userId: string): Promise<TenantRef[]> {
    const result: TenantRecord[] = [];
    for (const [tenantId, members] of this.#tenantMembers.entries()) {
      if (!members.has(userId)) continue;
      const tenant = this.#tenants.get(tenantId);
      if (tenant && tenant.status === "active") {
        result.push(tenant);
      }
    }
    result.sort(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() ||
        a.id.localeCompare(b.id),
    );
    return result.map((t) => ({
      id: t.id,
      code: t.code,
      name: t.name,
      status: t.status,
    }));
  }

  async listTenantMembers(tenantId: string): Promise<TenantMemberItem[]> {
    const members = this.#tenantMembers.get(tenantId);
    if (!members) return [];
    const items: Array<{ item: TenantMemberItem; joinedMs: number }> = [];
    for (const [userId, joinedAt] of members.entries()) {
      const user = this.#users.get(userId);
      if (!user) continue;
      const { roles } = await this.getUserRolesAndPermissions(userId, tenantId);
      items.push({
        joinedMs: joinedAt.getTime(),
        item: {
          userId: user.id,
          username: user.username,
          nickName: user.nickName,
          email: user.email,
          avatar: user.avatar ? `/api/files/${user.avatar}` : "",
          status: user.status,
          roles,
          joinedAt: joinedAt.toISOString(),
        },
      });
    }
    items.sort(
      (a, b) =>
        a.joinedMs - b.joinedMs ||
        a.item.username.localeCompare(b.item.username),
    );
    return items.map((entry) => entry.item);
  }

  async listTenantMembersPage(
    filter: MemberListFilter,
  ): Promise<PaginatedResult<TenantMemberItem>> {
    const all = await this.listTenantMembers(filter.tenantId);
    const usernameQ = filter.username?.toLowerCase();
    const nickNameQ = filter.nickName?.toLowerCase();
    const matched = all.filter((item) => {
      if (filter.excludeUsername && item.username === filter.excludeUsername) {
        return false;
      }
      if (usernameQ && !item.username.toLowerCase().includes(usernameQ)) {
        return false;
      }
      if (nickNameQ && !item.nickName.toLowerCase().includes(nickNameQ)) {
        return false;
      }
      if (filter.status && item.status !== filter.status) {
        return false;
      }
      return true;
    });
    const offset = (filter.page - 1) * filter.pageSize;
    return {
      items: matched.slice(offset, offset + filter.pageSize),
      total: matched.length,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async findTenantMemberByUserId(
    tenantId: string,
    userId: string,
  ): Promise<TenantMemberItem | null> {
    const joinedAt = this.#tenantMembers.get(tenantId)?.get(userId);
    if (!joinedAt) return null;
    const user = this.#users.get(userId);
    if (!user) return null;
    const { roles } = await this.getUserRolesAndPermissions(userId, tenantId);
    return {
      userId: user.id,
      username: user.username,
      nickName: user.nickName,
      email: user.email,
      avatar: user.avatar ? `/api/files/${user.avatar}` : "",
      status: user.status,
      roles,
      joinedAt: joinedAt.toISOString(),
    };
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    const user = this.#users.get(id);
    return user ? { ...user } : null;
  }

  async findAdminUserById(id: string): Promise<AdminUserItem | null> {
    const user = this.#users.get(id);
    if (!user) return null;
    return this.#toAdminUserItem(user);
  }

  async findUserByUsername(username: string): Promise<UserRecord | null> {
    for (const user of this.#users.values()) {
      if (user.username === username) {
        return { ...user };
      }
    }
    return null;
  }

  async listUserOptions(
    query?: string,
    excludeUsername?: string,
    limit = 50,
  ): Promise<UserOptionItem[]> {
    const q = query?.trim().toLowerCase();
    return Array.from(this.#users.values())
      .filter((user) => {
        if (user.status !== "active") return false;
        if (excludeUsername && user.username === excludeUsername) return false;
        if (
          q &&
          !user.username.toLowerCase().includes(q) &&
          !user.nickName.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.username.localeCompare(b.username))
      .slice(0, limit)
      .map((user) => ({
        id: user.id,
        username: user.username,
        nickName: user.nickName,
        email: user.email,
        avatar: user.avatar ? `/api/files/${user.avatar}` : "",
      }));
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

  async setUserRoles(
    userId: string,
    tenantId: string,
    roleIds: string[],
  ): Promise<void> {
    const user = this.#users.get(userId);
    if (!user) return;
    const current = this.#userRoles.get(userId) ?? new Set<string>();
    for (const existingRoleId of Array.from(current)) {
      const role = this.#roles.get(existingRoleId);
      if (role && role.tenantId === tenantId) {
        current.delete(existingRoleId);
      }
    }
    for (const roleId of roleIds) {
      current.add(roleId);
    }
    this.#userRoles.set(userId, current);
    user.updatedAt = new Date();
  }

  async getUserRolesAndPermissions(
    userId: string,
    tenantId: string | null,
  ): Promise<{
    roles: RoleRef[];
    permissions: PermissionCode[];
  }> {
    if (!tenantId) {
      return { roles: [], permissions: [] };
    }
    const roleIds = this.#userRoles.get(userId) ?? new Set<string>();
    const assignedRoles: RoleRef[] = [];
    const permSet = new Set<PermissionCode>();

    for (const roleId of roleIds) {
      const role = this.#roles.get(roleId);
      if (!role || role.tenantId !== tenantId) continue;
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
    return {
      items: matched
        .slice(offset, offset + filter.pageSize)
        .map((user) => this.#toAdminUserItem(user)),
      total: matched.length,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async createSession(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
    tenantId: string | null,
  ): Promise<SessionRecord> {
    const record: SessionRecord = {
      id: randomUUID(),
      userId,
      tenantId,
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

  async updateSessionTenant(
    sessionId: string,
    tenantId: string | null,
  ): Promise<void> {
    const session = this.#sessions.get(sessionId);
    if (session) {
      session.tenantId = tenantId;
    }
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

  async findRolesByIds(tenantId: string, ids: string[]): Promise<RoleRef[]> {
    const result: RoleRef[] = [];
    for (const id of ids) {
      const role = this.#roles.get(id);
      if (role && role.tenantId === tenantId) {
        result.push({ id: role.id, code: role.code });
      }
    }
    return result;
  }

  async findRoleByCode(
    tenantId: string,
    code: string,
  ): Promise<{ id: string; code: string } | null> {
    for (const role of this.#roles.values()) {
      if (role.tenantId === tenantId && role.code === code) {
        return { id: role.id, code: role.code };
      }
    }
    return null;
  }

  async findRoleById(tenantId: string, id: string): Promise<RoleItem | null> {
    const role = this.#roles.get(id);
    if (!role || role.tenantId !== tenantId) return null;
    return this.#toRoleItem(role);
  }

  async listRoles(filter: RoleListFilter): Promise<PaginatedResult<RoleItem>> {
    const codeQ = filter.code?.toLowerCase();
    const matched = Array.from(this.#roles.values())
      .filter(
        (role) =>
          role.tenantId === filter.tenantId &&
          (codeQ ? role.code.toLowerCase().includes(codeQ) : true),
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
    tenantId: string;
    code: string;
    description: string;
    permissions: PermissionCode[];
  }): Promise<RoleItem> {
    const now = new Date();
    const role: InternalRole = {
      id: randomUUID(),
      tenantId: input.tenantId,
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
    tenantId: string,
    id: string,
    patch: {
      code?: string;
      description?: string;
      permissions?: PermissionCode[];
    },
  ): Promise<RoleItem | null> {
    const role = this.#roles.get(id);
    if (!role || role.tenantId !== tenantId) return null;
    if (patch.code !== undefined) role.code = patch.code;
    if (patch.description !== undefined) role.description = patch.description;
    if (patch.permissions !== undefined) {
      role.permissions = new Set(patch.permissions);
    }
    role.updatedAt = new Date();
    return this.#toRoleItem(role);
  }

  async deleteRole(tenantId: string, id: string): Promise<boolean> {
    const role = this.#roles.get(id);
    if (!role || role.tenantId !== tenantId) return false;
    this.#roles.delete(id);
    for (const roleSet of this.#userRoles.values()) {
      roleSet.delete(id);
    }
    return true;
  }

  #toTenantItem(tenant: TenantRecord): TenantItem {
    let memberCount = 0;
    const members = this.#tenantMembers.get(tenant.id);
    if (members) {
      for (const userId of members.keys()) {
        const user = this.#users.get(userId);
        if (user && user.username !== SYSTEM_ADMIN_USERNAME) {
          memberCount += 1;
        }
      }
    }
    return {
      id: tenant.id,
      code: tenant.code,
      name: tenant.name,
      status: tenant.status,
      description: tenant.description,
      memberCount,
      createdAt: tenant.createdAt.toISOString(),
      updatedAt: tenant.updatedAt.toISOString(),
    };
  }

  #toAdminUserItem(user: UserRecord): AdminUserItem {
    return {
      id: user.id,
      username: user.username,
      nickName: user.nickName,
      email: user.email,
      avatar: user.avatar ? `/api/files/${user.avatar}` : "",
      status: user.status,
      resetPassword: user.resetPassword,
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
