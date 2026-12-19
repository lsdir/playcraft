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
} from "@pc/shared";
import {
  type SQL,
  and,
  asc,
  count,
  eq,
  ilike,
  inArray,
  lte,
  ne,
  or,
} from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { escapeLike } from "../db/query.ts";
import {
  permissions,
  rolePermissions,
  roles,
  sessions,
  tenantMembers,
  tenants,
  userRoles,
  users,
} from "../db/schema.ts";

export interface PermissionRecord {
  code: PermissionCode;
  description: string;
}

export interface TenantRecord {
  id: string;
  code: string;
  name: string;
  status: TenantStatus;
  description: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserRecord {
  id: string;
  username: string;
  nickName: string;
  email: string;
  avatar: string;
  passwordHash: string;
  status: UserStatus;
  resetPassword: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tenantId: string | null;
  tokenHash: string;
  expiresAt: Date;
  createdAt: Date;
}

export interface CreateUserRecordInput {
  username: string;
  nickName: string;
  email: string;
  avatar: string;
  passwordHash: string;
  status: UserStatus;
  resetPassword: boolean;
}

export interface UserListFilter {
  readonly page: number;
  readonly pageSize: number;
  readonly username?: string;
  readonly nickName?: string;
  readonly status?: UserStatus;
  readonly excludeUsername?: string;
}

export interface MemberListFilter {
  readonly tenantId: string;
  readonly page: number;
  readonly pageSize: number;
  readonly username?: string;
  readonly nickName?: string;
  readonly status?: UserStatus;
  readonly excludeUsername?: string;
}

export interface RoleListFilter {
  readonly tenantId: string;
  readonly page: number;
  readonly pageSize: number;
  readonly code?: string;
}

export interface TenantListFilter {
  readonly page: number;
  readonly pageSize: number;
  readonly code?: string;
  readonly name?: string;
  readonly status?: TenantStatus;
}

export interface AuthRepository {
  upsertPermissions(items: readonly PermissionRecord[]): Promise<void>;
  listPermissions(): Promise<PermissionRecord[]>;

  ensureDefaultTenant(): Promise<TenantRecord>;
  findTenantById(id: string): Promise<TenantRecord | null>;
  findTenantByCode(code: string): Promise<TenantRecord | null>;
  listActiveTenants(): Promise<TenantRef[]>;
  listTenants(filter: TenantListFilter): Promise<PaginatedResult<TenantItem>>;
  createTenant(input: {
    code: string;
    name: string;
    description: string;
  }): Promise<TenantItem>;
  updateTenant(
    id: string,
    patch: {
      name?: string;
      description?: string;
      status?: TenantStatus;
    },
  ): Promise<TenantItem | null>;

  addTenantMember(tenantId: string, userId: string): Promise<void>;
  removeTenantMember(tenantId: string, userId: string): Promise<boolean>;
  isTenantMember(tenantId: string, userId: string): Promise<boolean>;
  listUserActiveTenants(userId: string): Promise<TenantRef[]>;
  listTenantMembers(tenantId: string): Promise<TenantMemberItem[]>;
  listTenantMembersPage(
    filter: MemberListFilter,
  ): Promise<PaginatedResult<TenantMemberItem>>;
  findTenantMemberByUserId(
    tenantId: string,
    userId: string,
  ): Promise<TenantMemberItem | null>;

