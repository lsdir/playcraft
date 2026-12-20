import type { PlaybookTestCase, StaticCheckIssue } from "@pc/shared";
import Ajv from "ajv";

const AjvConstructor = Ajv as unknown as new (options?: {
  allErrors?: boolean;
  strict?: boolean;
}) => {
  compile(schema: Record<string, unknown>): {
    (data: unknown): boolean;
    errors?: Array<{ instancePath?: string; message?: string }> | null;
  };
};

function createAjv() {
  return new AjvConstructor({
    allErrors: true,
    strict: false,
  });
}

export function validateJsonSchema(
  schema: Record<string, unknown>,
  label: string,
): StaticCheckIssue[] {
  const ajv = createAjv();
  try {
    ajv.compile(schema);
    return [];
  } catch (error) {
    return [
      {
        severity: "error",
        rule: "invalid-schema",
        message: `${label} 不是合法的 JSON Schema：${
          error instanceof Error ? error.message : String(error)
        }`,
      },
    ];
  }
}

export function validateValueAgainstSchema(
  schema: Record<string, unknown>,
  value: unknown,
  label: string,
): string[] {
  const ajv = createAjv();
  try {
    const validate = ajv.compile(schema);
    if (validate(value)) return [];
    return (validate.errors ?? []).map((err) => {
      const path = err.instancePath ? ` ${err.instancePath}` : "";
      return `${label}${path} ${err.message ?? "校验未通过"}`;
    });
  } catch (error) {
    return [
      `${label} Schema 编译失败：${
        error instanceof Error ? error.message : String(error)
      }`,
    ];
  }
}

export function validateTestCasesAgainstSchemas(
  testCases: readonly PlaybookTestCase[],
  inputSchema: Record<string, unknown>,
  outputSchema: Record<string, unknown>,
): StaticCheckIssue[] {
  const issues: StaticCheckIssue[] = [];
  const inputErrors = validateJsonSchema(inputSchema, "输入 Schema");
  const outputErrors = validateJsonSchema(outputSchema, "输出 Schema");
  issues.push(...inputErrors, ...outputErrors);
  if (inputErrors.length > 0 || outputErrors.length > 0) {
    return issues;
  }

  for (const tc of testCases) {
    for (const msg of validateValueAgainstSchema(
      inputSchema,
      tc.input,
      `用例「${tc.name}」输入`,
    )) {
      issues.push({
        severity: "warning",
        rule: "test-case-input-schema",
        message: msg,
      });
    }
    for (const msg of validateValueAgainstSchema(
      outputSchema,
      tc.expectedOutput,
      `用例「${tc.name}」期望输出`,
    )) {
      issues.push({
        severity: "warning",
        rule: "test-case-output-schema",
        message: msg,
      });
    }
  }

  return issues;
}
