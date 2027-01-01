import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1_000;
export const DEFAULT_REMIND_LATER_HOURS = 24;
const UPDATE_REQUEST_TIMEOUT_MS = 2_000;

export interface CliArtifactManifest {
  readonly sha256: string;
  readonly size: number;
  readonly url: string;
}

export interface CliManifest {
  readonly cli: CliArtifactManifest;
  readonly skill: CliArtifactManifest;
}

export interface CliInstallState {
  binPath?: string;
  cliSha256?: string | null;
  skillSha256?: string | null;
  skillPaths: string[];
  lastCheckedAt?: string;
  remindAfter?: string;
  skipped?: {
    cliSha256?: string;
    skillSha256?: string;
  };
}

export interface UpdateCheckResult {
  readonly checked: boolean;
  readonly cliUpdateAvailable: boolean;
  readonly skillUpdateAvailable: boolean;
  readonly suppressed: boolean;
  readonly manifest?: CliManifest;
  readonly localCliSha256: string | null;
  readonly localSkillSha256: string | null;
}

export interface UpdateApplyResult {
  readonly updatedCli: boolean;
  readonly updatedSkill: boolean;
  readonly updatedSkillPaths: string[];
  readonly skippedMissingSkillPaths: string[];
  readonly manifest: CliManifest;
}

export function installStateFilePath(configDir: string): string {
  return path.join(configDir, "install-state.json");
}

function skillBackupPath(configDir: string): string {
  return path.join(configDir, "SKILL.md");
}

export function sha256Hex(content: Buffer | string): string {
  return createHash("sha256").update(content).digest("hex");
}

async function readSha256IfExists(filePath: string): Promise<string | null> {
  try {
    const content = await readFile(filePath);
    return sha256Hex(content);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return null;
    }
    return null;
  }
}

export async function loadInstallState(
  configDir: string,
): Promise<CliInstallState> {
  try {
    const raw = await readFile(installStateFilePath(configDir), "utf8");
    const parsed = JSON.parse(raw) as Partial<CliInstallState>;
    const skillPaths = Array.isArray(parsed.skillPaths)
      ? [
          ...new Set(
            parsed.skillPaths.filter(
              (item): item is string =>
                typeof item === "string" && item.trim().length > 0,
            ),
          ),
        ]
      : [];
    return {
      ...(typeof parsed.binPath === "string"
        ? { binPath: parsed.binPath }
        : {}),
      ...(parsed.cliSha256 !== undefined
        ? { cliSha256: parsed.cliSha256 }
        : {}),
      ...(parsed.skillSha256 !== undefined
        ? { skillSha256: parsed.skillSha256 }
        : {}),
      skillPaths,
      ...(typeof parsed.lastCheckedAt === "string"
        ? { lastCheckedAt: parsed.lastCheckedAt }
        : {}),
      ...(typeof parsed.remindAfter === "string"
        ? { remindAfter: parsed.remindAfter }
        : {}),
      ...(parsed.skipped && typeof parsed.skipped === "object"
        ? {
            skipped: {
              ...(typeof parsed.skipped.cliSha256 === "string"
                ? { cliSha256: parsed.skipped.cliSha256 }
                : {}),
              ...(typeof parsed.skipped.skillSha256 === "string"
                ? { skillSha256: parsed.skipped.skillSha256 }
                : {}),
            },
          }
        : {}),
    };
  } catch {
    return { skillPaths: [] };
  }
}

