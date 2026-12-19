import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRuntimeServer } from "../../../runtime/src/server.ts";
import { HttpPlaybookRunner } from "./http-runner.ts";

describe("HttpPlaybookRunner -> playcraft-runtime server", () => {
  const token = "test-runtime-token";
  const server = createRuntimeServer({ authToken: token });
  let baseUrl = "";
  let runner: HttpPlaybookRunner;

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    runner = new HttpPlaybookRunner({ baseUrl, authToken: token });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("reports healthy runtime server", async () => {
    const health = await runner.healthCheck();
    expect(health.ok).toBe(true);
    expect(health.mode).toBe("http");
  });

  it("executes erasable TypeScript and captures ctx.log + console.log", async () => {
    const result = await runner.run({
      invocationId: "inv-http-ok",
      tenantId: "t1",
      sourceCode: `
export interface Input { a: number; b: number; }
export async function execute(input: Input, ctx: { log: (l: string, m: string) => void }) {
  ctx.log("info", "adding numbers");
  console.log("sum computed");
  return { sum: input.a + input.b };
}
`,
      input: { a: 2, b: 3 },
      timeoutMs: 5_000,
    });
    expect(result.ok).toBe(true);
    expect(result.output).toEqual({ sum: 5 });
    expect(result.logs.some((l) => l.message.includes("adding numbers"))).toBe(
      true,
    );
    expect(result.logs.some((l) => l.message.includes("sum computed"))).toBe(
      true,
    );
  });

  it("does not leak host environment variables into execution", async () => {
    process.env.PC_SECRET_CANARY = "do-not-leak";
    try {
      const result = await runner.run({
        invocationId: "inv-http-env",
        tenantId: "t1",
        sourceCode: `
export async function execute() {
  return { leaked: Boolean(process.env.PC_SECRET_CANARY) };
}
`,
        input: {},
        timeoutMs: 5_000,
      });
      expect(result.ok).toBe(true);
      expect(result.output).toEqual({ leaked: false });
    } finally {
      process.env.PC_SECRET_CANARY = undefined;
    }
  });

  it("captures runtime errors cleanly", async () => {
    const result = await runner.run({
      invocationId: "inv-http-err",
      tenantId: "t1",
      sourceCode: `
export async function execute() {
  throw new Error("boom!");
}
`,
      input: {},
      timeoutMs: 5_000,
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("RUNTIME_ERROR");
    expect(result.error?.message).toContain("boom!");
  });

  it("kills infinite loops when timeoutMs elapses", async () => {
    const result = await runner.run({
      invocationId: "inv-http-timeout",
      tenantId: "t1",
      sourceCode: `
export async function execute() {
  while (true) {}
}
`,
      input: {},
      timeoutMs: 400,
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("TIMEOUT");
  });

  it("rejects unauthorized calls when token mismatches", async () => {
    const badRunner = new HttpPlaybookRunner({ baseUrl, authToken: "wrong" });
    const result = await badRunner.run({
      invocationId: "inv-http-unauth",
      tenantId: "t1",
      sourceCode: "export async function execute() { return {}; }",
      input: {},
      timeoutMs: 5_000,
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("RUNNER_UNAVAILABLE");
  });
});
