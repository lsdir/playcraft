import { describe, expect, it } from "vitest";
import {
  validateJsonSchema,
  validateTestCasesAgainstSchemas,
} from "./schema-validator.ts";
import { checkPlaybookSourceCode } from "./static-checker.ts";

describe("playbook static checker", () => {
  it("accepts valid erasable TypeScript with allowed node:* imports", () => {
    const code = `
import { createHmac } from "node:crypto";

export interface Input {
  payload: string;
}

export interface Output {
  digest: string;
}

export async function execute(input: Input): Promise<Output> {
  return {
    digest: createHmac("sha256", "k").update(input.payload).digest("hex"),
  };
}
`;
    const result = checkPlaybookSourceCode(
      code,
      { type: "object" },
      { type: "object" },
    );
    expect(result.ok).toBe(true);
    expect(result.issues).toHaveLength(0);
  });

  it("rejects syntax errors, non-erasable syntax, blocked imports, and missing async execute", () => {
    const badCode = `
import fs from "node:fs";
import axios from "axios";

enum Status {
  Ok,
}

export function execute() {
  eval("1+1");
  return Status.Ok;
}
`;
    const result = checkPlaybookSourceCode(badCode);
    expect(result.ok).toBe(false);
    const rules = new Set(result.issues.map((i) => i.rule));
    expect(rules.has("import-whitelist")).toBe(true);
    expect(rules.has("erasable-ts")).toBe(true);
    expect(rules.has("entry-signature")).toBe(true);
    expect(rules.has("no-eval")).toBe(true);
  });

  it("reports missing execute export", () => {
    const result = checkPlaybookSourceCode("export const foo = 1;");
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.rule === "entry-missing")).toBe(true);
  });
});

describe("playbook Ajv schema validator", () => {
  it("validates valid schemas and flags invalid schemas", () => {
    expect(
      validateJsonSchema(
        {
          type: "object",
          properties: { count: { type: "number" } },
          required: ["count"],
        },
        "输入 Schema",
      ),
    ).toHaveLength(0);

    expect(
      validateJsonSchema({ type: "not-a-real-type" }, "输入 Schema").length,
    ).toBeGreaterThan(0);
  });

  it("flags test case values that do not match schema", () => {
    const issues = validateTestCasesAgainstSchemas(
      [
        {
          id: "tc-1",
          name: "类型不匹配",
          input: { count: "wrong" },
          expectedOutput: { ok: true },
        },
      ],
      {
        type: "object",
        properties: { count: { type: "number" } },
        required: ["count"],
      },
      {
        type: "object",
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
      },
    );
    expect(issues.some((i) => i.rule === "test-case-input-schema")).toBe(true);
    expect(issues.some((i) => i.rule === "test-case-output-schema")).toBe(
      false,
    );
  });
});
