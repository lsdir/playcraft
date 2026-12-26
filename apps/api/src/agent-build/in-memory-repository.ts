import { randomUUID } from "node:crypto";
import type { AgentBuildTargetType } from "@pc/shared";
import type {
  AgentBuildJobRecord,
  AgentBuildJobRepository,
  CreateAgentBuildJobInput,
  UpdateAgentBuildJobInput,
} from "./repository.ts";

export class InMemoryAgentBuildJobRepository
  implements AgentBuildJobRepository
{
  readonly #jobs = new Map<string, AgentBuildJobRecord>();

  async create(input: CreateAgentBuildJobInput): Promise<AgentBuildJobRecord> {
    const now = new Date();
    const record: AgentBuildJobRecord = {
      id: randomUUID(),
      tenantId: input.tenantId,
      targetType: input.targetType,
      targetId: input.targetId,
      status: "queued",
      stages: structuredClone(input.stages),
      clarifications: structuredClone(input.clarifications),
      model: input.model ? { ...input.model } : null,
      errorMessage: null,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
    };
    this.#jobs.set(record.id, record);
    return structuredClone(record);
  }

  async findById(
    tenantId: string,
    id: string,
  ): Promise<AgentBuildJobRecord | null> {
    const found = this.#jobs.get(id);
    if (!found || found.tenantId !== tenantId) return null;
    return structuredClone(found);
  }

  async listLatestByTargets(
    tenantId: string,
    targetType: AgentBuildTargetType,
    targetIds: string[],
  ): Promise<Map<string, AgentBuildJobRecord>> {
    const idSet = new Set(targetIds);
    const result = new Map<string, AgentBuildJobRecord>();
    const sorted = [...this.#jobs.values()]
      .filter(
        (job) =>
          job.tenantId === tenantId &&
          job.targetType === targetType &&
          idSet.has(job.targetId),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    for (const job of sorted) {
      if (!result.has(job.targetId)) {
        result.set(job.targetId, structuredClone(job));
      }
    }
    return result;
  }

  async update(
    tenantId: string,
    id: string,
    patch: UpdateAgentBuildJobInput,
  ): Promise<AgentBuildJobRecord | null> {
    const found = this.#jobs.get(id);
    if (!found || found.tenantId !== tenantId) return null;
    if (patch.status !== undefined) found.status = patch.status;
    if (patch.stages !== undefined) {
      found.stages = structuredClone(patch.stages);
    }
    if (patch.errorMessage !== undefined) {
      found.errorMessage = patch.errorMessage;
    }
    if (patch.finishedAt !== undefined) found.finishedAt = patch.finishedAt;
    found.updatedAt = new Date();
    return structuredClone(found);
  }
}
