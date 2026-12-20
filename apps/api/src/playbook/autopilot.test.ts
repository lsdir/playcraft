import type {
  ModelRef,
  PlaybookExecutionRequest,
  PlaybookExecutionResult,
  PlaybookTestCase,
} from "@pc/shared";
import { describe, expect, it, vi } from "vitest";
import type { PlaybookAiAssistant } from "./ai-assistant.ts";
import { executePlaybookAutopilot } from "./autopilot.ts";
import type { PlaybookRunner } from "./runner.ts";

const TEST_MODEL: ModelRef = { providerId: "p-1", modelId: "m-1" };

const VALID_INPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    x: { type: "number" },
  },
  required: ["x"],
};

const VALID_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    doubled: { type: "number" },
  },
  required: ["doubled"],
};

const VALID_CODE = `export interface Input {
  x: number;
}
export interface Output {
  doubled: number;
}
export async function execute(input: Input, _ctx: PlaybookContext): Promise<Output> {
  return { doubled: input.x * 2 };
}`;

const BUGGY_CODE = `export interface Input {
  x: number;
}
export interface Output {
  doubled: number;
}
export async function execute(input: Input, _ctx: PlaybookContext): Promise<Output> {
  return { doubled: input.x + 1 };
}`;

function createMockRunner(
  handler: (req: PlaybookExecutionRequest) => PlaybookExecutionResult,
): PlaybookRunner {
  return {
    capabilities: {
      mode: "http",
      isolationLevel: "container",
      supportsNetworkPolicy: true,
      supportsHardMemoryLimit: true,
    },
    healthCheck: async () => ({ ok: true, mode: "http" }),
    run: async (req) => handler(req),
  };
}

