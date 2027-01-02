import { randomUUID } from "node:crypto";
import type { AgentMessageMetadata, AgentMessageRole } from "@pc/shared";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { agentMessages, agentSummaries } from "../db/schema.ts";

export interface AgentMessageRecord {
  id: string;
  tenantId: string;
  targetType: string;
  targetId: string;
  scope: string;
  role: AgentMessageRole;
  content: string;
  metadata: AgentMessageMetadata | null;
  createdBy: string;
  createdAt: Date;
}

export interface AppendAgentMessageInput {
  readonly tenantId: string;
  readonly targetType: string;
  readonly targetId: string;
  readonly scope: string;
  readonly role: AgentMessageRole;
  readonly content: string;
  readonly metadata?: AgentMessageMetadata | null;
  readonly createdBy: string;
}

export interface AgentSummaryRecord {
  tenantId: string;
  targetType: string;
  targetId: string;
  scope: string;
  summary: string;
  coveredUntilId: string;
  updatedAt: Date;
}

export interface UpsertAgentSummaryInput {
  readonly tenantId: string;
  readonly targetType: string;
  readonly targetId: string;
  readonly scope: string;
  readonly summary: string;
  readonly coveredUntilId: string;
}

export interface AgentScopeSummary {
  scope: string;
  title: string;
  messageCount: number;
  updatedAt: Date;
}

export interface AgentMessageRepository {
  listMessages(
    tenantId: string,
    targetType: string,
    targetId: string,
    scope: string,
  ): Promise<AgentMessageRecord[]>;
  listScopes(
    tenantId: string,
    targetType: string,
    targetId: string,
  ): Promise<AgentScopeSummary[]>;
  appendMessage(input: AppendAgentMessageInput): Promise<AgentMessageRecord>;
  clearMessages(
    tenantId: string,
    targetType: string,
    targetId: string,
    scope: string,
  ): Promise<void>;
  deleteByTarget(
    tenantId: string,
    targetType: string,
    targetId: string,
  ): Promise<void>;
  getSummary(
    tenantId: string,
    targetType: string,
    targetId: string,
    scope: string,
  ): Promise<AgentSummaryRecord | null>;
  upsertSummary(input: UpsertAgentSummaryInput): Promise<AgentSummaryRecord>;
}

