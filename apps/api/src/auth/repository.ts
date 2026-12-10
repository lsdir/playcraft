import type {
  AdminUserItem,
  PaginatedResult,
  PermissionCode,
  RoleItem,
  RoleRef,
  UserStatus,
} from "@af/shared";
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
} from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { escapeLike } from "../db/query.ts";
import {
  permissions,
  rolePermissions,
  roles,
  sessions,
  userRoles,
  users,
} from "../db/schema.ts";

export interface PermissionRecord {
  code: PermissionCode;
  description: string;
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
  roleIds: string[];
}

export interface UserListFilter {
  readonly page: number;
  readonly pageSize: number;
  readonly username?: string;
  readonly nickName?: string;
  readonly status?: UserStatus;
  readonly excludeUsername?: string;
}

export interface RoleListFilter {
  readonly page: number;
  readonly pageSize: number;
  readonly code?: string;
}

export interface AuthRepository {
  upsertPermissions(items: readonly PermissionRecord[]): Promise<void>;
  listPermissions(): Promise<PermissionRecord[]>;

  findUserById(id: string): Promise<UserRecord | null>;
  findAdminUserById(id: string): Promise<AdminUserItem | null>;
  findUserByUsername(username: string): Promise<UserRecord | null>;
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
  setUserRoles(userId: string, roleIds: string[]): Promise<void>;
  getUserRolesAndPermissions(userId: string): Promise<{
    roles: RoleRef[];
    permissions: PermissionCode[];
  }>;
  listUsers(filter: UserListFilter): Promise<PaginatedResult<AdminUserItem>>;

  createSession(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
  ): Promise<SessionRecord>;
  findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  deleteSessionById(sessionId: string): Promise<void>;
  deleteUserSessions(userId: string): Promise<void>;
  deleteUserSessionsExcept(
    userId: string,
    keepSessionId: string,
  ): Promise<void>;
  deleteExpiredSessions(now?: Date): Promise<number>;

  findRolesByIds(ids: string[]): Promise<RoleRef[]>;
  findRoleByCode(code: string): Promise<{ id: string; code: string } | null>;
  findRoleById(id: string): Promise<RoleItem | null>;
  listRoles(filter: RoleListFilter): Promise<PaginatedResult<RoleItem>>;
  createRole(input: {
    code: string;
    description: string;
    permissions: PermissionCode[];
  }): Promise<RoleItem>;
  updateRole(
    id: string,
    patch: {
      code?: string;
      description?: string;
      permissions?: PermissionCode[];
    },
  ): Promise<RoleItem | null>;
  deleteRole(id: string): Promise<boolean>;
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
    const { roles: assignedRoles } = await this.getUserRolesAndPermissions(id);
    return toAdminUserItem(user, assignedRoles);
  }

  async findUserByUsername(username: string): Promise<UserRecord | null> {
    const rows = await this.#db
      .select()
      .from(users)
      .where(eq(users.username, username))
      .limit(1);
    return rows[0] ?? null;
  }

  async createUser(input: CreateUserRecordInput): Promise<UserRecord> {
    return this.#db.transaction(async (tx) => {
      const inserted = await tx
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

      if (input.roleIds.length > 0) {
        await tx.insert(userRoles).values(
          input.roleIds.map((roleId) => ({
            userId: created.id,
            roleId,
          })),
        );
      }

      return created;
    });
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

  async setUserRoles(userId: string, roleIds: string[]): Promise<void> {
    await this.#db.transaction(async (tx) => {
      await tx.delete(userRoles).where(eq(userRoles.userId, userId));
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

  async getUserRolesAndPermissions(userId: string): Promise<{
    roles: RoleRef[];
    permissions: PermissionCode[];
  }> {
    const assignedRoles = await this.#db
      .select({ id: roles.id, code: roles.code })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(eq(userRoles.userId, userId))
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
    if (pageUsers.length === 0) {
      return {
        items: [],
        total,
        page: filter.page,
        pageSize: filter.pageSize,
      };
    }

    const userIds = pageUsers.map((user) => user.id);
    const roleLinks = await this.#db
      .select({
        userId: userRoles.userId,
        roleId: roles.id,
        roleCode: roles.code,
      })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(inArray(userRoles.userId, userIds))
      .orderBy(asc(roles.code));

    const rolesByUser = new Map<string, RoleRef[]>();
    for (const link of roleLinks) {
      const list = rolesByUser.get(link.userId) ?? [];
      list.push({ id: link.roleId, code: link.roleCode });
      rolesByUser.set(link.userId, list);
    }

    return {
      items: pageUsers.map((user) =>
        toAdminUserItem(user, rolesByUser.get(user.id) ?? []),
      ),
      total,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async createSession(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
  ): Promise<SessionRecord> {
    const inserted = await this.#db
      .insert(sessions)
      .values({ userId, tokenHash, expiresAt })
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

  async findRolesByIds(ids: string[]): Promise<RoleRef[]> {
    if (ids.length === 0) return [];
    return this.#db
      .select({ id: roles.id, code: roles.code })
      .from(roles)
      .where(inArray(roles.id, ids));
  }

  async findRoleByCode(
    code: string,
  ): Promise<{ id: string; code: string } | null> {
    const rows = await this.#db
      .select({ id: roles.id, code: roles.code })
      .from(roles)
      .where(eq(roles.code, code))
      .limit(1);
    return rows[0] ?? null;
  }

  async findRoleById(id: string): Promise<RoleItem | null> {
    const rows = await this.#db
      .select()
      .from(roles)
      .where(eq(roles.id, id))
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
    const whereClause = filter.code
      ? ilike(roles.code, `%${escapeLike(filter.code)}%`)
      : undefined;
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
    code: string;
    description: string;
    permissions: PermissionCode[];
  }): Promise<RoleItem> {
    const createdId = await this.#db.transaction(async (tx) => {
      const inserted = await tx
        .insert(roles)
        .values({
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

    const role = await this.findRoleById(createdId);
    if (!role) {
      throw new Error("Created role not found");
    }
    return role;
  }

  async updateRole(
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
        .where(eq(roles.id, id))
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
    return this.findRoleById(id);
  }

  async deleteRole(id: string): Promise<boolean> {
    const deleted = await this.#db
      .delete(roles)
      .where(eq(roles.id, id))
      .returning({ id: roles.id });
    return deleted.length > 0;
  }
}

function toAdminUserItem(
  user: UserRecord,
  assignedRoles: RoleRef[],
): AdminUserItem {
  return {
    id: user.id,
    username: user.username,
    nickName: user.nickName,
    email: user.email,
    avatar: user.avatar ? `/api/files/${user.avatar}` : "",
    status: user.status,
    resetPassword: user.resetPassword,
    roles: [...assignedRoles].sort((a, b) => a.code.localeCompare(b.code)),
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}
