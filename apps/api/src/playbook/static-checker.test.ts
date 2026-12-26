import { describe, expect, it } from "vitest";
import { checkPlaybookSourceCode } from "./static-checker.ts";

describe("static-checker no-direct-network rules", () => {
  it("allows clean playbook code without network globals", () => {
    const res = checkPlaybookSourceCode(`
      export async function execute(input: { name: string }) {
        return { greeting: "hi " + input.name };
      }
    `);
    expect(res.ok).toBe(true);
  });

  it("blocks fetch, WebSocket, XMLHttpRequest, EventSource, globalThis[...], and process.getBuiltinModule", () => {
    const samples = [
      `export async function execute() { return fetch("https://example.com"); }`,
      `export async function execute() { return new WebSocket("wss://example.com"); }`,
      "export async function execute() { return new XMLHttpRequest(); }",
      `export async function execute() { return new EventSource("https://example.com"); }`,
      `export async function execute() { return globalThis.fetch("https://example.com"); }`,
      `export async function execute() { const f = globalThis["fetch"]; return f; }`,
      `export async function execute() { return process.getBuiltinModule("node:http"); }`,
    ];
    for (const code of samples) {
      const res = checkPlaybookSourceCode(code);
      expect(res.ok).toBe(false);
      expect(res.issues.some((i) => i.rule === "no-direct-network")).toBe(true);
    }
  });
});