function summarizeScopes(
  rows: readonly {
    scope: string;
    role: AgentMessageRole;
    content: string;
    createdAt: Date;
  }[],
): AgentScopeSummary[] {
  const map = new Map<string, AgentScopeSummary>();
  for (const row of rows) {
    const existing = map.get(row.scope);
    const trimmed = row.role === "user" ? row.content.trim() : "";
    const snippet = trimmed ? trimmed.slice(0, 32) : "";
    if (!existing) {
      map.set(row.scope, {
        scope: row.scope,
        title: snippet,
        messageCount: 1,
        updatedAt: row.createdAt,
      });
    } else {
      existing.messageCount += 1;
      if (!existing.title && snippet) {
        existing.title = snippet;
      }
      if (row.createdAt.getTime() > existing.updatedAt.getTime()) {
        existing.updatedAt = row.createdAt;
      }
    }
  }
  return [...map.values()].sort(
    (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime(),
  );
}

export class PgAgentMessageRepository implements AgentMessageRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async listMessages(
    tenantId: string,
    targetType: string,
    targetId: string,
    scope: string,
  ): Promise<AgentMessageRecord[]> {
    return this.#db
      .select()
      .from(agentMessages)
      .where(
        and(
          eq(agentMessages.tenantId, tenantId),
          eq(agentMessages.targetType, targetType),
          eq(agentMessages.targetId, targetId),
          eq(agentMessages.scope, scope),
        ),
      )
      .orderBy(asc(agentMessages.createdAt));
  }

  async listScopes(
    tenantId: string,
    targetType: string,
    targetId: string,
  ): Promise<AgentScopeSummary[]> {
    const rows = await this.#db
      .select({
        scope: agentMessages.scope,
        title: sql<string>`coalesce((array_agg(left(btrim(${agentMessages.content}), 32) order by ${agentMessages.createdAt} asc) filter (where ${agentMessages.role} = 'user' and btrim(${agentMessages.content}) <> ''))[1], '')`,
        messageCount: sql<number>`count(*)::int`,
        updatedAt: sql<Date>`max(${agentMessages.createdAt})`,
      })
      .from(agentMessages)
      .where(
        and(
          eq(agentMessages.tenantId, tenantId),
          eq(agentMessages.targetType, targetType),
          eq(agentMessages.targetId, targetId),
        ),
      )
      .groupBy(agentMessages.scope)
      .orderBy(desc(sql`max(${agentMessages.createdAt})`))
      .limit(100);
    return rows.map((row) => ({
      scope: row.scope,
      title: row.title ?? "",
      messageCount: Number(row.messageCount ?? 0),
      updatedAt:
        row.updatedAt instanceof Date ? row.updatedAt : new Date(row.updatedAt),
    }));
  }

  async appendMessage(
    input: AppendAgentMessageInput,
  ): Promise<AgentMessageRecord> {
    const [row] = await this.#db
      .insert(agentMessages)
      .values({
        tenantId: input.tenantId,
        targetType: input.targetType,
        targetId: input.targetId,
        scope: input.scope,
        role: input.role,
        content: input.content,
        metadata: input.metadata ?? null,
        createdBy: input.createdBy,
      })
      .returning();
    if (!row) throw new Error("Failed to insert agent message");
    return row;
  }

  async clearMessages(
    tenantId: string,
    targetType: string,
    targetId: string,
    scope: string,
  ): Promise<void> {
    await this.#db
      .delete(agentMessages)
      .where(
        and(
          eq(agentMessages.tenantId, tenantId),
          eq(agentMessages.targetType, targetType),
          eq(agentMessages.targetId, targetId),
          eq(agentMessages.scope, scope),
        ),
      );
    await this.#db
      .delete(agentSummaries)
      .where(
        and(
          eq(agentSummaries.tenantId, tenantId),
          eq(agentSummaries.targetType, targetType),
          eq(agentSummaries.targetId, targetId),
          eq(agentSummaries.scope, scope),
        ),
      );
  }

  async deleteByTarget(
    tenantId: string,
    targetType: string,
    targetId: string,
  ): Promise<void> {
    await this.#db
      .delete(agentMessages)
      .where(
        and(
          eq(agentMessages.tenantId, tenantId),
          eq(agentMessages.targetType, targetType),
          eq(agentMessages.targetId, targetId),
        ),
      );
    await this.#db
      .delete(agentSummaries)
      .where(
        and(
          eq(agentSummaries.tenantId, tenantId),
          eq(agentSummaries.targetType, targetType),
          eq(agentSummaries.targetId, targetId),
        ),
      );
  }

  async getSummary(
    tenantId: string,
    targetType: string,
    targetId: string,
    scope: string,
  ): Promise<AgentSummaryRecord | null> {
    const [row] = await this.#db
      .select()
      .from(agentSummaries)
      .where(
        and(
          eq(agentSummaries.tenantId, tenantId),
          eq(agentSummaries.targetType, targetType),
          eq(agentSummaries.targetId, targetId),
          eq(agentSummaries.scope, scope),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async upsertSummary(
    input: UpsertAgentSummaryInput,
  ): Promise<AgentSummaryRecord> {
    const now = new Date();
    const [row] = await this.#db
      .insert(agentSummaries)
      .values({
        tenantId: input.tenantId,
        targetType: input.targetType,
        targetId: input.targetId,
        scope: input.scope,
        summary: input.summary,
        coveredUntilId: input.coveredUntilId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          agentSummaries.tenantId,
          agentSummaries.targetType,
          agentSummaries.targetId,
          agentSummaries.scope,
        ],
        set: {
          summary: input.summary,
          coveredUntilId: input.coveredUntilId,
          updatedAt: now,
        },
      })
      .returning();
    if (!row) throw new Error("Failed to upsert agent summary");
    return row;
  }
}

export class InMemoryAgentMessageRepository implements AgentMessageRepository {
  readonly #messages = new Map<string, AgentMessageRecord[]>();
  readonly #summaries = new Map<string, AgentSummaryRecord>();

  #key(tenantId: string, targetType: string, targetId: string, scope: string) {
    return `${tenantId}:${targetType}:${targetId}:${scope}`;
  }

  async listMessages(
    tenantId: string,
    targetType: string,
    targetId: string,
    scope: string,
  ): Promise<AgentMessageRecord[]> {
    return [
      ...(this.#messages.get(
        this.#key(tenantId, targetType, targetId, scope),
      ) ?? []),
    ];
  }

  async listScopes(
    tenantId: string,
    targetType: string,
    targetId: string,
  ): Promise<AgentScopeSummary[]> {
    const prefix = `${tenantId}:${targetType}:${targetId}:`;
    const collected: Array<{
      scope: string;
      role: AgentMessageRole;
      content: string;
      createdAt: Date;
    }> = [];
    for (const [key, list] of this.#messages.entries()) {
      if (!key.startsWith(prefix)) continue;
      for (const row of list) {
        collected.push({
          scope: row.scope,
          role: row.role,
          content: row.content,
          createdAt: row.createdAt,
        });
      }
    }
    collected.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return summarizeScopes(collected);
  }

  async appendMessage(
    input: AppendAgentMessageInput,
  ): Promise<AgentMessageRecord> {
    const key = this.#key(
      input.tenantId,
      input.targetType,
      input.targetId,
      input.scope,
    );
    const list = this.#messages.get(key) ?? [];
    const record: AgentMessageRecord = {
      id: randomUUID(),
      tenantId: input.tenantId,
      targetType: input.targetType,
      targetId: input.targetId,
      scope: input.scope,
      role: input.role,
      content: input.content,
      metadata: input.metadata ?? null,
      createdBy: input.createdBy,
      createdAt: new Date(),
    };
    list.push(record);
    this.#messages.set(key, list);
    return record;
  }

  async clearMessages(
    tenantId: string,
    targetType: string,
    targetId: string,
    scope: string,
  ): Promise<void> {
    const key = this.#key(tenantId, targetType, targetId, scope);
    this.#messages.delete(key);
    this.#summaries.delete(key);
  }

  async deleteByTarget(
    tenantId: string,
    targetType: string,
    targetId: string,
  ): Promise<void> {
    const prefix = `${tenantId}:${targetType}:${targetId}:`;
    for (const key of this.#messages.keys()) {
      if (key.startsWith(prefix)) this.#messages.delete(key);
    }
    for (const key of this.#summaries.keys()) {
      if (key.startsWith(prefix)) this.#summaries.delete(key);
    }
  }

  async getSummary(
    tenantId: string,
    targetType: string,
    targetId: string,
    scope: string,
  ): Promise<AgentSummaryRecord | null> {
    return (
      this.#summaries.get(this.#key(tenantId, targetType, targetId, scope)) ??
      null
    );
  }

  async upsertSummary(
    input: UpsertAgentSummaryInput,
  ): Promise<AgentSummaryRecord> {
    const key = this.#key(
      input.tenantId,
      input.targetType,
      input.targetId,
      input.scope,
    );
    const record: AgentSummaryRecord = {
      tenantId: input.tenantId,
      targetType: input.targetType,
      targetId: input.targetId,
      scope: input.scope,
      summary: input.summary,
      coveredUntilId: input.coveredUntilId,
      updatedAt: new Date(),
    };
    this.#summaries.set(key, record);
    return record;
  }
}