describe("executePlaybookAutopilot", () => {
  it("auto-repairs invalid schema, mismatched tests, and failing code until all stages pass", async () => {
    let schemaCalls = 0;
    let testsCalls = 0;
    let refineCalls = 0;

    const ai = {
      draftOrRefineSop: vi.fn(),
      extractSchemasFromSop: vi.fn(async () => {
        schemaCalls += 1;
        if (schemaCalls === 1) {
          // Invalid: outputSchema has no properties
          return {
            inputSchema: VALID_INPUT_SCHEMA,
            outputSchema: { type: "object", properties: {} },
            model: TEST_MODEL,
          };
        }
        return {
          inputSchema: VALID_INPUT_SCHEMA,
          outputSchema: VALID_OUTPUT_SCHEMA,
          model: TEST_MODEL,
        };
      }),
      generateTestCases: vi.fn(async () => {
        testsCalls += 1;
        if (testsCalls === 1) {
          // Invalid: expectedOutput.doubled is string instead of number
          const bad: PlaybookTestCase[] = [
            {
              id: "tc-1",
              name: "常规测试",
              input: { x: 3 },
              expectedOutput: { doubled: "6" },
            },
          ];
          return { testCases: bad, model: TEST_MODEL };
        }
        const good: PlaybookTestCase[] = [
          {
            id: "tc-1",
            name: "常规测试",
            input: { x: 3 },
            expectedOutput: { doubled: 6 },
          },
        ];
        return { testCases: good, model: TEST_MODEL };
      }),
      generateWithAdmissionGate: vi.fn(async () => ({
        sourceCode: BUGGY_CODE,
        model: TEST_MODEL,
        summary: "generated",
        metadata: {},
      })),
      refineCode: vi.fn(async () => {
        refineCalls += 1;
        return { sourceCode: VALID_CODE, model: TEST_MODEL };
      }),
    } as unknown as PlaybookAiAssistant;

    const runner = createMockRunner((req) => {
      const x = Number(req.input.x ?? 0);
      const isFixed = req.sourceCode.includes("input.x * 2");
      return {
        invocationId: req.invocationId,
        ok: true,
        output: { doubled: isFixed ? x * 2 : x + 1 },
        logs: [],
        durationMs: 5,
      };
    });

    const progressSnapshots: string[] = [];
    const result = await executePlaybookAutopilot(
      {
        tenantId: "t-1",
        sop: "输入一个数字 x，将其乘以 2 后以 doubled 字段返回。",
        inputSchema: { type: "object", properties: {} },
        outputSchema: { type: "object", properties: {} },
        testCases: [],
        sourceCode: "",
        model: TEST_MODEL,
        ai,
        runner,
      },
      {
        onProgress: (stages) => {
          progressSnapshots.push(
            stages.map((s) => `${s.key}:${s.status}`).join(","),
          );
        },
      },
    );

    expect(result.passed).toBe(true);
    expect(schemaCalls).toBe(2);
    expect(testsCalls).toBe(2);
    expect(refineCalls).toBe(1);
    expect(result.stages.every((s) => s.status === "passed")).toBe(true);
    expect(progressSnapshots.length).toBeGreaterThan(4);
  });

  it("fails immediately when runtime sandbox is unavailable without wasting AI repair calls", async () => {
    const refineCode = vi.fn();
    const ai = {
      draftOrRefineSop: vi.fn(),
      extractSchemasFromSop: vi.fn(async () => ({
        inputSchema: VALID_INPUT_SCHEMA,
        outputSchema: VALID_OUTPUT_SCHEMA,
        model: TEST_MODEL,
      })),
      generateTestCases: vi.fn(async () => ({
        testCases: [
          {
            id: "tc-1",
            name: "常规测试",
            input: { x: 2 },
            expectedOutput: { doubled: 4 },
          },
        ],
        model: TEST_MODEL,
      })),
      generateWithAdmissionGate: vi.fn(async () => ({
        sourceCode: VALID_CODE,
        model: TEST_MODEL,
        summary: "generated",
        metadata: {},
      })),
      refineCode,
    } as unknown as PlaybookAiAssistant;

    const runner = createMockRunner((req) => ({
      invocationId: req.invocationId,
      ok: false,
      output: null,
      logs: [],
      durationMs: 1,
      error: { code: "RUNNER_UNAVAILABLE", message: "fetch failed" },
    }));

    await expect(
      executePlaybookAutopilot(
        {
          tenantId: "t-1",
          sop: "输入一个数字 x，将其乘以 2 后以 doubled 字段返回。",
          inputSchema: VALID_INPUT_SCHEMA,
          outputSchema: VALID_OUTPUT_SCHEMA,
          testCases: [],
          sourceCode: "",
          model: TEST_MODEL,
          preserveExistingSchema: true,
          ai,
          runner,
        },
        { onProgress: () => {} },
      ),
    ).rejects.toThrow("fetch failed");

    expect(refineCode).not.toHaveBeenCalled();
  });

  it("arbitrates contradicting test case expectedOutput on round 2 mismatch", async () => {
    let generateTestsCalls = 0;
    const ai = {
      draftOrRefineSop: vi.fn(),
      extractSchemasFromSop: vi.fn(),
      generateTestCases: vi.fn(async () => {
        generateTestsCalls += 1;
        if (generateTestsCalls === 1) {
          // Initial test case has wrong expectedOutput (7 instead of 6)
          return {
            testCases: [
              {
                id: "tc-1",
                name: "常规测试",
                input: { x: 3 },
                expectedOutput: { doubled: 7 },
              },
            ],
            model: TEST_MODEL,
          };
        }
        // Arbitration pass corrects expectedOutput to 6
        return {
          testCases: [
            {
              id: "tc-1",
              name: "常规测试",
              input: { x: 3 },
              expectedOutput: { doubled: 6 },
            },
          ],
          model: TEST_MODEL,
        };
      }),
      generateWithAdmissionGate: vi.fn(async () => ({
        sourceCode: VALID_CODE,
        model: TEST_MODEL,
        summary: "generated",
        metadata: {},
      })),
      refineCode: vi.fn(async () => ({
        sourceCode: VALID_CODE,
        model: TEST_MODEL,
      })),
    } as unknown as PlaybookAiAssistant;

    const runner = createMockRunner((req) => ({
      invocationId: req.invocationId,
      ok: true,
      output: { doubled: Number(req.input.x ?? 0) * 2 },
      logs: [],
      durationMs: 3,
    }));

    const result = await executePlaybookAutopilot(
      {
        tenantId: "t-1",
        sop: "输入一个数字 x，将其乘以 2 后以 doubled 字段返回。",
        inputSchema: VALID_INPUT_SCHEMA,
        outputSchema: VALID_OUTPUT_SCHEMA,
        testCases: [],
        sourceCode: "",
        model: TEST_MODEL,
        preserveExistingSchema: true,
        ai,
        runner,
      },
      { onProgress: () => {} },
    );

    expect(result.passed).toBe(true);
    expect(generateTestsCalls).toBe(2);
    expect(result.testCases[0]?.expectedOutput).toEqual({ doubled: 6 });
  });
});
