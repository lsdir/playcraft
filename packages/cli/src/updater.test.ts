import { mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyCliUpdates,
  checkForCliUpdates,
  emitUpdateNoticeIfAvailable,
  loadInstallState,
  saveInstallState,
  sha256Hex,
  skipCliUpdate,
  snoozeCliUpdate,
} from "./updater.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "playcraft-updater-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("CLI & Skill updater (local install-state)", () => {
  it("notifies without modifying files, supports snooze (--later) and skip (--skip), then applies verified atomic updates", async () => {
    const dir = await makeTempDir();
    const configDir = path.join(dir, "config");
    const binPath = path.join(dir, "bin", "playcraft");
    const activeSkillPath = path.join(dir, "skills", "active", "SKILL.md");
    const deletedSkillPath = path.join(dir, "skills", "deleted", "SKILL.md");

    const oldCli = "// old cli\n";
    const oldSkill = "# old skill\n";
    const newCli = "// new cli v2\n";
    const newSkill = "# new skill v2\n";

    await saveInstallState(configDir, {
      binPath,
      cliSha256: sha256Hex(oldCli),
      skillSha256: sha256Hex(oldSkill),
      skillPaths: [activeSkillPath, deletedSkillPath],
    });
    const { mkdir } = await import("node:fs/promises");
    await mkdir(path.dirname(binPath), { recursive: true });
    await mkdir(path.dirname(activeSkillPath), { recursive: true });
    await writeFile(binPath, oldCli, "utf8");
    await writeFile(path.join(configDir, "SKILL.md"), oldSkill, "utf8");
    await writeFile(activeSkillPath, oldSkill, "utf8");

    const manifestV2 = {
      cli: {
        sha256: sha256Hex(newCli),
        size: Buffer.byteLength(newCli),
        url: "/api/cli/playcraft.mjs",
      },
      skill: {
        sha256: sha256Hex(newSkill),
        size: Buffer.byteLength(newSkill),
        url: "/api/cli/SKILL.md",
      },
    };

    const mockFetch: typeof globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/api/cli/manifest")) {
        return new Response(JSON.stringify(manifestV2), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.endsWith("/api/cli/playcraft.mjs")) {
        return new Response(newCli, { status: 200 });
      }
      if (url.endsWith("/api/cli/SKILL.md")) {
        return new Response(newSkill, { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    // 1. Passive check emits notice to stderr and leaves files untouched
    let stderr = "";
    await emitUpdateNoticeIfAvailable({
      baseUrl: "http://localhost:3000",
      configDir,
      env: {},
      fetch: mockFetch,
      json: true,
      stderr: (s) => {
        stderr += s;
      },
    });
    const notice = JSON.parse(stderr.trim());
    expect(notice.updateAvailable.cli).toBe(true);
    expect(notice.updateAvailable.skill).toBe(true);
    expect(await readFile(binPath, "utf8")).toBe(oldCli);
    expect(await readFile(activeSkillPath, "utf8")).toBe(oldSkill);

    // 2. Snooze (--later) suppresses notice
    await snoozeCliUpdate(configDir, 24);
    const snoozed = await checkForCliUpdates({
      baseUrl: "http://localhost:3000",
      configDir,
      fetch: mockFetch,
      ignoreThrottle: true,
    });
    expect(snoozed.suppressed).toBe(true);

    // 3. Skip (--skip) suppresses this exact version
    const stateAfterSnooze = await loadInstallState(configDir);
    stateAfterSnooze.remindAfter = undefined;
    await saveInstallState(configDir, stateAfterSnooze);
    await skipCliUpdate({
      baseUrl: "http://localhost:3000",
      configDir,
      fetch: mockFetch,
    });
    const skipped = await checkForCliUpdates({
      baseUrl: "http://localhost:3000",
      configDir,
      fetch: mockFetch,
      ignoreThrottle: true,
    });
    expect(skipped.suppressed).toBe(true);

    // 4. Explicit update replaces CLI and active Skill paths, pruning deleted path
    const applied = await applyCliUpdates({
      baseUrl: "http://localhost:3000",
      configDir,
      fetch: mockFetch,
    });
    expect(applied.updatedCli).toBe(true);
    expect(applied.updatedSkill).toBe(true);
    expect(applied.updatedSkillPaths).toEqual([activeSkillPath]);
    expect(applied.skippedMissingSkillPaths).toEqual([deletedSkillPath]);
    expect(await readFile(binPath, "utf8")).toBe(newCli);
    expect(await readFile(activeSkillPath, "utf8")).toBe(newSkill);

    const finalState = await loadInstallState(configDir);
    expect(finalState.cliSha256).toBe(manifestV2.cli.sha256);
    expect(finalState.skillSha256).toBe(manifestV2.skill.sha256);
    expect(finalState.skillPaths).toEqual([activeSkillPath]);
    expect(finalState.skipped).toBeUndefined();
  });

  it("rejects tampered downloads with mismatched sha256 without overwriting local files", async () => {
    const dir = await makeTempDir();
    const configDir = path.join(dir, "config");
    const binPath = path.join(dir, "playcraft");
    const oldCli = "// old cli\n";
    await saveInstallState(configDir, {
      binPath,
      cliSha256: sha256Hex(oldCli),
      skillSha256: sha256Hex("skill"),
      skillPaths: [],
    });
    await writeFile(binPath, oldCli, "utf8");
    await writeFile(path.join(configDir, "SKILL.md"), "skill", "utf8");

    const badFetch: typeof globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/api/cli/manifest")) {
        return new Response(
          JSON.stringify({
            cli: {
              sha256: sha256Hex("expected"),
              size: 8,
              url: "/api/cli/playcraft.mjs",
            },
            skill: {
              sha256: sha256Hex("skill"),
              size: 5,
              url: "/api/cli/SKILL.md",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("tampered!", { status: 200 });
    };

    await expect(
      applyCliUpdates({
        baseUrl: "http://localhost:3000",
        configDir,
        fetch: badFetch,
      }),
    ).rejects.toThrow(/校验失败/);
    expect(await readFile(binPath, "utf8")).toBe(oldCli);
    await expect(unlink(`${binPath}.tmp.${process.pid}`)).rejects.toThrow();
  });
});
