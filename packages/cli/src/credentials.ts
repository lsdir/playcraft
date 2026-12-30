import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { OAuthTokenResponse, PermissionCode, TenantRef } from "@pc/shared";

export const DEFAULT_PLAYCRAFT_URL = "http://localhost:5173";

export interface StoredCredentialProfile {
  baseUrl: string;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
  tenant: TenantRef;
  permissions: PermissionCode[];
  clientId: string;
  updatedAt: string;
}

export interface CliConfigFile {
  defaultUrl?: string;
}

export interface CredentialsStoreFile {
  currentUrl?: string;
  profiles: Record<string, StoredCredentialProfile>;
}

export type ResolvedCliAuth =
  | {
      readonly kind: "api_key";
      readonly baseUrl: string;
      readonly apiKey: string;
    }
  | {
      readonly kind: "oauth";
      readonly baseUrl: string;
      readonly profile: StoredCredentialProfile;
    };

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Playcraft URL 不能为空");
  }
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Playcraft URL 必须使用 http 或 https 协议");
  }
  return trimmed.replace(/\/+$/, "");
}

export function resolveConfigDir(
  env: NodeJS.ProcessEnv = process.env,
  explicitDir?: string,
): string {
  if (explicitDir?.trim()) return explicitDir.trim();
  const fromEnv = env.PLAYCRAFT_CONFIG_DIR?.trim();
  if (fromEnv) return fromEnv;
  return path.join(os.homedir(), ".config", "playcraft");
}

export function credentialsFilePath(configDir: string): string {
  return path.join(configDir, "credentials.json");
}

export function configFilePath(configDir: string): string {
  return path.join(configDir, "config.json");
}

export async function loadCliConfig(configDir: string): Promise<CliConfigFile> {
  try {
    const raw = await readFile(configFilePath(configDir), "utf8");
    const parsed = JSON.parse(raw) as Partial<CliConfigFile>;
    return {
      defaultUrl:
        typeof parsed.defaultUrl === "string" && parsed.defaultUrl.trim()
          ? parsed.defaultUrl.trim()
          : undefined,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return {};
    }
    throw error;
  }
}

export async function saveCliConfig(
  configDir: string,
  config: CliConfigFile,
): Promise<void> {
  await mkdir(configDir, { recursive: true, mode: 0o700 });
  const target = configFilePath(configDir);
  const tmpPath = `${target}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(config, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await chmod(tmpPath, 0o600);
  await rename(tmpPath, target);
  await chmod(target, 0o600);
}

export async function setDefaultServerUrl(
  configDir: string,
  rawUrl: string,
): Promise<string> {
  const normalized = normalizeBaseUrl(rawUrl);
  const current = await loadCliConfig(configDir);
  await saveCliConfig(configDir, { ...current, defaultUrl: normalized });
  return normalized;
}

export async function loadCredentialsStore(
  configDir: string,
): Promise<CredentialsStoreFile> {
  try {
    const raw = await readFile(credentialsFilePath(configDir), "utf8");
    const parsed = JSON.parse(raw) as Partial<CredentialsStoreFile>;
    const profiles =
      parsed && typeof parsed.profiles === "object" && parsed.profiles !== null
        ? parsed.profiles
        : {};
    return {
      currentUrl:
        typeof parsed.currentUrl === "string" ? parsed.currentUrl : undefined,
      profiles,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return { profiles: {} };
    }
    throw error;
  }
}

export async function saveCredentialsStore(
  configDir: string,
  store: CredentialsStoreFile,
): Promise<void> {
  await mkdir(configDir, { recursive: true, mode: 0o700 });
  const target = credentialsFilePath(configDir);
  const tmpPath = `${target}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(store, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await chmod(tmpPath, 0o600);
  await rename(tmpPath, target);
  await chmod(target, 0o600);
}

export function buildStoredProfile(
  baseUrl: string,
  clientId: string,
  tokens: OAuthTokenResponse,
  now = new Date(),
): StoredCredentialProfile {
  return {
    baseUrl,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    accessExpiresAt: new Date(
      now.getTime() + tokens.expiresIn * 1_000,
    ).toISOString(),
    refreshExpiresAt: new Date(
      now.getTime() + tokens.refreshExpiresIn * 1_000,
    ).toISOString(),
    tenant: tokens.tenant,
    permissions: [...tokens.permissions],
    clientId,
    updatedAt: now.toISOString(),
  };
}

export async function upsertCredentialProfile(
  configDir: string,
  profile: StoredCredentialProfile,
): Promise<void> {
  const store = await loadCredentialsStore(configDir);
  store.profiles[profile.baseUrl] = profile;
  store.currentUrl = profile.baseUrl;
  await saveCredentialsStore(configDir, store);
}

export async function removeCredentialProfile(
  configDir: string,
  baseUrl?: string,
): Promise<StoredCredentialProfile | null> {
  const store = await loadCredentialsStore(configDir);
  const targetUrl = baseUrl ? normalizeBaseUrl(baseUrl) : store.currentUrl;
  if (!targetUrl) return null;

  const existing = store.profiles[targetUrl] ?? null;
  delete store.profiles[targetUrl];
  if (store.currentUrl === targetUrl) {
    store.currentUrl = Object.keys(store.profiles)[0];
  }
  await saveCredentialsStore(configDir, store);
  return existing;
}

export async function resolveCliAuth(options: {
  urlFlag?: string;
  env?: NodeJS.ProcessEnv;
  configDir: string;
}): Promise<ResolvedCliAuth> {
  const env = options.env ?? process.env;
  const config = await loadCliConfig(options.configDir);
  const apiKey = env.PLAYCRAFT_API_KEY?.trim();
  if (apiKey) {
    const rawUrl =
      options.urlFlag?.trim() ||
      env.PLAYCRAFT_URL?.trim() ||
      config.defaultUrl ||
      DEFAULT_PLAYCRAFT_URL;
    return {
      kind: "api_key",
      baseUrl: normalizeBaseUrl(rawUrl),
      apiKey,
    };
  }

  const store = await loadCredentialsStore(options.configDir);
  const requestedUrl =
    options.urlFlag?.trim() ||
    env.PLAYCRAFT_URL?.trim() ||
    store.currentUrl ||
    config.defaultUrl;
  if (!requestedUrl) {
    throw new Error(
      "尚未登录 Playcraft。请运行 `playcraft login --url <地址>` 或设置环境变量 PLAYCRAFT_API_KEY。",
    );
  }

  const normalizedUrl = normalizeBaseUrl(requestedUrl);
  const profile = store.profiles[normalizedUrl];
  if (!profile) {
    throw new Error(
      `未找到 ${normalizedUrl} 的登录凭证。请运行 \`playcraft login --url ${normalizedUrl}\` 重新授权。`,
    );
  }

  return {
    kind: "oauth",
    baseUrl: normalizedUrl,
    profile,
  };
}
