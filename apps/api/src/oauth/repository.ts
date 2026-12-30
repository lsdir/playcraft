import { randomUUID } from "node:crypto";
import type { OAuthTokenSessionItem, PermissionCode } from "@pc/shared";
import { and, desc, eq, gt, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { oauthTokens, tenants } from "../db/schema.ts";

export interface OAuthTokenRecord {
  readonly id: string;
  readonly clientId: string;
  readonly userId: string;
  readonly tenantId: string;
  readonly permissions: PermissionCode[];
  readonly accessTokenHash: string;
  readonly refreshTokenHash: string;
  readonly accessExpiresAt: Date;
  readonly refreshExpiresAt: Date;
  readonly deviceLabel: string;
  readonly lastUsedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly createdAt: Date;
}

export interface CreateOAuthTokenInput {
  readonly clientId: string;
  readonly userId: string;
  readonly tenantId: string;
  readonly permissions: PermissionCode[];
  readonly accessTokenHash: string;
  readonly refreshTokenHash: string;
  readonly accessExpiresAt: Date;
  readonly refreshExpiresAt: Date;
  readonly deviceLabel: string;
}

export interface RotateOAuthTokenInput {
  readonly id: string;
  readonly previousRefreshTokenHash: string;
  readonly nextAccessTokenHash: string;
  readonly nextRefreshTokenHash: string;
  readonly nextAccessExpiresAt: Date;
  readonly nextRefreshExpiresAt: Date;
  readonly now: Date;
}

export interface OAuthTokenRepository {
  create(input: CreateOAuthTokenInput): Promise<OAuthTokenRecord>;
  findActiveByAccessHash(
    accessTokenHash: string,
    now: Date,
  ): Promise<OAuthTokenRecord | null>;
  findActiveByRefreshHash(
    refreshTokenHash: string,
    now: Date,
  ): Promise<OAuthTokenRecord | null>;
  rotateTokens(input: RotateOAuthTokenInput): Promise<OAuthTokenRecord | null>;
  touchLastUsed(id: string, at: Date): Promise<void>;
  listActiveByUser(userId: string, now: Date): Promise<OAuthTokenSessionItem[]>;
  revokeByIdForUser(userId: string, id: string, at: Date): Promise<boolean>;
  revokeByTokenHash(tokenHash: string, at: Date): Promise<boolean>;
  revokeAllByUser(userId: string, at: Date): Promise<number>;
  deleteExpiredOrRevoked(now: Date, revokedCutoff: Date): Promise<number>;
}

function toRecord(row: typeof oauthTokens.$inferSelect): OAuthTokenRecord {
  return {
    id: row.id,
    clientId: row.clientId,
    userId: row.userId,
    tenantId: row.tenantId,
    permissions: [...(row.permissions ?? [])],
    accessTokenHash: row.accessTokenHash,
    refreshTokenHash: row.refreshTokenHash,
    accessExpiresAt: row.accessExpiresAt,
    refreshExpiresAt: row.refreshExpiresAt,
    deviceLabel: row.deviceLabel,
    lastUsedAt: row.lastUsedAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
  };
}

export class DrizzleOAuthTokenRepository implements OAuthTokenRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async create(input: CreateOAuthTokenInput): Promise<OAuthTokenRecord> {
    const [row] = await this.#db
      .insert(oauthTokens)
      .values({
        clientId: input.clientId,
        userId: input.userId,
        tenantId: input.tenantId,
        permissions: input.permissions,
        accessTokenHash: input.accessTokenHash,
        refreshTokenHash: input.refreshTokenHash,
        accessExpiresAt: input.accessExpiresAt,
        refreshExpiresAt: input.refreshExpiresAt,
        deviceLabel: input.deviceLabel,
      })
      .returning();
    if (!row) {
      throw new Error("Failed to insert oauth_tokens record");
    }
    return toRecord(row);
  }

  async findActiveByAccessHash(
    accessTokenHash: string,
    now: Date,
  ): Promise<OAuthTokenRecord | null> {
    const [row] = await this.#db
      .select()
      .from(oauthTokens)
      .where(
        and(
          eq(oauthTokens.accessTokenHash, accessTokenHash),
          isNull(oauthTokens.revokedAt),
          gt(oauthTokens.accessExpiresAt, now),
        ),
      )
      .limit(1);
    return row ? toRecord(row) : null;
  }

  async findActiveByRefreshHash(
    refreshTokenHash: string,
    now: Date,
  ): Promise<OAuthTokenRecord | null> {
    const [row] = await this.#db
      .select()
      .from(oauthTokens)
      .where(
        and(
          eq(oauthTokens.refreshTokenHash, refreshTokenHash),
          isNull(oauthTokens.revokedAt),
          gt(oauthTokens.refreshExpiresAt, now),
        ),
      )
      .limit(1);
    return row ? toRecord(row) : null;
  }

  async rotateTokens(
    input: RotateOAuthTokenInput,
  ): Promise<OAuthTokenRecord | null> {
    const [row] = await this.#db
      .update(oauthTokens)
      .set({
        accessTokenHash: input.nextAccessTokenHash,
        refreshTokenHash: input.nextRefreshTokenHash,
        accessExpiresAt: input.nextAccessExpiresAt,
        refreshExpiresAt: input.nextRefreshExpiresAt,
        lastUsedAt: input.now,
      })
      .where(
        and(
          eq(oauthTokens.id, input.id),
          eq(oauthTokens.refreshTokenHash, input.previousRefreshTokenHash),
          isNull(oauthTokens.revokedAt),
          gt(oauthTokens.refreshExpiresAt, input.now),
        ),
      )
      .returning();
    return row ? toRecord(row) : null;
  }

  async touchLastUsed(id: string, at: Date): Promise<void> {
    await this.#db
      .update(oauthTokens)
      .set({ lastUsedAt: at })
      .where(and(eq(oauthTokens.id, id), isNull(oauthTokens.revokedAt)));
  }

  async listActiveByUser(
    userId: string,
    now: Date,
  ): Promise<OAuthTokenSessionItem[]> {
    const rows = await this.#db
      .select({
        id: oauthTokens.id,
        clientId: oauthTokens.clientId,
        tenantId: oauthTokens.tenantId,
        tenantCode: tenants.code,
        tenantName: tenants.name,
        permissions: oauthTokens.permissions,
        deviceLabel: oauthTokens.deviceLabel,
        lastUsedAt: oauthTokens.lastUsedAt,
        accessExpiresAt: oauthTokens.accessExpiresAt,
        refreshExpiresAt: oauthTokens.refreshExpiresAt,
        createdAt: oauthTokens.createdAt,
      })
      .from(oauthTokens)
      .innerJoin(tenants, eq(oauthTokens.tenantId, tenants.id))
      .where(
        and(
          eq(oauthTokens.userId, userId),
          isNull(oauthTokens.revokedAt),
          gt(oauthTokens.refreshExpiresAt, now),
        ),
      )
      .orderBy(desc(oauthTokens.createdAt));

    return rows.map((row) => ({
      id: row.id,
      clientId: row.clientId,
      tenantId: row.tenantId,
      tenantCode: row.tenantCode,
      tenantName: row.tenantName,
      permissions: [...(row.permissions ?? [])],
      deviceLabel: row.deviceLabel,
      lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
      accessExpiresAt: row.accessExpiresAt.toISOString(),
      refreshExpiresAt: row.refreshExpiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async revokeByIdForUser(
    userId: string,
    id: string,
    at: Date,
  ): Promise<boolean> {
    const updated = await this.#db
      .update(oauthTokens)
      .set({ revokedAt: at })
      .where(
        and(
          eq(oauthTokens.id, id),
          eq(oauthTokens.userId, userId),
          isNull(oauthTokens.revokedAt),
        ),
      )
      .returning({ id: oauthTokens.id });
    return updated.length > 0;
  }

  async revokeByTokenHash(tokenHash: string, at: Date): Promise<boolean> {
    const updated = await this.#db
      .update(oauthTokens)
      .set({ revokedAt: at })
      .where(
        and(
          isNull(oauthTokens.revokedAt),
          or(
            eq(oauthTokens.accessTokenHash, tokenHash),
            eq(oauthTokens.refreshTokenHash, tokenHash),
          ),
        ),
      )
      .returning({ id: oauthTokens.id });
    return updated.length > 0;
  }

  async revokeAllByUser(userId: string, at: Date): Promise<number> {
    const updated = await this.#db
      .update(oauthTokens)
      .set({ revokedAt: at })
      .where(and(eq(oauthTokens.userId, userId), isNull(oauthTokens.revokedAt)))
      .returning({ id: oauthTokens.id });
    return updated.length;
  }

  async deleteExpiredOrRevoked(
    now: Date,
    revokedCutoff: Date,
  ): Promise<number> {
    const deleted = await this.#db
      .delete(oauthTokens)
      .where(
        or(
          lt(oauthTokens.refreshExpiresAt, now),
          and(
            isNotNull(oauthTokens.revokedAt),
            lt(oauthTokens.revokedAt, revokedCutoff),
          ),
        ),
      )
      .returning({ id: oauthTokens.id });
    return deleted.length;
  }
}

type TenantResolver = (
  tenantId: string,
) => { code: string; name: string } | undefined;

/** Test-only in-memory repository double. Never use in production. */
export class InMemoryOAuthTokenRepository implements OAuthTokenRepository {
  readonly #rows = new Map<string, OAuthTokenRecord>();
  readonly #resolveTenant?: TenantResolver;

  constructor(resolveTenant?: TenantResolver) {
    this.#resolveTenant = resolveTenant;
  }

  async create(input: CreateOAuthTokenInput): Promise<OAuthTokenRecord> {
    const record: OAuthTokenRecord = {
      id: randomUUID(),
      clientId: input.clientId,
      userId: input.userId,
      tenantId: input.tenantId,
      permissions: [...input.permissions],
      accessTokenHash: input.accessTokenHash,
      refreshTokenHash: input.refreshTokenHash,
      accessExpiresAt: input.accessExpiresAt,
      refreshExpiresAt: input.refreshExpiresAt,
      deviceLabel: input.deviceLabel,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: new Date(),
    };
    this.#rows.set(record.id, record);
    return record;
  }

  async findActiveByAccessHash(
    accessTokenHash: string,
    now: Date,
  ): Promise<OAuthTokenRecord | null> {
    for (const row of this.#rows.values()) {
      if (
        row.accessTokenHash === accessTokenHash &&
        row.revokedAt === null &&
        row.accessExpiresAt.getTime() > now.getTime()
      ) {
        return row;
      }
    }
    return null;
  }

  async findActiveByRefreshHash(
    refreshTokenHash: string,
    now: Date,
  ): Promise<OAuthTokenRecord | null> {
    for (const row of this.#rows.values()) {
      if (
        row.refreshTokenHash === refreshTokenHash &&
        row.revokedAt === null &&
        row.refreshExpiresAt.getTime() > now.getTime()
      ) {
        return row;
      }
    }
    return null;
  }

  async rotateTokens(
    input: RotateOAuthTokenInput,
  ): Promise<OAuthTokenRecord | null> {
    const existing = this.#rows.get(input.id);
    if (
      !existing ||
      existing.refreshTokenHash !== input.previousRefreshTokenHash ||
      existing.revokedAt !== null ||
      existing.refreshExpiresAt.getTime() <= input.now.getTime()
    ) {
      return null;
    }
    const updated: OAuthTokenRecord = {
      ...existing,
      accessTokenHash: input.nextAccessTokenHash,
      refreshTokenHash: input.nextRefreshTokenHash,
      accessExpiresAt: input.nextAccessExpiresAt,
      refreshExpiresAt: input.nextRefreshExpiresAt,
      lastUsedAt: input.now,
    };
    this.#rows.set(updated.id, updated);
    return updated;
  }

  async touchLastUsed(id: string, at: Date): Promise<void> {
    const existing = this.#rows.get(id);
    if (!existing || existing.revokedAt !== null) return;
    this.#rows.set(id, { ...existing, lastUsedAt: at });
  }

  async listActiveByUser(
    userId: string,
    now: Date,
  ): Promise<OAuthTokenSessionItem[]> {
    return [...this.#rows.values()]
      .filter(
        (row) =>
          row.userId === userId &&
          row.revokedAt === null &&
          row.refreshExpiresAt.getTime() > now.getTime(),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((row) => {
        const tenant = this.#resolveTenant?.(row.tenantId) ?? {
          code: row.tenantId,
          name: row.tenantId,
        };
        return {
          id: row.id,
          clientId: row.clientId,
          tenantId: row.tenantId,
          tenantCode: tenant.code,
          tenantName: tenant.name,
          permissions: [...row.permissions],
          deviceLabel: row.deviceLabel,
          lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
          accessExpiresAt: row.accessExpiresAt.toISOString(),
          refreshExpiresAt: row.refreshExpiresAt.toISOString(),
          createdAt: row.createdAt.toISOString(),
        };
      });
  }

  async revokeByIdForUser(
    userId: string,
    id: string,
    at: Date,
  ): Promise<boolean> {
    const existing = this.#rows.get(id);
    if (!existing || existing.userId !== userId || existing.revokedAt !== null)
      return false;
    this.#rows.set(id, { ...existing, revokedAt: at });
    return true;
  }

  async revokeByTokenHash(tokenHash: string, at: Date): Promise<boolean> {
    for (const row of this.#rows.values()) {
      if (
        row.revokedAt === null &&
        (row.accessTokenHash === tokenHash ||
          row.refreshTokenHash === tokenHash)
      ) {
        this.#rows.set(row.id, { ...row, revokedAt: at });
        return true;
      }
    }
    return false;
  }

  async revokeAllByUser(userId: string, at: Date): Promise<number> {
    let count = 0;
    for (const row of this.#rows.values()) {
      if (row.userId === userId && row.revokedAt === null) {
        this.#rows.set(row.id, { ...row, revokedAt: at });
        count += 1;
      }
    }
    return count;
  }

  async deleteExpiredOrRevoked(
    now: Date,
    revokedCutoff: Date,
  ): Promise<number> {
    let deleted = 0;
    for (const [id, row] of this.#rows.entries()) {
      const expired = row.refreshExpiresAt.getTime() < now.getTime();
      const oldRevoked =
        row.revokedAt !== null &&
        row.revokedAt.getTime() < revokedCutoff.getTime();
      if (expired || oldRevoked) {
        this.#rows.delete(id);
        deleted += 1;
      }
    }
    return deleted;
  }
}