  findUserById(id: string): Promise<UserRecord | null>;
  findAdminUserById(id: string): Promise<AdminUserItem | null>;
  findUserByUsername(username: string): Promise<UserRecord | null>;
  listUserOptions(
    query?: string,
    excludeUsername?: string,
    limit?: number,
  ): Promise<UserOptionItem[]>;
  createUser(input: CreateUserRecordInput): Promise<UserRecord>;
  updateUser(
    id: string,
    patch: {
      nickName?: string;
      email?: string;
      avatar?: string;
      status?: UserStatus;
    },
  ): Promise<UserRecord | null>;
  updateUserPassword(
    id: string,
    passwordHash: string,
    resetPassword: boolean,
  ): Promise<void>;
  setUserRoles(
    userId: string,
    tenantId: string,
    roleIds: string[],
  ): Promise<void>;
  getUserRolesAndPermissions(
    userId: string,
    tenantId: string | null,
  ): Promise<{
    roles: RoleRef[];
    permissions: PermissionCode[];
  }>;
  listUsers(filter: UserListFilter): Promise<PaginatedResult<AdminUserItem>>;

  createSession(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
    tenantId: string | null,
  ): Promise<SessionRecord>;
  findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  updateSessionTenant(
    sessionId: string,
    tenantId: string | null,
  ): Promise<void>;
  deleteSessionById(sessionId: string): Promise<void>;
  deleteUserSessions(userId: string): Promise<void>;
  deleteUserSessionsExcept(
    userId: string,
    keepSessionId: string,
  ): Promise<void>;
  deleteExpiredSessions(now?: Date): Promise<number>;

  findRolesByIds(tenantId: string, ids: string[]): Promise<RoleRef[]>;
  findRoleByCode(
    tenantId: string,
    code: string,
  ): Promise<{ id: string; code: string } | null>;
  findRoleById(tenantId: string, id: string): Promise<RoleItem | null>;
  listRoles(filter: RoleListFilter): Promise<PaginatedResult<RoleItem>>;
  createRole(input: {
    tenantId: string;
    code: string;
    description: string;
    permissions: PermissionCode[];
  }): Promise<RoleItem>;
  updateRole(
    tenantId: string,
    id: string,
    patch: {
      code?: string;
      description?: string;
      permissions?: PermissionCode[];
    },
  ): Promise<RoleItem | null>;
  deleteRole(tenantId: string, id: string): Promise<boolean>;
}

export class PgAuthRepository implements AuthRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async upsertPermissions(items: readonly PermissionRecord[]): Promise<void> {
    for (const item of items) {
      await this.#db
        .insert(permissions)
        .values({
          code: item.code,
          description: item.description,
        })
        .onConflictDoUpdate({
          target: permissions.code,
          set: {
            description: item.description,
          },
        });
    }
  }

  async listPermissions(): Promise<PermissionRecord[]> {
    const rows = await this.#db
      .select()
      .from(permissions)
      .orderBy(asc(permissions.code));
    return rows.map((row) => ({
      code: row.code as PermissionCode,
      description: row.description,
    }));
  }

  async ensureDefaultTenant(): Promise<TenantRecord> {
    await this.#db
      .insert(tenants)
      .values({
        code: DEFAULT_TENANT_CODE,
        name: "默认租户",
        status: "active",
        description: "系统默认租户",
      })
      .onConflictDoNothing({ target: tenants.code });

    const found = await this.findTenantByCode(DEFAULT_TENANT_CODE);
    if (!found) {
      throw new Error("Failed to ensure default tenant");
    }
    return found;
  }

  async findTenantById(id: string): Promise<TenantRecord | null> {
    const rows = await this.#db
      .select()
      .from(tenants)
      .where(eq(tenants.id, id))
      .limit(1);
    return rows[0] ?? null;
  }

  async findTenantByCode(code: string): Promise<TenantRecord | null> {
    const rows = await this.#db
      .select()
      .from(tenants)
      .where(eq(tenants.code, code))
      .limit(1);
    return rows[0] ?? null;
  }

  async listActiveTenants(): Promise<TenantRef[]> {
    const rows = await this.#db
      .select({
        id: tenants.id,
        code: tenants.code,
        name: tenants.name,
        status: tenants.status,
      })
      .from(tenants)
      .where(eq(tenants.status, "active"))
      .orderBy(asc(tenants.createdAt), asc(tenants.id));
    return rows;
  }

