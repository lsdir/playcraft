import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type {
  AutopilotStageKey,
  AutopilotStageState,
  ModelRef,
  PlaybookTestCase,
} from "@pc/shared";
import { AppError } from "../errors.ts";
import type { PlaybookAiAssistant } from "./ai-assistant.ts";
import type { PlaybookRunner } from "./runner.ts";
import {
  validateJsonSchema,
  validateTestCasesAgainstSchemas,
  validateValueAgainstSchema,
} from "./schema-validator.ts";
import { checkPlaybookSourceCode } from "./static-checker.ts";
import { DEFAULT_PLAYBOOK_SOP, validateTestCases } from "./validation.ts";

export interface AutopilotCallbacks {
  readonly onProgress: (stages: AutopilotStageState[]) => void;
  readonly onLog?: (line: string) => void;
}

export interface RunAutopilotInput {
  readonly tenantId: string;
  readonly sop: string;
  readonly inputSchema: Record<string, unknown>;
  readonly outputSchema: Record<string, unknown>;
  readonly testCases: PlaybookTestCase[];
  readonly sourceCode: string;
  readonly model?: ModelRef | null;
  readonly defaultModel?: ModelRef | null;
  readonly preserveExistingSchema?: boolean;
  readonly preserveExistingTests?: boolean;
  readonly maxRepairAttempts?: number;
  readonly abortSignal?: AbortSignal;
  readonly ai: PlaybookAiAssistant;
  readonly runner?: PlaybookRunner;
}

export interface RunAutopilotOutput {
  readonly sop: string;
  readonly inputSchema: Record<string, unknown>;
  readonly outputSchema: Record<string, unknown>;
  readonly testCases: PlaybookTestCase[];
  readonly sourceCode: string;
  readonly model: ModelRef;
  readonly stages: AutopilotStageState[];
  readonly passed: boolean;
  readonly summary: string;
}

const DEFAULT_MAX_REPAIR_ATTEMPTS = 3;
const MIN_SOP_LENGTH = 20;

function clampRepairAttempts(raw: number | undefined): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return DEFAULT_MAX_REPAIR_ATTEMPTS;
  }
  return Math.max(1, Math.min(5, Math.trunc(raw)));
}

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new AppError(499, "ABORTED", "一键构建已取消");
  }
}

function countSchemaProperties(schema: Record<string, unknown>): number {
  const props = schema.properties;
  if (!props || typeof props !== "object" || Array.isArray(props)) return 0;
  return Object.keys(props).length;
}

function validateSchemaPair(
  inputSchema: Record<string, unknown>,
  outputSchema: Record<string, unknown>,
): string[] {
  const errors: string[] = [];
  if (inputSchema.type !== "object") {
    errors.push('输入 Schema 根节点 type 必须为 "object"');
  }
  if (outputSchema.type !== "object") {
    errors.push('输出 Schema 根节点 type 必须为 "object"');
  }
  for (const issue of validateJsonSchema(inputSchema, "输入 Schema")) {
    errors.push(issue.message);
  }
  for (const issue of validateJsonSchema(outputSchema, "输出 Schema")) {
    errors.push(issue.message);
  }
  if (countSchemaProperties(outputSchema) === 0) {
    errors.push("输出 Schema 至少应定义一个输出字段");
  }
  return errors;
}

function checkSopStructure(sop: string): string[] {
  const trimmed = sop.trim();
  if (!trimmed || trimmed === DEFAULT_PLAYBOOK_SOP.trim()) {
    return [
      "请先在流程说明（SOP）中填写具体的业务意图，不能使用空白或默认模板",
    ];
  }
  const issues: string[] = [];
  if (trimmed.length < MIN_SOP_LENGTH) {
    issues.push("流程说明过于简短，缺少明确的输入、处理步骤或输出预期");
  }
  return issues;
}

function validateTestSuite(
  testCases: PlaybookTestCase[],
  inputSchema: Record<string, unknown>,
  outputSchema: Record<string, unknown>,
): string[] {
  if (testCases.length === 0) {
    return ["测试用例列表为空，至少需要 2 条覆盖常规与边界场景的用例"];
  }
  const errors: string[] = [];
  try {
    validateTestCases(testCases);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : "测试用例基础结构不合法");
  }
  const schemaIssues = validateTestCasesAgainstSchemas(
    testCases,
    inputSchema,
    outputSchema,
  );
  for (const issue of schemaIssues) {
    errors.push(issue.message);
  }
  return errors;
}

