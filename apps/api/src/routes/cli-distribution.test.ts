import { spawn } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.ts";

function runSh(
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; stdinText?: string },
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn("sh", args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
    if (options.stdinText !== undefined) {
      child.stdin.write(options.stdinText);
    }
    child.stdin.end();
  });
}

describe("self-hosted CLI & Skill distribution routes", () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "playcraft-install-"));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  it("serves valid POSIX install.sh with resolved origin, rejects unsafe url overrides, and serves SKILL.md", async () => {
    const app = buildApp({ logger: false });

    const scriptRes = await app.inject({
      method: "GET",
      url: "/api/cli/install.sh",
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "playcraft.example.com",
      },
    });
    expect(scriptRes.statusCode).toBe(200);
    expect(scriptRes.headers["content-type"]).toContain("text/x-shellscript");
    expect(scriptRes.body).toContain(
      "BASE_URL='https://playcraft.example.com'",
    );
    expect(scriptRes.body).toContain("/api/cli/playcraft.mjs");
    expect(scriptRes.body).toContain("/api/cli/SKILL.md");

    // Verify rendered script passes POSIX `sh -n` syntax validation
    const dir = await makeTempDir();
    const scriptFile = path.join(dir, "install.sh");
    await writeFile(scriptFile, scriptRes.body, "utf8");
    const syntax = await runSh(["-n", scriptFile], {
      cwd: dir,
      env: process.env,
    });
    expect(syntax.code).toBe(0);

    // Query ?url= must be ignored (cannot hijack BASE_URL to an attacker origin)
    const ignoredQueryRes = await app.inject({
      method: "GET",
      url: "/api/cli/install.sh?url=https://evil.example.com",
      headers: { host: "playcraft.internal:3000" },
    });
    expect(ignoredQueryRes.statusCode).toBe(200);
    expect(ignoredQueryRes.body).toContain(
      "BASE_URL='http://playcraft.internal:3000'",
    );
    expect(ignoredQueryRes.body).not.toContain("evil.example.com");

    // In production without trustProxy, spoofed X-Forwarded-Host must be ignored
    const prodApp = buildApp({
      logger: false,
      isProduction: true,
      trustProxy: false,
    });
    const prodRes = await prodApp.inject({
      method: "GET",
      url: "/api/cli/install.sh",
      headers: {
        host: "playcraft.corp.com",
        "x-forwarded-host": "evil.example.com",
        "x-forwarded-proto": "https",
      },
    });
    expect(prodRes.statusCode).toBe(200);
    expect(prodRes.body).toContain("BASE_URL='http://playcraft.corp.com'");
    expect(prodRes.body).not.toContain("evil.example.com");

    const skillRes = await app.inject({
      method: "GET",
      url: "/api/cli/SKILL.md",
    });
    expect(skillRes.statusCode).toBe(200);
    expect(skillRes.headers["content-type"]).toContain("text/markdown");
    expect(skillRes.body).toContain("name: playcraft");
    expect(skillRes.body).toContain("playcraft run");
  });

  it("supports interactive scope/agent selection and non-interactive --scope/--agents flags", async () => {
    const app = buildApp({ logger: false });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const address = app.server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected numeric server port");
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      const scriptRes = await app.inject({
        method: "GET",
        url: "/api/cli/install.sh",
        headers: { host: `127.0.0.1:${address.port}` },
      });
      expect(scriptRes.statusCode).toBe(200);

      // 1. Interactive prompt: choose Project (2) + Claude Code & Codex (1,2)
      const dir1 = await makeTempDir();
      const script1 = path.join(dir1, "install.sh");
      const proj1 = path.join(dir1, "project");
      await writeFile(script1, scriptRes.body, "utf8");
      await runSh(["-c", `mkdir -p "${proj1}"`], {
        cwd: dir1,
        env: process.env,
      });

      const interactiveRes = await runSh([script1], {
        cwd: proj1,
        env: {
          ...process.env,
          HOME: dir1,
          PLAYCRAFT_INSTALL_BIN_DIR: path.join(dir1, "bin"),
          PLAYCRAFT_CONFIG_DIR: path.join(dir1, "config"),
          PLAYCRAFT_TTY_IN: "-",
        },
        stdinText: "2\n1,2\n",
      });
      expect(interactiveRes.code, interactiveRes.stderr).toBe(0);
      expect(interactiveRes.stdout).toContain("Install Playcraft Agent Skill:");
      const claudeSkill = await readFile(
        path.join(proj1, ".claude/skills/playcraft/SKILL.md"),
        "utf8",
      );
      const codexSkill = await readFile(
        path.join(proj1, ".codex/skills/playcraft/SKILL.md"),
        "utf8",
      );
      expect(claudeSkill).toContain("name: playcraft");
      expect(codexSkill).toContain("name: playcraft");

      const installState = JSON.parse(
        await readFile(path.join(dir1, "config/install-state.json"), "utf8"),
      ) as {
        binPath: string;
        cliSha256: string;
        skillSha256: string;
        skillPaths: string[];
      };
      expect(installState.binPath).toBe(path.join(dir1, "bin/playcraft"));
      expect(installState.cliSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(installState.skillSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(installState.skillPaths).toEqual([
        path.join(proj1, ".claude/skills/playcraft/SKILL.md"),
        path.join(proj1, ".codex/skills/playcraft/SKILL.md"),
      ]);

      const manifestRes = await app.inject({
        method: "GET",
        url: "/api/cli/manifest",
      });
      expect(manifestRes.statusCode).toBe(200);
      const manifest = manifestRes.json() as {
        cli: { sha256: string; size: number; url: string };
        skill: { sha256: string; size: number; url: string };
      };
      expect(manifest.cli.sha256).toBe(installState.cliSha256);
      expect(manifest.skill.sha256).toBe(installState.skillSha256);
      expect(manifest.cli.url).toBe("/api/cli/playcraft.mjs");
      expect(manifest.skill.url).toBe("/api/cli/SKILL.md");

      // 2. Non-interactive flags: --yes --scope skip installs CLI only
      const dir2 = await makeTempDir();
      const script2 = path.join(dir2, "install.sh");
      await writeFile(script2, scriptRes.body, "utf8");

      const skipRes = await runSh([script2, "--yes", "--scope", "skip"], {
        cwd: dir2,
        env: {
          ...process.env,
          HOME: dir2,
          PLAYCRAFT_INSTALL_BIN_DIR: path.join(dir2, "bin"),
          PLAYCRAFT_CONFIG_DIR: path.join(dir2, "config"),
        },
      });
      expect(skipRes.code).toBe(0);
      await expect(
        access(path.join(dir2, "bin/playcraft")),
      ).resolves.toBeUndefined();
      await expect(
        access(path.join(dir2, "config/SKILL.md")),
      ).rejects.toThrow();
    } finally {
      await app.close();
    }
  });
});
