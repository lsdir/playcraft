import type {
  AgentBuildJobDetail,
  AgentBuildJobStatus,
  AgentBuildJobSummary,
  AgentBuildStage,
  AgentBuildTargetType,
  ClarifyRoundRecord,
  ModelRef,
} from "@pc/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { agentBuildJobs } from "../db/schema.ts";

export interface AgentBuildJobRecord {
  id: string;
  tenantId: string;
  targetType: AgentBuildTargetType;
  targetId: string;
  status: AgentBuildJobStatus;
  stages: AgentBuildStage[];
  clarifications: ClarifyRoundRecord[];
  model: ModelRef | null;
  errorMessage: string | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
}

export interface CreateAgentBuildJobInput {
  tenantId: string;
  targetType: AgentBuildTargetType;
  targetId: string;
  stages: AgentBuildStage[];
  clarifications: ClarifyRoundRecord[];
  model: ModelRef | null;
  createdBy: string;
}

export interface UpdateAgentBuildJobInput {
  status?: AgentBuildJobStatus;
  stages?: AgentBuildStage[];
  errorMessage?: string | null;
  finishedAt?: Date | null;
}

export interface AgentBuildJobRepository {
  create(input: CreateAgentBuildJobInput): Promise<AgentBuildJobRecord>;
  findById(tenantId: string, id: string): Promise<AgentBuildJobRecord | null>;
  listLatestByTargets(
    tenantId: string,
    targetType: AgentBuildTargetType,
    targetIds: string[],
  ): Promise<Map<string, AgentBuildJobRecord>>;
  update(
    tenantId: string,
    id: string,
    patch: UpdateAgentBuildJobInput,
  ): Promise<AgentBuildJobRecord | null>;
}

export function toAgentBuildJobSummary(
  record: AgentBuildJobRecord,
): AgentBuildJobSummary {
  return {
    id: record.id,
    targetType: record.targetType,
    targetId: record.targetId,
    status: record.status,
    errorMessage: record.errorMessage,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    finishedAt: record.finishedAt ? record.finishedAt.toISOString() : null,
  };
}

export function toAgentBuildJobDetail(
  record: AgentBuildJobRecord,
): AgentBuildJobDetail {
  return {
    ...toAgentBuildJobSummary(record),
    stages: record.stages,
    clarifications: record.clarifications,
    createdBy: record.createdBy,
  };
}

function toRecord(
  row: typeof agentBuildJobs.$inferSelect,
): AgentBuildJobRecord {
  return {
    id: row.id,
    tenantId: row.tenantId,
    targetType: row.targetType,
    targetId: row.targetId,
    status: row.status,
    stages: Array.isArray(row.stages) ? row.stages : [],
    clarifications: Array.isArray(row.clarifications) ? row.clarifications : [],
    model: row.model ?? null,
    errorMessage: row.errorMessage ?? null,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    finishedAt: row.finishedAt ?? null,
  };
}

export class DrizzleAgentBuildJobRepository implements AgentBuildJobRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async create(input: CreateAgentBuildJobInput): Promise<AgentBuildJobRecord> {
    const [row] = await this.#db
      .insert(agentBuildJobs)
      .values({
        tenantId: input.tenantId,
        targetType: input.targetType,
        targetId: input.targetId,
        status: "queued",
        stages: input.stages,
        clarifications: input.clarifications,
        model: input.model,
        errorMessage: null,
        createdBy: input.createdBy,
      })
      .returning();
    if (!row) {
      throw new Error("Failed to create agent build job");
    }
    return toRecord(row);
  }

  async findById(
    tenantId: string,
    id: string,
  ): Promise<AgentBuildJobRecord | null> {
    const [row] = await this.#db
      .select()
      .from(agentBuildJobs)
      .where(
        and(eq(agentBuildJobs.tenantId, tenantId), eq(agentBuildJobs.id, id)),
      )
      .limit(1);
    return row ? toRecord(row) : null;
  }

  async listLatestByTargets(
    tenantId: string,
    targetType: AgentBuildTargetType,
    targetIds: string[],
  ): Promise<Map<string, AgentBuildJobRecord>> {
    const result = new Map<string, AgentBuildJobRecord>();
    if (targetIds.length === 0) return result;
    const rows = await this.#db
      .selectDistinctOn([agentBuildJobs.targetId])
      .from(agentBuildJobs)
      .where(
        and(
          eq(agentBuildJobs.tenantId, tenantId),
          eq(agentBuildJobs.targetType, targetType),
          inArray(agentBuildJobs.targetId, targetIds),
        ),
      )
      .orderBy(agentBuildJobs.targetId, desc(agentBuildJobs.createdAt));
    for (const row of rows) {
      result.set(row.targetId, toRecord(row));
    }
    return result;
  }

  async update(
    tenantId: string,
    id: string,
    patch: UpdateAgentBuildJobInput,
  ): Promise<AgentBuildJobRecord | null> {
    const [row] = await this.#db
      .update(agentBuildJobs)
      .set({
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.stages !== undefined ? { stages: patch.stages } : {}),
        ...(patch.errorMessage !== undefined
          ? { errorMessage: patch.errorMessage }
          : {}),
        ...(patch.finishedAt !== undefined
          ? { finishedAt: patch.finishedAt }
          : {}),
        updatedAt: new Date(),
      })
      .where(
        and(eq(agentBuildJobs.tenantId, tenantId), eq(agentBuildJobs.id, id)),
      )
      .returning();
    return row ? toRecord(row) : null;
  }
}