  async listTenants(
    filter: TenantListFilter,
  ): Promise<PaginatedResult<TenantItem>> {
    const conditions: SQL[] = [];
    if (filter.code) {
      conditions.push(ilike(tenants.code, `%${escapeLike(filter.code)}%`));
    }
    if (filter.name) {
      conditions.push(ilike(tenants.name, `%${escapeLike(filter.name)}%`));
    }
    if (filter.status) {
      conditions.push(eq(tenants.status, filter.status));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const offset = (filter.page - 1) * filter.pageSize;

    const [countRows, pageTenants] = await Promise.all([
      this.#db.select({ total: count() }).from(tenants).where(whereClause),
      this.#db
        .select()
        .from(tenants)
        .where(whereClause)
        .orderBy(asc(tenants.createdAt), asc(tenants.id))
        .limit(filter.pageSize)
        .offset(offset),
    ]);

    const total = Number(countRows[0]?.total ?? 0);
    if (pageTenants.length === 0) {
      return {
        items: [],
        total,
        page: filter.page,
        pageSize: filter.pageSize,
      };
    }

    const tenantIds = pageTenants.map((t) => t.id);
    const memberLinks = await this.#db
      .select({ tenantId: tenantMembers.tenantId })
      .from(tenantMembers)
      .innerJoin(users, eq(tenantMembers.userId, users.id))
      .where(
        and(
          inArray(tenantMembers.tenantId, tenantIds),
          ne(users.username, SYSTEM_ADMIN_USERNAME),
        ),
      );

    const countByTenant = new Map<string, number>();
    for (const link of memberLinks) {
      countByTenant.set(
        link.tenantId,
        (countByTenant.get(link.tenantId) ?? 0) + 1,
      );
    }

    return {
      items: pageTenants.map((tenant) =>
        toTenantItem(tenant, countByTenant.get(tenant.id) ?? 0),
      ),
      total,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async createTenant(input: {
    code: string;
    name: string;
    description: string;
  }): Promise<TenantItem> {
    const inserted = await this.#db
      .insert(tenants)
      .values({
        code: input.code,
        name: input.name,
        description: input.description,
        status: "active",
      })
      .returning();
    const created = inserted[0];
    if (!created) {
      throw new Error("Failed to insert tenant");
    }
    return toTenantItem(created, 0);
  }

  async updateTenant(
    id: string,
    patch: {
      name?: string;
      description?: string;
      status?: TenantStatus;
    },
  ): Promise<TenantItem | null> {
    const updates: Partial<typeof tenants.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (patch.name !== undefined) updates.name = patch.name;
    if (patch.description !== undefined)
      updates.description = patch.description;
    if (patch.status !== undefined) updates.status = patch.status;

    const updated = await this.#db
      .update(tenants)
      .set(updates)
      .where(eq(tenants.id, id))
      .returning();
    const row = updated[0];
    if (!row) return null;

    if (patch.status === "disabled") {
      await this.#db
        .update(sessions)
        .set({ tenantId: null })
        .where(eq(sessions.tenantId, id));
    }

    const countRows = await this.#db
      .select({ total: count() })
      .from(tenantMembers)
      .innerJoin(users, eq(tenantMembers.userId, users.id))
      .where(
        and(
          eq(tenantMembers.tenantId, id),
          ne(users.username, SYSTEM_ADMIN_USERNAME),
        ),
      );
    return toTenantItem(row, Number(countRows[0]?.total ?? 0));
  }

  async addTenantMember(tenantId: string, userId: string): Promise<void> {
    await this.#db
      .insert(tenantMembers)
      .values({ tenantId, userId })
      .onConflictDoNothing({
        target: [tenantMembers.tenantId, tenantMembers.userId],
      });
  }

  async removeTenantMember(tenantId: string, userId: string): Promise<boolean> {
    return this.#db.transaction(async (tx) => {
      const deleted = await tx
        .delete(tenantMembers)
        .where(
          and(
            eq(tenantMembers.tenantId, tenantId),
            eq(tenantMembers.userId, userId),
          ),
        )
        .returning({ userId: tenantMembers.userId });

      if (deleted.length === 0) {
        return false;
      }

      const tenantRoleRows = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(eq(roles.tenantId, tenantId));
      const tenantRoleIds = tenantRoleRows.map((r) => r.id);
      if (tenantRoleIds.length > 0) {
        await tx
          .delete(userRoles)
          .where(
            and(
              eq(userRoles.userId, userId),
              inArray(userRoles.roleId, tenantRoleIds),
            ),
          );
      }

      await tx
        .update(sessions)
        .set({ tenantId: null })
        .where(
          and(eq(sessions.userId, userId), eq(sessions.tenantId, tenantId)),
        );

      return true;
    });
  }

  async isTenantMember(tenantId: string, userId: string): Promise<boolean> {
    const rows = await this.#db
      .select({ userId: tenantMembers.userId })
      .from(tenantMembers)
      .where(
        and(
          eq(tenantMembers.tenantId, tenantId),
          eq(tenantMembers.userId, userId),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async listUserActiveTenants(userId: string): Promise<TenantRef[]> {
    return this.#db
      .select({
        id: tenants.id,
        code: tenants.code,
        name: tenants.name,
        status: tenants.status,
      })
      .from(tenantMembers)
      .innerJoin(tenants, eq(tenantMembers.tenantId, tenants.id))
      .where(
        and(eq(tenantMembers.userId, userId), eq(tenants.status, "active")),
      )
      .orderBy(asc(tenants.createdAt), asc(tenants.id));
  }

  async listTenantMembers(tenantId: string): Promise<TenantMemberItem[]> {
    const rows = await this.#db
      .select(TENANT_MEMBER_COLUMNS)
      .from(tenantMembers)
      .innerJoin(users, eq(tenantMembers.userId, users.id))
      .where(eq(tenantMembers.tenantId, tenantId))
      .orderBy(asc(tenantMembers.createdAt), asc(users.username));

    const rolesByUser = await this.#loadRolesByUsers(
      tenantId,
      rows.map((r) => r.userId),
    );

    return rows.map((row) =>
      toTenantMemberItem(row, rolesByUser.get(row.userId) ?? []),
    );
  }

  async listTenantMembersPage(
    filter: MemberListFilter,
  ): Promise<PaginatedResult<TenantMemberItem>> {
    const conditions: SQL[] = [eq(tenantMembers.tenantId, filter.tenantId)];
    if (filter.excludeUsername) {
      conditions.push(ne(users.username, filter.excludeUsername));
    }
    if (filter.username) {
      conditions.push(
        ilike(users.username, `%${escapeLike(filter.username)}%`),
      );
    }
    if (filter.nickName) {
      conditions.push(
        ilike(users.nickName, `%${escapeLike(filter.nickName)}%`),
      );
    }
    if (filter.status) {
      conditions.push(eq(users.status, filter.status));
    }

    const whereClause = and(...conditions);
    const offset = (filter.page - 1) * filter.pageSize;

    const [countRows, pageRows] = await Promise.all([
      this.#db
        .select({ total: count() })
        .from(tenantMembers)
        .innerJoin(users, eq(tenantMembers.userId, users.id))
        .where(whereClause),
      this.#db
        .select(TENANT_MEMBER_COLUMNS)
        .from(tenantMembers)
        .innerJoin(users, eq(tenantMembers.userId, users.id))
        .where(whereClause)
        .orderBy(asc(tenantMembers.createdAt), asc(users.username))
        .limit(filter.pageSize)
        .offset(offset),
    ]);

    const total = Number(countRows[0]?.total ?? 0);
    if (pageRows.length === 0) {
      return {
        items: [],
        total,
        page: filter.page,
        pageSize: filter.pageSize,
      };
    }

    const rolesByUser = await this.#loadRolesByUsers(
      filter.tenantId,
      pageRows.map((r) => r.userId),
    );

    return {
      items: pageRows.map((row) =>
        toTenantMemberItem(row, rolesByUser.get(row.userId) ?? []),
      ),
      total,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async findTenantMemberByUserId(
    tenantId: string,
    userId: string,
  ): Promise<TenantMemberItem | null> {
    const rows = await this.#db
      .select(TENANT_MEMBER_COLUMNS)
      .from(tenantMembers)
      .innerJoin(users, eq(tenantMembers.userId, users.id))
      .where(
        and(
          eq(tenantMembers.tenantId, tenantId),
          eq(tenantMembers.userId, userId),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    const { roles: assignedRoles } = await this.getUserRolesAndPermissions(
      userId,
      tenantId,
    );
    return toTenantMemberItem(row, assignedRoles);
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    const rows = await this.#db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return rows[0] ?? null;
  }

  async findAdminUserById(id: string): Promise<AdminUserItem | null> {
    const user = await this.findUserById(id);
    if (!user) return null;
    return toAdminUserItem(user);
  }

  async findUserByUsername(username: string): Promise<UserRecord | null> {
    const rows = await this.#db
      .select()
      .from(users)
      .where(eq(users.username, username))
      .limit(1);
    return rows[0] ?? null;
  }

  async listUserOptions(
    query?: string,
    excludeUsername?: string,
    limit = 50,
  ): Promise<UserOptionItem[]> {
    const conditions: SQL[] = [eq(users.status, "active")];
    if (excludeUsername) {
      conditions.push(ne(users.username, excludeUsername));
    }
    const term = query?.trim();
    if (term) {
      const pattern = `%${escapeLike(term)}%`;
      const match = or(
        ilike(users.username, pattern),
        ilike(users.nickName, pattern),
      );
      if (match) conditions.push(match);
    }
    const rows = await this.#db
      .select({
        id: users.id,
        username: users.username,
        nickName: users.nickName,
        email: users.email,
        avatar: users.avatar,
      })
      .from(users)
      .where(and(...conditions))
      .orderBy(asc(users.username))
      .limit(limit);

    return rows.map((row) => ({
      id: row.id,
      username: row.username,
      nickName: row.nickName,
      email: row.email,
      avatar: row.avatar ? `/api/files/${row.avatar}` : "",
    }));
  }

  async createUser(input: CreateUserRecordInput): Promise<UserRecord> {
    const inserted = await this.#db
      .insert(users)
      .values({
        username: input.username,
        nickName: input.nickName,
        email: input.email,
        avatar: input.avatar,
        passwordHash: input.passwordHash,
        status: input.status,
        resetPassword: input.resetPassword,
      })
      .returning();

    const created = inserted[0];
    if (!created) {
      throw new Error("Failed to insert user");
    }
    return created;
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
    const updates: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (patch.nickName !== undefined) {
      updates.nickName = patch.nickName;
    }
    if (patch.email !== undefined) {
      updates.email = patch.email;
    }
    if (patch.avatar !== undefined) {
      updates.avatar = patch.avatar;
    }
    if (patch.status !== undefined) {
      updates.status = patch.status;
    }

    const updated = await this.#db
      .update(users)
      .set(updates)
      .where(eq(users.id, id))
      .returning();
    return updated[0] ?? null;
  }

  async updateUserPassword(
    id: string,
    passwordHash: string,
    resetPassword: boolean,
  ): Promise<void> {
    await this.#db
      .update(users)
      .set({
        passwordHash,
        resetPassword,
        updatedAt: new Date(),
      })
      .where(eq(users.id, id));
  }

  async setUserRoles(
    userId: string,
    tenantId: string,
    roleIds: string[],
  ): Promise<void> {
    await this.#db.transaction(async (tx) => {
      const tenantRoleRows = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(eq(roles.tenantId, tenantId));
      const tenantRoleIds = tenantRoleRows.map((r) => r.id);
      if (tenantRoleIds.length > 0) {
        await tx
          .delete(userRoles)
          .where(
            and(
              eq(userRoles.userId, userId),
              inArray(userRoles.roleId, tenantRoleIds),
            ),
          );
      }
      if (roleIds.length > 0) {
        await tx.insert(userRoles).values(
          roleIds.map((roleId) => ({
            userId,
            roleId,
          })),
        );
      }
      await tx
        .update(users)
        .set({ updatedAt: new Date() })
        .where(eq(users.id, userId));
    });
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

    const assignedRoles = await this.#db
      .select({ id: roles.id, code: roles.code })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(and(eq(userRoles.userId, userId), eq(roles.tenantId, tenantId)))
      .orderBy(asc(roles.code));

    if (assignedRoles.length === 0) {
      return { roles: [], permissions: [] };
    }

    const roleIds = assignedRoles.map((r) => r.id);
    const permRows = await this.#db
      .select({ permissionCode: rolePermissions.permissionCode })
      .from(rolePermissions)
      .where(inArray(rolePermissions.roleId, roleIds));

    const uniquePerms = Array.from(
      new Set(permRows.map((row) => row.permissionCode as PermissionCode)),
    ).sort();

    return {
      roles: assignedRoles,
      permissions: uniquePerms,
    };
  }

  async listUsers(
    filter: UserListFilter,
  ): Promise<PaginatedResult<AdminUserItem>> {
    const conditions: SQL[] = [];
    if (filter.excludeUsername) {
      conditions.push(ne(users.username, filter.excludeUsername));
    }
    if (filter.username) {
      conditions.push(
        ilike(users.username, `%${escapeLike(filter.username)}%`),
      );
    }
    if (filter.nickName) {
      conditions.push(
        ilike(users.nickName, `%${escapeLike(filter.nickName)}%`),
      );
    }
    if (filter.status) {
      conditions.push(eq(users.status, filter.status));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const offset = (filter.page - 1) * filter.pageSize;

    const [countRows, pageUsers] = await Promise.all([
      this.#db.select({ total: count() }).from(users).where(whereClause),
      this.#db
        .select()
        .from(users)
        .where(whereClause)
        .orderBy(asc(users.createdAt), asc(users.id))
        .limit(filter.pageSize)
        .offset(offset),
    ]);

    const total = Number(countRows[0]?.total ?? 0);
    return {
      items: pageUsers.map(toAdminUserItem),
      total,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async #loadRolesByUsers(
    tenantId: string,
    userIds: string[],
  ): Promise<Map<string, RoleRef[]>> {
    const rolesByUser = new Map<string, RoleRef[]>();
    if (userIds.length === 0) return rolesByUser;

    const roleLinks = await this.#db
      .select({
        userId: userRoles.userId,
        roleId: roles.id,
        roleCode: roles.code,
      })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(
        and(inArray(userRoles.userId, userIds), eq(roles.tenantId, tenantId)),
      )
      .orderBy(asc(roles.code));

    for (const link of roleLinks) {
      const list = rolesByUser.get(link.userId) ?? [];
      list.push({ id: link.roleId, code: link.roleCode });
      rolesByUser.set(link.userId, list);
    }
    return rolesByUser;
  }

  async createSession(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
    tenantId: string | null,
  ): Promise<SessionRecord> {
    const inserted = await this.#db
      .insert(sessions)
      .values({ userId, tenantId, tokenHash, expiresAt })
      .returning();

    const created = inserted[0];
    if (!created) {
      throw new Error("Failed to insert session");
    }
    return created;
  }

  async findSessionByTokenHash(
    tokenHash: string,
  ): Promise<SessionRecord | null> {
    const rows = await this.#db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, tokenHash))
      .limit(1);
    return rows[0] ?? null;
  }

  async updateSessionTenant(
    sessionId: string,
    tenantId: string | null,
  ): Promise<void> {
    await this.#db
      .update(sessions)
      .set({ tenantId })
      .where(eq(sessions.id, sessionId));
  }

  async deleteSessionById(sessionId: string): Promise<void> {
    await this.#db.delete(sessions).where(eq(sessions.id, sessionId));
  }

  async deleteUserSessions(userId: string): Promise<void> {
    await this.#db.delete(sessions).where(eq(sessions.userId, userId));
  }

  async deleteUserSessionsExcept(
    userId: string,
    keepSessionId: string,
  ): Promise<void> {
    await this.#db
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), ne(sessions.id, keepSessionId)));
  }

  async deleteExpiredSessions(now = new Date()): Promise<number> {
    const deleted = await this.#db
      .delete(sessions)
      .where(lte(sessions.expiresAt, now))
      .returning({ id: sessions.id });
    return deleted.length;
  }

  async findRolesByIds(tenantId: string, ids: string[]): Promise<RoleRef[]> {
    if (ids.length === 0) return [];
    return this.#db
      .select({ id: roles.id, code: roles.code })
      .from(roles)
      .where(and(eq(roles.tenantId, tenantId), inArray(roles.id, ids)));
  }

  async findRoleByCode(
    tenantId: string,
    code: string,
  ): Promise<{ id: string; code: string } | null> {
    const rows = await this.#db
      .select({ id: roles.id, code: roles.code })
      .from(roles)
      .where(and(eq(roles.tenantId, tenantId), eq(roles.code, code)))
      .limit(1);
    return rows[0] ?? null;
  }

  async findRoleById(tenantId: string, id: string): Promise<RoleItem | null> {
    const rows = await this.#db
      .select()
      .from(roles)
      .where(and(eq(roles.tenantId, tenantId), eq(roles.id, id)))
      .limit(1);
    const role = rows[0];
    if (!role) return null;

    const [permRows, countRows] = await Promise.all([
      this.#db
        .select({ permissionCode: rolePermissions.permissionCode })
        .from(rolePermissions)
        .where(eq(rolePermissions.roleId, id)),
      this.#db
        .select({ total: count() })
        .from(userRoles)
        .where(eq(userRoles.roleId, id)),
    ]);

    return {
      id: role.id,
      code: role.code,
      description: role.description,
      permissions: permRows
        .map((row) => row.permissionCode as PermissionCode)
        .sort(),
      userCount: Number(countRows[0]?.total ?? 0),
      createdAt: role.createdAt.toISOString(),
      updatedAt: role.updatedAt.toISOString(),
    };
  }

  async listRoles(filter: RoleListFilter): Promise<PaginatedResult<RoleItem>> {
    const conditions: SQL[] = [eq(roles.tenantId, filter.tenantId)];
    if (filter.code) {
      conditions.push(ilike(roles.code, `%${escapeLike(filter.code)}%`));
    }
    const whereClause = and(...conditions);
    const offset = (filter.page - 1) * filter.pageSize;

    const [countRows, pageRoles] = await Promise.all([
      this.#db.select({ total: count() }).from(roles).where(whereClause),
      this.#db
        .select()
        .from(roles)
        .where(whereClause)
        .orderBy(asc(roles.createdAt), asc(roles.id))
        .limit(filter.pageSize)
        .offset(offset),
    ]);

    const total = Number(countRows[0]?.total ?? 0);
    if (pageRoles.length === 0) {
      return {
        items: [],
        total,
        page: filter.page,
        pageSize: filter.pageSize,
      };
    }

    const roleIds = pageRoles.map((role) => role.id);
    const [permLinks, userLinks] = await Promise.all([
      this.#db
        .select()
        .from(rolePermissions)
        .where(inArray(rolePermissions.roleId, roleIds)),
      this.#db
        .select({ roleId: userRoles.roleId })
        .from(userRoles)
        .where(inArray(userRoles.roleId, roleIds)),
    ]);

    const permsByRole = new Map<string, PermissionCode[]>();
    for (const link of permLinks) {
      const list = permsByRole.get(link.roleId) ?? [];
      list.push(link.permissionCode as PermissionCode);
      permsByRole.set(link.roleId, list);
    }

    const countByRole = new Map<string, number>();
    for (const link of userLinks) {
      countByRole.set(link.roleId, (countByRole.get(link.roleId) ?? 0) + 1);
    }

    return {
      items: pageRoles.map((role) => ({
        id: role.id,
        code: role.code,
        description: role.description,
        permissions: (permsByRole.get(role.id) ?? []).sort(),
        userCount: countByRole.get(role.id) ?? 0,
        createdAt: role.createdAt.toISOString(),
        updatedAt: role.updatedAt.toISOString(),
      })),
      total,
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
    const createdId = await this.#db.transaction(async (tx) => {
      const inserted = await tx
        .insert(roles)
        .values({
          tenantId: input.tenantId,
          code: input.code,
          description: input.description,
        })
        .returning();

      const created = inserted[0];
      if (!created) {
        throw new Error("Failed to insert role");
      }

      if (input.permissions.length > 0) {
        await tx.insert(rolePermissions).values(
          input.permissions.map((permissionCode) => ({
            roleId: created.id,
            permissionCode,
          })),
        );
      }

      return created.id;
    });

    const role = await this.findRoleById(input.tenantId, createdId);
    if (!role) {
      throw new Error("Created role not found");
    }
    return role;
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
    const updated = await this.#db.transaction(async (tx) => {
      const updates: Partial<typeof roles.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (patch.code !== undefined) {
        updates.code = patch.code;
      }
      if (patch.description !== undefined) {
        updates.description = patch.description;
      }

      const rows = await tx
        .update(roles)
        .set(updates)
        .where(and(eq(roles.tenantId, tenantId), eq(roles.id, id)))
        .returning();

      if (rows.length === 0) {
        return false;
      }

      if (patch.permissions !== undefined) {
        await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, id));
        if (patch.permissions.length > 0) {
          await tx.insert(rolePermissions).values(
            patch.permissions.map((permissionCode) => ({
              roleId: id,
              permissionCode,
            })),
          );
        }
      }

      return true;
    });

    if (!updated) return null;
    return this.findRoleById(tenantId, id);
  }

  async deleteRole(tenantId: string, id: string): Promise<boolean> {
    const deleted = await this.#db
      .delete(roles)
      .where(and(eq(roles.tenantId, tenantId), eq(roles.id, id)))
      .returning({ id: roles.id });
    return deleted.length > 0;
  }
}

const TENANT_MEMBER_COLUMNS = {
  userId: users.id,
  username: users.username,
  nickName: users.nickName,
  email: users.email,
  avatar: users.avatar,
  status: users.status,
  joinedAt: tenantMembers.createdAt,
};

interface TenantMemberRow {
  userId: string;
  username: string;
  nickName: string;
  email: string;
  avatar: string;
  status: UserStatus;
  joinedAt: Date;
}

function toTenantMemberItem(
  row: TenantMemberRow,
  assignedRoles: RoleRef[],
): TenantMemberItem {
  return {
    userId: row.userId,
    username: row.username,
    nickName: row.nickName,
    email: row.email,
    avatar: row.avatar ? `/api/files/${row.avatar}` : "",
    status: row.status,
    roles: assignedRoles,
    joinedAt: row.joinedAt.toISOString(),
  };
}

function toTenantItem(tenant: TenantRecord, memberCount: number): TenantItem {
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

function toAdminUserItem(user: UserRecord): AdminUserItem {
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
