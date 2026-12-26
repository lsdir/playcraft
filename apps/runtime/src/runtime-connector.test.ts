import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executePlaybookIsolated } from "./executor.ts";

describe("playbook isolated runtime ctx.connector(alias).call(params)", () => {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        ok: true,
        path: url.pathname,
        greet: url.searchParams.get("name"),
      }),
    );
  });
  let baseUrl = "";

  beforeAll(async () => {
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", () => resolve()),
    );
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("invokes bound HTTP connector via stdio RPC and returns real JSON body", async () => {
    const res = await executePlaybookIsolated({
      invocationId: "inv-conn-1",
      tenantId: "t-1",
      timeoutMs: 5_000,
      input: { name: "playcraft" },
      sourceCode: `
        export async function execute(input: { name: string }, ctx: any) {
          const data = await ctx.connector("echo").call({ name: input.name });
          return { fromConnector: data };
        }
      `,
      resolvedConnectors: [
        {
          alias: "echo",
          type: "http",
          config: {
            method: "GET",
            url: `${baseUrl}/hello`,
            headers: [],
            query: [{ key: "name", value: "{{name}}", enabled: true }],
            bodyType: "none",
            body: "",
            timeoutMs: 5_000,
          },
        },
      ],
    });

    expect(res.ok).toBe(true);
    expect(res.output).toEqual({
      fromConnector: {
        ok: true,
        path: "/hello",
        greet: "playcraft",
      },
    });
  });

  it("blocks direct fetch() calls inside worker", async () => {
    const res = await executePlaybookIsolated({
      invocationId: "inv-conn-2",
      tenantId: "t-1",
      timeoutMs: 5_000,
      input: {},
      sourceCode: `
        export async function execute() {
          await fetch("${baseUrl}/bypass");
          return { leaked: true };
        }
      `,
    });

    expect(res.ok).toBe(false);
    expect(res.error?.message).toMatch(/Direct network access via fetch/i);
  });

  it("rejects calls to unbound connector aliases", async () => {
    const res = await executePlaybookIsolated({
      invocationId: "inv-conn-3",
      tenantId: "t-1",
      timeoutMs: 5_000,
      input: {},
      sourceCode: `
        export async function execute(_input: unknown, ctx: any) {
          await ctx.connector("unknown").call({});
          return { ok: true };
        }
      `,
    });

    expect(res.ok).toBe(false);
    expect(res.error?.message).toMatch(/not bound to this playbook/i);
  });
});
