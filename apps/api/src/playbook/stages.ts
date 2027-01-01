import { createHash } from "node:crypto";
import {
  PLAYBOOK_GATE_STAGES,
  type PlaybookDesign,
  type PlaybookDevelop,
  type PlaybookGateStage,
  type PlaybookStagesMap,
  type PlaybookTest,
  type PlaybookTestCase,
  type PlaybookTestReport,
  createEmptyStageGate,
} from "@pc/shared";

export interface PlaybookStageSnapshot {
  readonly requirements: string;
  readonly design: PlaybookDesign;
  readonly develop: PlaybookDevelop;
  readonly test: PlaybookTest;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

function sha256Hex(payload: string): string {
  return createHash("sha256").update(payload).digest("hex");
}

export function hashRequirementsStage(requirements: string): string {
  return sha256Hex(requirements);
}

export function hashDesignStage(design: PlaybookDesign): string {
  return sha256Hex(
    stableStringify({
      inputSchema: design.inputSchema,
      outputSchema: design.outputSchema,
      connectors: (design.dependencies?.connectors ?? []).map((c) => ({
        alias: c.alias,
        connectorId: c.connectorId,
        connectorVersionId: c.connectorVersionId,
      })),
      playbooks: (design.dependencies?.playbooks ?? []).map((p) => ({
        alias: p.alias,
        playbookId: p.playbookId,
        playbookVersionId: p.playbookVersionId,
      })),
      models: (design.dependencies?.models ?? []).map((m) => ({
        alias: m.alias,
        providerId: m.providerId,
        modelId: m.modelId,
      })),
    }),
  );
}

export function hashDevelopStage(develop: PlaybookDevelop): string {
  return sha256Hex(develop.code);
}

export function hashTestStage(
  snapshot: Pick<PlaybookStageSnapshot, "requirements" | "design" | "develop">,
  testCases: readonly PlaybookTestCase[],
): string {
  return sha256Hex(
    stableStringify({
      requirements: hashRequirementsStage(snapshot.requirements),
      design: hashDesignStage(snapshot.design),
      develop: hashDevelopStage(snapshot.develop),
      cases: testCases.map((tc) => ({
        id: tc.id,
        name: tc.name,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
      })),
    }),
  );
}

export function computeStageHash(
  stage: PlaybookGateStage,
  snapshot: PlaybookStageSnapshot,
): string {
  switch (stage) {
    case "requirements":
      return hashRequirementsStage(snapshot.requirements);
    case "design":
      return hashDesignStage(snapshot.design);
    case "develop":
      return hashDevelopStage(snapshot.develop);
    case "test":
      return hashTestStage(snapshot, snapshot.test.cases);
  }
}

export function cloneStages(stages: PlaybookStagesMap): PlaybookStagesMap {
  return {
    requirements: { ...stages.requirements },
    design: { ...stages.design },
    develop: { ...stages.develop },
    test: { ...stages.test },
  };
}

/**
 * Given the earliest changed stage, resets that stage and every downstream
 * stage to `pending` while keeping upstream stages unchanged.
 */
export function resetStagesFrom(
  stages: PlaybookStagesMap,
  fromStage: PlaybookGateStage,
): PlaybookStagesMap {
  const next = cloneStages(stages);
  const startIdx = PLAYBOOK_GATE_STAGES.indexOf(fromStage);
  for (let i = startIdx; i < PLAYBOOK_GATE_STAGES.length; i += 1) {
    const key = PLAYBOOK_GATE_STAGES[i];
    if (key) {
      next[key] = createEmptyStageGate("pending");
    }
  }
  return next;
}

export function applyStageConfirm(
  stages: PlaybookStagesMap,
  stage: Exclude<PlaybookGateStage, "test">,
  snapshot: PlaybookStageSnapshot,
  confirmedBy: string,
  confirmedAt = new Date().toISOString(),
): PlaybookStagesMap {
  const next = cloneStages(stages);
  next[stage] = {
    status: "passed",
    hash: computeStageHash(stage, snapshot),
    confirmedBy,
    confirmedAt,
  };
  return next;
}

export function applyTestStageResult(
  stages: PlaybookStagesMap,
  snapshot: PlaybookStageSnapshot,
  report: PlaybookTestReport,
  confirmedBy: string,
  confirmedAt = new Date().toISOString(),
): PlaybookStagesMap {
  const next = cloneStages(stages);
  next.test = {
    status: report.ok ? "passed" : "failed",
    hash: computeStageHash("test", snapshot),
    confirmedBy,
    confirmedAt,
  };
  return next;
}

export function buildAllPassedStages(
  snapshot: PlaybookStageSnapshot,
  confirmedBy: string,
  confirmedAt = new Date().toISOString(),
): PlaybookStagesMap {
  return {
    requirements: {
      status: "passed",
      hash: computeStageHash("requirements", snapshot),
      confirmedBy,
      confirmedAt,
    },
    design: {
      status: "passed",
      hash: computeStageHash("design", snapshot),
      confirmedBy,
      confirmedAt,
    },
    develop: {
      status: "passed",
      hash: computeStageHash("develop", snapshot),
      confirmedBy,
      confirmedAt,
    },
    test: {
      status: "passed",
      hash: computeStageHash("test", snapshot),
      confirmedBy,
      confirmedAt,
    },
  };
}

export function findUnmetReleaseStages(
  stages: PlaybookStagesMap,
  snapshot: PlaybookStageSnapshot,
): PlaybookGateStage[] {
  const unmet: PlaybookGateStage[] = [];
  for (const stage of PLAYBOOK_GATE_STAGES) {
    const gate = stages[stage];
    const currentHash = computeStageHash(stage, snapshot);
    if (!gate || gate.status !== "passed" || gate.hash !== currentHash) {
      unmet.push(stage);
      continue;
    }
    if (stage === "test" && !snapshot.test.report?.ok) {
      unmet.push(stage);
    }
  }
  return unmet;
}
