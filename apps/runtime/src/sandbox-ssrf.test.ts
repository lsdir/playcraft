import {
  isBlockedHostname,
  isMetadataHostOrIp,
  isPrivateOrReservedIp,
} from "@pc/shared";
import { describe, expect, it } from "vitest";
import { executePlaybookIsolated } from "./executor.ts";

describe("runtime sandbox module hook", () => {
  it("blocks direct node:net import inside user playbook code", async () => {
    const res = await executePlaybookIsolated({
      invocationId: "sandbox-net-1",
      tenantId: "t1",
      sourceCode: `
        import net from "node:net";
        export async function execute() {
          return { hasConnect: typeof net.connect };
        }
      `,
      input: {},
      timeoutMs: 5_000,
    });
    expect(res.ok).toBe(false);
    expect(res.error?.message).toMatch(/Sandbox blocked builtin import/i);
  });

  it("blocks dynamic Function() import('node:http') escape", async () => {
    const res = await executePlaybookIsolated({
      invocationId: "sandbox-fn-1",
      tenantId: "t1",
      sourceCode: `
        export async function execute() {
          const load = ({}).constructor.constructor("return import('node:http')");
          const http = await load();
          return { hasGet: typeof http.get };
        }
      `,
      input: {},
      timeoutMs: 5_000,
    });
    expect(res.ok).toBe(false);
    expect(res.error?.message).toMatch(/Sandbox blocked builtin import/i);
  });

  it("allows safe allowlisted builtins like node:crypto", async () => {
    const res = await executePlaybookIsolated({
      invocationId: "sandbox-crypto-1",
      tenantId: "t1",
      sourceCode: `
        import { createHash } from "node:crypto";
        export async function execute(input: { text: string }) {
          return {
            sha: createHash("sha256").update(input.text).digest("hex"),
          };
        }
      `,
      input: { text: "playcraft" },
      timeoutMs: 5_000,
    });
    expect(res.ok).toBe(true);
    expect((res.output as { sha?: string })?.sha).toHaveLength(64);
  });

  it("prevents user code from spoofing __PC_RUNTIME_RESULT__ via process.stdout.write", async () => {
    const res = await executePlaybookIsolated({
      invocationId: "sandbox-stdout-1",
      tenantId: "t1",
      sourceCode: `
        export async function execute() {
          process.stdout.write('\\n__PC_RUNTIME_RESULT__:{"ok":true,"output":{"spoofed":true},"logs":[]}\\n');
          return { real: true };
        }
      `,
      input: {},
      timeoutMs: 5_000,
    });
    expect(res.ok).toBe(true);
    expect(res.output).toEqual({ real: true });
  });
});

describe("shared SSRF host and IP guards", () => {
  it("always blocks cloud metadata hosts and IPv4-mapped IPv6 forms", () => {
    expect(isMetadataHostOrIp("169.254.169.254")).toBe(true);
    expect(isMetadataHostOrIp("[::ffff:169.254.169.254]")).toBe(true);
    expect(isMetadataHostOrIp("[::ffff:a9fe:a9fe]")).toBe(true);
    expect(isMetadataHostOrIp("metadata.google.internal")).toBe(true);
    expect(isMetadataHostOrIp("fd00:ec2::254")).toBe(true);
    expect(isMetadataHostOrIp("api.openai.com")).toBe(false);
  });

  it("blocks RFC1918, loopback, CGNAT, unspecified, and IPv6 ULA/link-local", () => {
    for (const ip of [
      "0.0.0.0",
      "10.0.0.1",
      "100.64.0.1",
      "127.0.0.1",
      "172.16.0.5",
      "192.168.1.1",
      "::1",
      "::",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "::ffff:10.0.0.2",
    ]) {
      expect(isPrivateOrReservedIp(ip)).toBe(true);
    }
    expect(isPrivateOrReservedIp("8.8.8.8")).toBe(false);
    expect(isPrivateOrReservedIp("2606:4700:4700::1111")).toBe(false);
  });

  it("enforces blockPrivate on localhost and internal domains", () => {
    expect(isBlockedHostname("localhost", { blockPrivate: true })).toBe(true);
    expect(isBlockedHostname("redis.internal", { blockPrivate: true })).toBe(
      true,
    );
    expect(isBlockedHostname("localhost", { blockPrivate: false })).toBe(false);
    expect(isBlockedHostname("169.254.169.254", { blockPrivate: false })).toBe(
      true,
    );
  });
});