export async function executePlaybookAutopilot(
  input: RunAutopilotInput,
  callbacks: AutopilotCallbacks,
): Promise<RunAutopilotOutput> {
  const maxRepairs = clampRepairAttempts(input.maxRepairAttempts);
  const stages: AutopilotStageState[] = [
    { key: "sop_check", status: "pending", attempts: 0 },
    { key: "schema", status: "pending", attempts: 0 },
    { key: "tests", status: "pending", attempts: 0 },
    { key: "code", status: "pending", attempts: 0 },
    { key: "verify", status: "pending", attempts: 0 },
  ];
  const summaryLines: string[] = [];

  const updateStage = (
    key: AutopilotStageKey,
    patch: Partial<Omit<AutopilotStageState, "key">>,
  ) => {
    const idx = stages.findIndex((s) => s.key === key);
    const current = idx >= 0 ? stages[idx] : undefined;
    if (!current) return;
    stages[idx] = { ...current, ...patch };
    callbacks.onProgress(stages.map((s) => ({ ...s })));
  };

  const log = (line: string) => {
    summaryLines.push(line);
    callbacks.onLog?.(line);
  };

  callbacks.onProgress(stages.map((s) => ({ ...s })));

  // ---------------------------------------------------------------------------
  // Stage 1: SOP Self-Validation & Auto-Repair
  // ---------------------------------------------------------------------------
  assertNotAborted(input.abortSignal);
  let sop = input.sop.trim();
  let resolvedModel: ModelRef | null =
    input.model ?? input.defaultModel ?? null;

  updateStage("sop_check", { status: "running", attempts: 1 });
  const initialSopIssues = checkSopStructure(sop);
  if (!sop || sop === DEFAULT_PLAYBOOK_SOP.trim()) {
    const msg = initialSopIssues[0] ?? "请先填写有效的流程说明（SOP）";
    updateStage("sop_check", { status: "failed", detail: msg });
    throw new AppError(400, "SOP_REQUIRED", msg);
  }

  if (initialSopIssues.length > 0) {
    log(
      `- **流程说明**：发现待完善项（${initialSopIssues.join("；")}），自动补全结构…`,
    );
    updateStage("sop_check", {
      status: "repairing",
      attempts: 1,
      detail: "自动补全结构化 SOP",
    });
    const refined = await input.ai.draftOrRefineSop(input.tenantId, {
      mode: "refine",
      sop,
      instruction: `请在不改变原有业务意图的前提下，将这份简短描述整理为结构清晰的 SOP，补全输入说明、处理步骤、边界处理与输出预期。需要解决的问题：${initialSopIssues.join("；")}`,
      model: resolvedModel,
      defaultModel: input.defaultModel,
    });
    sop = refined.content.trim();
    resolvedModel = refined.model;
  }

  updateStage("sop_check", {
    status: "passed",
    detail: `已就绪（${sop.length} 字）`,
  });
  log(`- **流程说明**：校验通过（${sop.length} 字）`);

  // ---------------------------------------------------------------------------
  // Stage 2: Schema Extraction, Self-Validation & Auto-Repair
  // ---------------------------------------------------------------------------
  assertNotAborted(input.abortSignal);
  let inputSchema = input.inputSchema;
  let outputSchema = input.outputSchema;
  let schemaErrors = input.preserveExistingSchema
    ? validateSchemaPair(inputSchema, outputSchema)
    : ["需要重新提取"];

  if (input.preserveExistingSchema && schemaErrors.length === 0) {
    const inCount = countSchemaProperties(inputSchema);
    const outCount = countSchemaProperties(outputSchema);
    updateStage("schema", {
      status: "passed",
      attempts: 1,
      detail: `复用已有定义（${inCount} 输入 / ${outCount} 输出）`,
    });
    log(`- **参数定义**：复用已有定义（${inCount} 输入 / ${outCount} 输出）`);
  } else {
    let feedback: string | undefined;
    let passed = false;
    for (let attempt = 1; attempt <= maxRepairs + 1; attempt += 1) {
      assertNotAborted(input.abortSignal);
      updateStage("schema", {
        status: attempt === 1 ? "running" : "repairing",
        attempts: attempt,
        detail:
          attempt === 1
            ? "正在从 SOP 提取参数定义…"
            : `第 ${attempt - 1} 次自动修复参数定义…`,
      });
      try {
        const extracted = await input.ai.extractSchemasFromSop(input.tenantId, {
          sop,
          model: resolvedModel,
          defaultModel: input.defaultModel,
          feedback,
        });
        inputSchema = extracted.inputSchema;
        outputSchema = extracted.outputSchema;
        resolvedModel = extracted.model;
        schemaErrors = validateSchemaPair(inputSchema, outputSchema);
        if (schemaErrors.length === 0) {
          passed = true;
          break;
        }
        feedback = schemaErrors.join("\n");
        log(`- **参数定义**：校验发现问题，触发自动修复（${schemaErrors[0]}）`);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (attempt > maxRepairs) {
          updateStage("schema", { status: "failed", detail: errMsg });
          throw err;
        }
        feedback = errMsg;
        log(`- **参数定义**：提取异常，触发自动修复（${errMsg}）`);
      }
    }
    if (!passed) {
      const msg = schemaErrors[0] ?? "参数定义未能通过校验";
      updateStage("schema", { status: "failed", detail: msg });
      throw new AppError(422, "SCHEMA_VALIDATION_FAILED", msg);
    }
    const inCount = countSchemaProperties(inputSchema);
    const outCount = countSchemaProperties(outputSchema);
    updateStage("schema", {
      status: "passed",
      detail: `${inCount} 输入 / ${outCount} 输出`,
    });
    log(`- **参数定义**：校验通过（${inCount} 输入 / ${outCount} 输出）`);
  }

  // ---------------------------------------------------------------------------
  // Stage 3: Test Suite Generation, Self-Validation & Auto-Repair
  // ---------------------------------------------------------------------------
  assertNotAborted(input.abortSignal);
  let testCases = input.testCases;
  let testIssues = input.preserveExistingTests
    ? validateTestSuite(testCases, inputSchema, outputSchema)
    : ["需要重新生成"];

  if (input.preserveExistingTests && testIssues.length === 0) {
    updateStage("tests", {
      status: "passed",
      attempts: 1,
      detail: `复用已有 ${testCases.length} 条用例`,
    });
    log(`- **测试用例**：复用已有 ${testCases.length} 条用例`);
  } else {
    let feedback: string | undefined;
    let passed = false;
    for (let attempt = 1; attempt <= maxRepairs + 1; attempt += 1) {
      assertNotAborted(input.abortSignal);
      updateStage("tests", {
        status: attempt === 1 ? "running" : "repairing",
        attempts: attempt,
        detail:
          attempt === 1
            ? "正在生成测试用例…"
            : `第 ${attempt - 1} 次自动修复测试用例…`,
      });
      try {
        const generated = await input.ai.generateTestCases(input.tenantId, {
          sop,
          inputSchema,
          outputSchema,
          model: resolvedModel,
          defaultModel: input.defaultModel,
          feedback,
          existingTestCases: attempt > 1 ? testCases : undefined,
        });
        testCases = generated.testCases;
        resolvedModel = generated.model;
        testIssues = validateTestSuite(testCases, inputSchema, outputSchema);
        if (testIssues.length === 0) {
          passed = true;
          break;
        }
        feedback = testIssues.join("\n");
        log(
          `- **测试用例**：Schema 校验未通过，触发自动修复（${testIssues[0]}）`,
        );
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (attempt > maxRepairs) {
          updateStage("tests", { status: "failed", detail: errMsg });
          throw err;
        }
        feedback = errMsg;
        log(`- **测试用例**：生成异常，触发自动修复（${errMsg}）`);
      }
    }
    if (!passed) {
      const msg = testIssues[0] ?? "测试用例未能通过 Schema 校验";
      updateStage("tests", { status: "failed", detail: msg });
      throw new AppError(422, "TEST_CASES_VALIDATION_FAILED", msg);
    }
    updateStage("tests", {
      status: "passed",
      detail: `${testCases.length} 条用例均通过 Schema 校验`,
    });
    log(`- **测试用例**：已生成并校验通过（${testCases.length} 条）`);
  }

  // ---------------------------------------------------------------------------
  // Stage 4: Code Generation + Static Check Auto-Repair
  // ---------------------------------------------------------------------------
  assertNotAborted(input.abortSignal);
  updateStage("code", {
    status: "running",
    attempts: 1,
    detail: "正在生成 TypeScript 执行代码…",
  });
  log("- **执行代码**：开始生成 TypeScript 实现…");

  const gateResult = await input.ai.generateWithAdmissionGate(
    input.tenantId,
    {
      sop,
      inputSchema,
      outputSchema,
      testCases,
      model: resolvedModel,
      defaultModel: input.defaultModel,
      runner: input.runner,
    },
    () => {
      // Autopilot emits its own unified 5-stage progress
    },
  );
  let sourceCode = gateResult.sourceCode;
  resolvedModel = gateResult.model;

  // ---------------------------------------------------------------------------
  // Stage 5: Full Verification Loop (Static Check + Runtime Tests + Auto-Repair)
  // ---------------------------------------------------------------------------
  assertNotAborted(input.abortSignal);
  let verified = false;
  let lastFailureSummary = "";
  let arbitratedTests = false;

  for (let round = 1; round <= maxRepairs + 1; round += 1) {
    assertNotAborted(input.abortSignal);
    const staticCheck = checkPlaybookSourceCode(
      sourceCode,
      inputSchema,
      outputSchema,
    );

    if (!staticCheck.ok) {
      const staticErrors = staticCheck.issues
        .filter((i) => i.severity === "error")
        .map((i) => `[${i.rule}] ${i.message}`);
      lastFailureSummary = staticErrors.join("\n");
      if (round > maxRepairs) {
        updateStage("code", { status: "failed", detail: staticErrors[0] });
        updateStage("verify", { status: "failed", detail: "静态检查未通过" });
        break;
      }
      updateStage("code", {
        status: "repairing",
        attempts: round + 1,
        detail: `第 ${round} 次自动修复静态检查错误…`,
      });
      log(`- **静态检查**：发现错误，第 ${round} 次自动修复…`);
      const repaired = await input.ai.refineCode(input.tenantId, {
        code: sourceCode,
        sop,
        inputSchema,
        outputSchema,
        instruction: `请修复以下静态检查错误，只输出完整修复后的 TypeScript 源码：\n${lastFailureSummary}`,
        model: resolvedModel,
        defaultModel: input.defaultModel,
      });
      sourceCode = repaired.sourceCode;
      resolvedModel = repaired.model;
      continue;
    }

    updateStage("code", {
      status: "passed",
      attempts: round,
      detail: `共 ${sourceCode.split("\n").length} 行，静态检查通过`,
    });

    if (!input.runner) {
      updateStage("verify", {
        status: "passed",
        attempts: round,
        detail: "静态检查通过（未启用运行时沙箱）",
      });
      verified = true;
      break;
    }

    updateStage("verify", {
      status: round === 1 ? "running" : "repairing",
      attempts: round,
      detail:
        round === 1
          ? `正在沙箱运行 ${testCases.length} 条测试用例…`
          : `第 ${round - 1} 次修复后重跑测试…`,
    });

    const failures: string[] = [];
    let passedCount = 0;
    for (const tc of testCases) {
      assertNotAborted(input.abortSignal);
      const exec = await input.runner.run(
        {
          invocationId: randomUUID(),
          tenantId: input.tenantId,
          sourceCode,
          input: tc.input,
          timeoutMs: 15_000,
        },
        { signal: input.abortSignal },
      );

      if (!exec.ok) {
        if (exec.error?.code === "RUNNER_UNAVAILABLE") {
          const msg = exec.error.message || "运行沙箱服务不可用";
          updateStage("verify", { status: "failed", detail: msg });
          throw new AppError(503, "RUNNER_UNAVAILABLE", msg);
        }
        failures.push(
          `- 用例「${tc.name}」运行时报错：${exec.error?.message ?? "未知错误"}`,
        );
        continue;
      }

      const outSchemaErrors = validateValueAgainstSchema(
        outputSchema,
        exec.output,
        `用例「${tc.name}」实际输出`,
      );
      if (outSchemaErrors.length > 0) {
        failures.push(
          `- 用例「${tc.name}」输出不符合 Schema：${outSchemaErrors.join("；")}\n  实际输出：${JSON.stringify(exec.output)}`,
        );
        continue;
      }

      if (!isDeepStrictEqual(exec.output, tc.expectedOutput)) {
        failures.push(
          `- 用例「${tc.name}」输出与期望不一致：\n  输入：${JSON.stringify(tc.input)}\n  期望：${JSON.stringify(tc.expectedOutput)}\n  实际：${JSON.stringify(exec.output)}`,
        );
        continue;
      }

      passedCount += 1;
    }

    if (failures.length === 0) {
      updateStage("verify", {
        status: "passed",
        attempts: round,
        detail: `${passedCount}/${testCases.length} 条用例全部通过`,
      });
      log(`- **沙箱验证**：${passedCount}/${testCases.length} 条用例全部通过`);
      verified = true;
      break;
    }

    lastFailureSummary = failures.join("\n");

    // On round 2 mismatch (unless tests are locked), ask AI to arbitrate
    // whether the failing test case expectedOutput contradicts the SOP.
    if (
      round === 2 &&
      !arbitratedTests &&
      !input.preserveExistingTests &&
      failures.some((f) => f.includes("输出与期望不一致"))
    ) {
      arbitratedTests = true;
      updateStage("verify", {
        status: "repairing",
        attempts: round,
        detail: "核验测试用例期望值是否与 SOP 一致…",
      });
      log("- **沙箱验证**：连续断言不一致，正在核验测试用例期望值与 SOP 口径…");
      try {
        const reviewed = await input.ai.generateTestCases(input.tenantId, {
          sop,
          inputSchema,
          outputSchema,
          model: resolvedModel,
          defaultModel: input.defaultModel,
          existingTestCases: testCases,
          feedback: `执行代码已连续两轮通过静态检查与输出 Schema，但与以下测试用例断言不一致。请严格依据 SOP 核验这些用例的 expectedOutput 是否存在计算或口径错误；若用例本身有误请修正并保持符合 Schema，若无误请保留原样：\n${lastFailureSummary}`,
        });
        const reviewedIssues = validateTestSuite(
          reviewed.testCases,
          inputSchema,
          outputSchema,
        );
        if (reviewedIssues.length === 0) {
          testCases = reviewed.testCases;
          resolvedModel = reviewed.model;
          updateStage("tests", {
            status: "passed",
            detail: `${testCases.length} 条用例（已按 SOP 复核）`,
          });
          log("- **测试用例**：已按 SOP 复核并更新断言口径，重新验证…");
          continue;
        }
      } catch {
        // Non-fatal: continue with normal code repair pass
      }
    }

    if (round > maxRepairs) {
      updateStage("verify", {
        status: "failed",
        attempts: round,
        detail: `${passedCount}/${testCases.length} 通过，自动修复达到上限`,
      });
      log(
        `- **沙箱验证**：${passedCount}/${testCases.length} 通过（已自动修复 ${maxRepairs} 轮，剩余问题可切入专业模式查看）`,
      );
      break;
    }

    updateStage("verify", {
      status: "repairing",
      attempts: round,
      detail: `${passedCount}/${testCases.length} 通过，第 ${round} 次自动修复…`,
    });
    log(
      `- **沙箱验证**：${passedCount}/${testCases.length} 通过，触发第 ${round} 次智能修复…`,
    );

    const repaired = await input.ai.refineCode(input.tenantId, {
      code: sourceCode,
      sop,
      inputSchema,
      outputSchema,
      instruction: `请修复以下测试用例未通过的问题，确保严格满足输出 Schema 并与期望输出完全一致，只返回完整修复后的 TypeScript 源码：\n${lastFailureSummary}`,
      model: resolvedModel,
      defaultModel: input.defaultModel,
    });
    sourceCode = repaired.sourceCode;
    resolvedModel = repaired.model;
  }

  return {
    sop,
    inputSchema,
    outputSchema,
    testCases,
    sourceCode,
    model: resolvedModel ?? { providerId: "", modelId: "" },
    stages,
    passed: verified,
    summary: summaryLines.join("\n"),
  };
}