export async function saveInstallState(
  configDir: string,
  state: CliInstallState,
): Promise<void> {
  await mkdir(configDir, { recursive: true, mode: 0o700 });
  const targetPath = installStateFilePath(configDir);
  const tmpPath = `${targetPath}.tmp.${process.pid}`;
  await writeFile(tmpPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  await rename(tmpPath, targetPath);
}

function isValidManifest(payload: unknown): payload is CliManifest {
  if (!payload || typeof payload !== "object") return false;
  const obj = payload as Record<string, unknown>;
  const isEntry = (v: unknown): v is CliArtifactManifest => {
    if (!v || typeof v !== "object") return false;
    const e = v as Record<string, unknown>;
    return (
      typeof e.sha256 === "string" &&
      e.sha256.length > 0 &&
      typeof e.url === "string" &&
      e.url.startsWith("/")
    );
  };
  return isEntry(obj.cli) && isEntry(obj.skill);
}

async function fetchManifest(
  baseUrl: string,
  fetchImpl: typeof globalThis.fetch,
  timeoutMs: number,
): Promise<CliManifest> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(
      `${baseUrl.replace(/\/+$/, "")}/api/cli/manifest`,
      {
        signal: controller.signal,
      },
    );
    if (!res.ok) {
      throw new Error(`获取更新清单失败：HTTP ${res.status}`);
    }
    const payload = await res.json();
    if (!isValidManifest(payload)) {
      throw new Error("服务端返回的更新清单格式非法");
    }
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveLocalDigests(
  configDir: string,
  state: CliInstallState,
): Promise<{ cliSha256: string | null; skillSha256: string | null }> {
  const cliSha256 =
    state.cliSha256 ??
    (state.binPath ? await readSha256IfExists(state.binPath) : null);
  const skillSha256 =
    state.skillSha256 ?? (await readSha256IfExists(skillBackupPath(configDir)));
  return { cliSha256, skillSha256 };
}

export async function checkForCliUpdates(options: {
  readonly baseUrl: string;
  readonly configDir: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly ignoreThrottle?: boolean;
  readonly now?: number;
  readonly timeoutMs?: number;
}): Promise<UpdateCheckResult> {
  const now = options.now ?? Date.now();
  const state = await loadInstallState(options.configDir);
  const local = await resolveLocalDigests(options.configDir, state);

  if (!options.ignoreThrottle && state.lastCheckedAt) {
    const lastMs = Date.parse(state.lastCheckedAt);
    if (Number.isFinite(lastMs) && now - lastMs < UPDATE_CHECK_INTERVAL_MS) {
      return {
        checked: false,
        cliUpdateAvailable: false,
        skillUpdateAvailable: false,
        suppressed: false,
        localCliSha256: local.cliSha256,
        localSkillSha256: local.skillSha256,
      };
    }
  }

  const fetchImpl = options.fetch ?? globalThis.fetch;
  const manifest = await fetchManifest(
    options.baseUrl,
    fetchImpl,
    options.timeoutMs ?? UPDATE_REQUEST_TIMEOUT_MS,
  );

  const cliUpdateAvailable =
    local.cliSha256 !== null && local.cliSha256 !== manifest.cli.sha256;
  const skillUpdateAvailable =
    local.skillSha256 !== null && local.skillSha256 !== manifest.skill.sha256;

  const isSnoozed = (() => {
    if (!state.remindAfter) return false;
    const untilMs = Date.parse(state.remindAfter);
    return Number.isFinite(untilMs) && now < untilMs;
  })();

  const isSkipped =
    (!cliUpdateAvailable || state.skipped?.cliSha256 === manifest.cli.sha256) &&
    (!skillUpdateAvailable ||
      state.skipped?.skillSha256 === manifest.skill.sha256);

  state.lastCheckedAt = new Date(now).toISOString();
  await saveInstallState(options.configDir, state);

  return {
    checked: true,
    cliUpdateAvailable,
    skillUpdateAvailable,
    suppressed: isSnoozed || isSkipped,
    manifest,
    localCliSha256: local.cliSha256,
    localSkillSha256: local.skillSha256,
  };
}

export async function emitUpdateNoticeIfAvailable(options: {
  readonly baseUrl: string;
  readonly configDir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly fetch?: typeof globalThis.fetch;
  readonly json: boolean;
  readonly stderr: (text: string) => void;
}): Promise<void> {
  if (options.env.PLAYCRAFT_NO_UPDATE_CHECK === "1") return;
  try {
    const result = await checkForCliUpdates({
      baseUrl: options.baseUrl,
      configDir: options.configDir,
      fetch: options.fetch,
    });
    if (
      !result.checked ||
      result.suppressed ||
      (!result.cliUpdateAvailable && !result.skillUpdateAvailable)
    ) {
      return;
    }

    const targets = [
      result.cliUpdateAvailable ? "CLI" : null,
      result.skillUpdateAvailable ? "Skill" : null,
    ].filter((t): t is string => t !== null);

    if (options.json) {
      options.stderr(
        `${JSON.stringify({
          updateAvailable: {
            cli: result.cliUpdateAvailable,
            skill: result.skillUpdateAvailable,
            cliSha256: result.manifest?.cli.sha256 ?? null,
            skillSha256: result.manifest?.skill.sha256 ?? null,
            commands: {
              update: "playcraft update --json",
              later: "playcraft update --later --json",
              skip: "playcraft update --skip --json",
            },
          },
        })}\n`,
      );
    } else {
      options.stderr(
        `[playcraft] Update available (${targets.join(" & ")}). Run 'playcraft update' to update, 'playcraft update --later' to remind in 24h, or 'playcraft update --skip' to skip this version.\n`,
      );
    }
  } catch {
    // Passive update check must never fail or disrupt the primary command.
  }
}

async function downloadVerified(
  url: string,
  expectedSha256: string,
  fetchImpl: typeof globalThis.fetch,
): Promise<Buffer> {
  const res = await fetchImpl(url);
  if (!res.ok) {
    throw new Error(`下载更新失败：HTTP ${res.status} (${url})`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  const actualSha256 = sha256Hex(buffer);
  if (actualSha256 !== expectedSha256) {
    throw new Error(
      `更新包校验失败：期望 sha256=${expectedSha256}，实际 ${actualSha256}`,
    );
  }
  return buffer;
}

async function atomicWriteFile(
  targetPath: string,
  content: Buffer,
  mode?: number,
): Promise<void> {
  const tmpPath = `${targetPath}.tmp.${process.pid}`;
  await mkdir(path.dirname(targetPath), { recursive: true });
  try {
    await writeFile(tmpPath, content);
    if (mode !== undefined) {
      await chmod(tmpPath, mode);
    }
    await rename(tmpPath, targetPath);
  } catch (error) {
    await unlink(tmpPath).catch(() => {});
    throw error;
  }
}

export async function applyCliUpdates(options: {
  readonly baseUrl: string;
  readonly configDir: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly now?: number;
}): Promise<UpdateApplyResult> {
  const now = options.now ?? Date.now();
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const normalizedBase = options.baseUrl.replace(/\/+$/, "");
  const state = await loadInstallState(options.configDir);
  const local = await resolveLocalDigests(options.configDir, state);
  const manifest = await fetchManifest(normalizedBase, fetchImpl, 10_000);

  let updatedCli = false;
  let updatedSkill = false;
  const updatedSkillPaths: string[] = [];
  const skippedMissingSkillPaths: string[] = [];
  const keptSkillPaths: string[] = [];

  if (state.binPath && local.cliSha256 !== manifest.cli.sha256) {
    const cliBuffer = await downloadVerified(
      `${normalizedBase}${manifest.cli.url}`,
      manifest.cli.sha256,
      fetchImpl,
    );
    await atomicWriteFile(state.binPath, cliBuffer, 0o755);
    state.cliSha256 = manifest.cli.sha256;
    updatedCli = true;
  }

  if (local.skillSha256 !== manifest.skill.sha256) {
    const skillBuffer = await downloadVerified(
      `${normalizedBase}${manifest.skill.url}`,
      manifest.skill.sha256,
      fetchImpl,
    );
    await atomicWriteFile(skillBackupPath(options.configDir), skillBuffer);
    state.skillSha256 = manifest.skill.sha256;
    updatedSkill = true;

    for (const target of state.skillPaths) {
      const parentExists = await readSha256IfExists(target);
      if (parentExists === null) {
        skippedMissingSkillPaths.push(target);
        continue;
      }
      await atomicWriteFile(target, skillBuffer);
      updatedSkillPaths.push(target);
      keptSkillPaths.push(target);
    }
    state.skillPaths = keptSkillPaths;
  }

  state.lastCheckedAt = new Date(now).toISOString();
  state.remindAfter = undefined;
  state.skipped = undefined;
  await saveInstallState(options.configDir, state);

  return {
    updatedCli,
    updatedSkill,
    updatedSkillPaths,
    skippedMissingSkillPaths,
    manifest,
  };
}

export async function snoozeCliUpdate(
  configDir: string,
  hours = DEFAULT_REMIND_LATER_HOURS,
  now = Date.now(),
): Promise<{ remindAfter: string; hours: number }> {
  const state = await loadInstallState(configDir);
  const remindAfter = new Date(now + hours * 3_600_000).toISOString();
  state.remindAfter = remindAfter;
  await saveInstallState(configDir, state);
  return { remindAfter, hours };
}

export async function skipCliUpdate(options: {
  readonly baseUrl: string;
  readonly configDir: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly now?: number;
}): Promise<{
  skippedCliSha256: string;
  skippedSkillSha256: string;
}> {
  const now = options.now ?? Date.now();
  const state = await loadInstallState(options.configDir);
  const manifest = await fetchManifest(
    options.baseUrl,
    options.fetch ?? globalThis.fetch,
    10_000,
  );
  state.skipped = {
    cliSha256: manifest.cli.sha256,
    skillSha256: manifest.skill.sha256,
  };
  state.lastCheckedAt = new Date(now).toISOString();
  await saveInstallState(options.configDir, state);
  return {
    skippedCliSha256: manifest.cli.sha256,
    skippedSkillSha256: manifest.skill.sha256,
  };
}
