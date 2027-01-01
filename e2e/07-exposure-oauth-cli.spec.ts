import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { E2E_ADMIN_PASSWORD, E2E_ADMIN_USERNAME } from "./helpers/constants.ts";

function runBinary(
  command: string,
  args: string[],
  env: Record<string, string>,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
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
  });
}

test.describe("exposure layer self-hosted installer, OAuth PKCE login, CLI commands, and profile session revocation", () => {
  test("installs standalone CLI and SKILL.md via /api/cli/install.sh, completes browser PKCE login without --url, runs playbooks, and revokes session from /profile", async ({
    page,
    baseURL,
  }) => {
    const serverUrl = (baseURL ?? "http://127.0.0.1:5273").replace(/\/+$/, "");
    const sandboxDir = await mkdtemp(
      path.join(os.tmpdir(), "playcraft-e2e-cli-"),
    );
    const binDir = path.join(sandboxDir, "bin");
    const configDir = path.join(sandboxDir, "config");
    const skillsDir = path.join(sandboxDir, "agent-skills");
    const cliBin = path.join(binDir, "playcraft");

    try {
      // 1. Install standalone single-file CLI + SKILL.md + pre-configured defaultUrl via /api/cli/install.sh
      const installRes = await runBinary(
        "sh",
        ["-c", `curl -fsSL "${serverUrl}/api/cli/install.sh" | sh`],
        {
          PLAYCRAFT_INSTALL_BIN_DIR: binDir,
          PLAYCRAFT_CONFIG_DIR: configDir,
          PLAYCRAFT_SKILL_DIRS: skillsDir,
        },
      );
      expect(installRes.code).toBe(0);

      // Verify SKILL.md was installed into the target agent skills directory
      const installedSkill = await readFile(
        path.join(skillsDir, "playcraft", "SKILL.md"),
        "utf8",
      );
      expect(installedSkill).toContain("name: playcraft");

      const cliEnv = { PLAYCRAFT_CONFIG_DIR: configDir };

      // Verify defaultUrl was pre-configured by install.sh
      const cfgShow = await runBinary(
        cliBin,
        ["config", "show", "--json"],
        cliEnv,
      );
      expect(cfgShow.code).toBe(0);
      expect(JSON.parse(cfgShow.stdout).defaultUrl).toBe(serverUrl);

      // 2. Spawn installed standalone `playcraft login --no-open` WITHOUT --url (uses pre-configured defaultUrl!)
      let authorizeUrl = "";
      let loginStdout = "";
      let loginStderr = "";
      const loginChild = spawn(
        cliBin,
        ["login", "--no-open", "--device-label", "e2e-cli-device", "--json"],
        {
          env: {
            ...process.env,
            ...cliEnv,
          },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );

      const urlReady = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(
          () =>
            reject(
              new Error(
                `Timed out waiting for login URL. stderr=${loginStderr}`,
              ),
            ),
          10_000,
        );
        loginChild.stdout.on("data", (chunk: Buffer) => {
          loginStdout += chunk.toString("utf8");
        });
        loginChild.stderr.on("data", (chunk: Buffer) => {
          loginStderr += chunk.toString("utf8");
          const match = /https?:\/\/[^\s]+\/oauth\/authorize\?[^\s]+/.exec(
            loginStderr,
          );
          if (match) {
            clearTimeout(timer);
            resolve(match[0]);
          }
        });
        loginChild.on("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      const loginDone = new Promise<number>((resolve) => {
        loginChild.on("close", (code) => resolve(code ?? 1));
      });

      authorizeUrl = await urlReady;

      // 3. Open authorize URL while logged out -> lands on /login -> login redirects back to /oauth/authorize
      await page.goto(authorizeUrl);
      await expect(page).toHaveURL(/\/login$/);
      await page.locator("#username").fill(E2E_ADMIN_USERNAME);
      await page.locator("#password").fill(E2E_ADMIN_PASSWORD);
      await page.getByRole("button", { name: /登\s*录/ }).click();

      // Automatically returned to /oauth/authorize consent page with query params preserved
      await expect(page).toHaveURL(/\/oauth\/authorize\?/);
      await expect(page.getByText("Playcraft CLI")).toBeVisible();
      await expect(page.getByText(/e2e-cli-device/)).toBeVisible();
      await page.getByRole("button", { name: /同意授权/ }).click();

      // Browser lands on local CLI loopback callback success page
      await expect(page.getByText("Playcraft CLI 授权成功")).toBeVisible();

      const loginExit = await loginDone;
      expect(loginExit).toBe(0);
      const loginResult = JSON.parse(loginStdout) as {
        tenant: { code: string };
        permissions: string[];
      };
      expect(loginResult.tenant.code).toBe("default");
      expect(loginResult.permissions).toContain("playbook:read");

      // 4. Verify `playcraft whoami --json`
      const whoami = await runBinary(cliBin, ["whoami", "--json"], cliEnv);
      expect(whoami.code).toBe(0);
      const whoamiData = JSON.parse(whoami.stdout) as {
        authType: string;
        username: string;
      };
      expect(whoamiData.authType).toBe("oauth_user");
      expect(whoamiData.username).toBe("admin");

      // 5. Verify `playcraft playbooks list --json` & `playbooks get child-echo --json`
      const list = await runBinary(
        cliBin,
        ["playbooks", "list", "--json"],
        cliEnv,
      );
      expect(list.code).toBe(0);
      const listData = JSON.parse(list.stdout) as {
        items: Array<{ code: string }>;
      };
      expect(listData.items.some((p) => p.code === "child-echo")).toBe(true);

      const getPb = await runBinary(
        cliBin,
        ["playbooks", "get", "child-echo", "--json"],
        cliEnv,
      );
      expect(getPb.code).toBe(0);
      const pbData = JSON.parse(getPb.stdout) as { code: string };
      expect(pbData.code).toBe("child-echo");

      // 6. Verify `playcraft run child-echo --input '{"target":"hello-cli"}' --wait --json`
      const runRes = await runBinary(
        cliBin,
        [
          "run",
          "child-echo",
          "--input",
          '{"target":"hello-cli"}',
          "--wait",
          "--poll-interval",
          "200",
          "--json",
        ],
        cliEnv,
      );
      expect(runRes.code).toBe(0);
      const execDetail = JSON.parse(runRes.stdout) as {
        id: string;
        status: string;
        output: { echoed?: string; fromChild?: boolean } | null;
      };
      expect(execDetail.status).toBe("succeeded");
      expect(execDetail.output?.echoed).toBe("hello-cli");
      expect(execDetail.output?.fromChild).toBe(true);

      // 6b. Verify `playcraft executions list` & `playcraft executions logs`
      const execListRes = await runBinary(
        cliBin,
        [
          "executions",
          "list",
          "--playbook",
          "child-echo",
          "--status",
          "succeeded",
          "--json",
        ],
        cliEnv,
      );
      expect(execListRes.code).toBe(0);
      const execListData = JSON.parse(execListRes.stdout) as {
        items: Array<{ id: string }>;
      };
      expect(execListData.items.some((e) => e.id === execDetail.id)).toBe(true);

      const execLogsRes = await runBinary(
        cliBin,
        ["executions", "logs", execDetail.id, "--json"],
        cliEnv,
      );
      expect(execLogsRes.code).toBe(0);
      expect(JSON.parse(execLogsRes.stdout).executionId).toBe(execDetail.id);

      // 6c. Verify local playbook authoring loop: pull -> edit -> verify -> publish -> run v2
      const localPbDir = path.join(sandboxDir, "child-echo-local");
      const pullRes = await runBinary(
        cliBin,
        ["playbooks", "pull", "child-echo", "--dir", localPbDir, "--json"],
        cliEnv,
      );
      expect(pullRes.code).toBe(0);
      const pulledCode = await readFile(
        path.join(localPbDir, "index.ts"),
        "utf8",
      );
      expect(pulledCode).toContain("export async function execute");

      const updatedCode = `export async function execute(input: { target?: string }) {
  return { echoed: input.target ?? "", fromChild: true, editedByCli: true };
}
`;
      const { writeFile: fsWriteFile } = await import("node:fs/promises");
      await fsWriteFile(path.join(localPbDir, "index.ts"), updatedCode, "utf8");

      const pushRes = await runBinary(
        cliBin,
        ["playbooks", "push", "child-echo", "--dir", localPbDir, "--json"],
        cliEnv,
      );
      expect(pushRes.code).toBe(0);

      for (const stage of ["requirements", "design", "develop"] as const) {
        const confirmRes = await runBinary(
          cliBin,
          ["playbooks", "confirm", stage, "child-echo", "--json"],
          cliEnv,
        );
        expect(confirmRes.code).toBe(0);
      }

      const testRes = await runBinary(
        cliBin,
        ["playbooks", "test", "child-echo", "--json"],
        cliEnv,
      );
      expect(testRes.code).toBe(0);
      expect(JSON.parse(testRes.stdout).ok).toBe(true);

      const publishRes = await runBinary(
        cliBin,
        [
          "playbooks",
          "publish",
          "child-echo",
          "--changelog",
          "CLI local publish test",
          "--json",
        ],
        cliEnv,
      );
      expect(publishRes.code).toBe(0);
      expect(
        JSON.parse(publishRes.stdout).activeVersion,
      ).toBeGreaterThanOrEqual(2);

      const runV2Res = await runBinary(
        cliBin,
        [
          "run",
          "child-echo",
          "--input",
          '{"target":"after-cli-publish"}',
          "--wait",
          "--poll-interval",
          "200",
          "--json",
        ],
        cliEnv,
      );
      expect(runV2Res.code).toBe(0);
      const v2Detail = JSON.parse(runV2Res.stdout) as {
        status: string;
        output: { echoed?: string; editedByCli?: boolean } | null;
      };
      expect(v2Detail.status).toBe("succeeded");
      expect(v2Detail.output?.echoed).toBe("after-cli-publish");
      expect(v2Detail.output?.editedByCli).toBe(true);

      // 7. Open /profile -> Authorized Terminals tab, verify install card & revoke CLI session
      await page.goto(`${serverUrl}/profile`);
      await page.getByText("已授权终端").click();
      await expect(page.getByText(/\/api\/cli\/install\.sh/)).toBeVisible();
      const row = page.locator("tr", { hasText: "e2e-cli-device" }).first();
      await expect(row).toBeVisible();
      await row.getByRole("button", { name: "吊销" }).click();

      const confirmModal = page.locator(".ant-modal-confirm").last();
      await expect(confirmModal).toBeVisible();
      await confirmModal.getByRole("button", { name: /吊\s*销/ }).click();

      await expect(
        page.locator("tr", { hasText: "e2e-cli-device" }),
      ).toHaveCount(0);

      // 8. Revoked CLI session must fail immediately on whoami
      const revokedWhoami = await runBinary(
        cliBin,
        ["whoami", "--json"],
        cliEnv,
      );
      expect(revokedWhoami.code).toBe(1);
    } finally {
      await rm(sandboxDir, { recursive: true, force: true });
    }
  });
});
