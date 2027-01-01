import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import {
  PlaycraftApiError,
  PlaycraftClient,
  PlaycraftTimeoutError,
} from "@pc/sdk";
import {
  type ExternalTestPlaybookRequest,
  OAUTH_ALLOWED_PERMISSIONS,
  OAUTH_CLI_CLIENT_ID,
  OAUTH_DEFAULT_CLI_PERMISSIONS,
  PLAYBOOK_EXECUTION_STATUSES,
  type PermissionCode,
  type PlaybookExecutionStatus,
} from "@pc/shared";
import {
  DEFAULT_PLAYCRAFT_URL,
  buildStoredProfile,
  configFilePath,
  loadCliConfig,
  normalizeBaseUrl,
  removeCredentialProfile,
  resolveCliAuth,
  resolveConfigDir,
  setDefaultServerUrl,
  upsertCredentialProfile,
} from "./credentials.js";
import { performOAuthLogin } from "./oauth-login.js";
import {
  DEFAULT_REMIND_LATER_HOURS,
  applyCliUpdates,
  checkForCliUpdates,
  emitUpdateNoticeIfAvailable,
  skipCliUpdate,
  snoozeCliUpdate,
} from "./updater.js";
import {
  readPlaybookWorkspace,
  writePlaybookWorkspace,
} from "./workspace-files.js";

export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly env?: NodeJS.ProcessEnv;
  readonly configDir?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly openBrowser?: (url: string) => void;
  readonly loginTimeoutMs?: number;
}

const DEFAULT_IO: CliIo = {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
};

const HELP_TEXT = `Playcraft CLI — Discover, run, troubleshoot, and develop Playcraft playbooks.

Usage:
  playcraft <command> [options]

Auth Commands:
  login                        Sign in via browser OAuth 2.0 PKCE
  logout                       Revoke current OAuth session and clear local credentials
  whoami                       Show active identity, tenant, and effective permissions

Playbook Commands:
  playbooks list               List published playbooks available to current identity
  playbooks get <code>         Show playbook details and input/output JSON Schema
  playbooks create <code>      Create a new playbook draft (requires --name)
  playbooks pull <code>        Pull code, REQUIREMENTS.md, and manifest into local files
  playbooks push [<code>]      Push local workspace files to server draft
  playbooks confirm <stage> [<code>]
                               Confirm requirements, design, or develop stage gate
  playbooks test [<code>]      Run cloud static check and sandbox test cases (0 cases = compile pass)
  playbooks publish [<code>]   Publish draft as a new immutable version

Resource Discovery Commands:
  connectors list              List connectors available for playbook dependencies
  connectors create <code>     Create a draft connector (requires --name and connector:write)
  models list                  List model options available for playbook dependencies

Execution Commands:
  run <code>                   Submit an async playbook execution (use --wait to block)
  executions list              List execution history with filters
  executions get <id>          Inspect full execution status, output, and metadata
  executions logs <id>         Show timestamped execution logs and errors
  executions cancel <id>       Cancel a pending or running execution

Configuration Commands:
  config set-url <url>         Save default Playcraft server URL
  config show                  Show configured default URL and config path
  update                       Check/apply CLI & Skill updates, snooze, or skip current version

Common Options:
  --url <url>                  Override Playcraft server URL
  --json                       Output strict JSON to stdout (errors/progress to stderr)
  -h, --help                   Show help (also works per command: playcraft <cmd> --help)

Environment:
  PLAYCRAFT_URL                Default Playcraft server URL
  PLAYCRAFT_API_KEY            Use an App Credential (pc_sk_...) instead of OAuth login
  PLAYCRAFT_CONFIG_DIR         Override credentials/config directory (~/.config/playcraft)
`;

const COMMAND_HELP: Record<string, string> = {
  login: `playcraft login — Sign in to Playcraft via browser OAuth 2.0 PKCE

Usage:
  playcraft login [options]

Options:
  --url <url>             Playcraft API/server URL (defaults to config defaultUrl)
  --web-url <url>         Override Web Console URL if served on a separate origin
  --scope <perms>         Comma/space-separated PermissionCode list
  --device-label <label>  Label shown in Profile -> Authorized Terminals
  --no-open               Print authorize URL without launching a browser
  --json                  Output login summary as JSON
`,
  logout: `playcraft logout — Revoke current OAuth session and remove local credentials

Usage:
  playcraft logout [--url <url>] [--json]
`,
  whoami: `playcraft whoami — Show current authenticated identity, tenant, and permissions

Usage:
  playcraft whoami [--url <url>] [--json]
`,
  playbooks: `playcraft playbooks — Discover playbooks or develop drafts locally

Usage:
  playcraft playbooks <subcommand> [options]

Subcommands:
  list [--keyword <kw>] [--page <n>] [--page-size <n>]
      List published playbooks available to current identity
  get <code>
      Inspect a published playbook's metadata and input/output JSON Schema
  create <code> --name <name> [--description <desc>] [--dir <path>]
      Create a new playbook draft (OAuth + playbook:write; pass --dir to initialize local files)
  pull <code> [--dir <path>]
      Download playbook into local playbook.json, index.ts, and REQUIREMENTS.md (OAuth + playbook:write)
  push [<code>] [--dir <path>]
      Upload local workspace files to the server draft (OAuth + playbook:write)
  confirm <requirements|design|develop> [<code>]
      Mark a playbook stage gate as passed (test stage is passed via playbooks test)
  test [<code>] [--dir <path>]
      Run cloud static check and sandbox tests (0 cases = compile-only pass; exit 0 on pass)
  publish [<code>] [--dir <path>] [--changelog <msg>]
      Publish server draft (or push --dir first then publish) as a new immutable version
`,
  run: `playcraft run — Submit a published playbook execution

Usage:
  playcraft run <code> [options]

Options:
  --input <json>          JSON object payload passed to execute(input, ctx)
  --input-file <path>     Read JSON object payload from a file
  --version <n>           Pin a specific published version number
  --timeout <ms>          Execution and wait timeout in milliseconds
  --wait                  Poll until execution reaches a terminal status (exit 1 on failure)
  --poll-interval <ms>    Polling interval in milliseconds when --wait is set
  --url <url>             Override Playcraft server URL
  --json                  Output strict JSON to stdout
`,
  executions: `playcraft executions — List, inspect, view logs, or cancel playbook executions

Usage:
  playcraft executions <subcommand> [options]

Subcommands:
  list [--playbook <code>] [--status <status>] [--trace-id <id>] [--keyword <kw>] [--page <n>] [--page-size <n>]
      List execution history visible to current identity
  get <id>
      Inspect full execution status, input, output, and logs
  logs <id>
      Print timestamped execution logs and error details
  cancel <id>
      Cancel a pending or running execution
`,
  config: `playcraft config — Manage local Playcraft CLI defaults

Usage:
  playcraft config set-url <url> [--json]   Save default Playcraft server URL
  playcraft config show [--json]            Show current default URL and config path
`,
  connectors: `playcraft connectors — Discover or create connectors for playbook dependencies

Usage:
  playcraft connectors list [--keyword <kw>] [--type <type>] [--page <n>] [--page-size <n>] [--json]
  playcraft connectors create <code> --name <name> [--description <desc>] [--type <http>] [--json]
`,
  models: `playcraft models — Discover model options available to playbook dependencies

Usage:
  playcraft models list [--type <chat|embedding>] [--json]
`,
  update: `playcraft update — Check or manage CLI & Agent Skill updates

Usage:
  playcraft update [options]

Options:
  --check                 Check whether updates are available without modifying local files
  --later                 Remind later instead of updating now (default: 24h)
  --hours <n>             Hours to snooze reminders when --later is set
  --skip                  Skip the currently published server version
  --url <url>             Override Playcraft server URL
  --json                  Output strict JSON to stdout
`,
};

const ALLOWED_PERMISSION_SET: ReadonlySet<string> = new Set(
  OAUTH_ALLOWED_PERMISSIONS,
);

function parseIntegerFlag(
  raw: string | undefined,
  name: string,
): number | undefined {
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`参数 --${name} 必须为正整数`);
  }
  return parsed;
}

function parseScopeFlag(raw: string | undefined): PermissionCode[] {
  if (!raw?.trim()) return [...OAUTH_DEFAULT_CLI_PERMISSIONS];
  const parts = raw
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean);
  const result: PermissionCode[] = [];
  for (const part of parts) {
    if (!ALLOWED_PERMISSION_SET.has(part)) {
      throw new Error(
        `不支持的权限标识：${part}（允许值：${OAUTH_ALLOWED_PERMISSIONS.join(", ")}）`,
      );
    }
    if (!result.includes(part as PermissionCode)) {
      result.push(part as PermissionCode);
    }
  }
  return result.length > 0 ? result : [...OAUTH_DEFAULT_CLI_PERMISSIONS];
}

interface CliContext {
  readonly io: CliIo;
  readonly env: NodeJS.ProcessEnv;
  readonly configDir: string;
}

async function createClient(
  ctx: CliContext,
  urlFlag?: string,
): Promise<{ client: PlaycraftClient; baseUrl: string }> {
  const auth = await resolveCliAuth({
    urlFlag,
    env: ctx.env,
    configDir: ctx.configDir,
  });

  if (auth.kind === "api_key") {
    return {
      baseUrl: auth.baseUrl,
      client: new PlaycraftClient({
        baseUrl: auth.baseUrl,
        apiKey: auth.apiKey,
        fetch: ctx.io.fetch,
      }),
    };
  }

  return {
    baseUrl: auth.baseUrl,
    client: new PlaycraftClient({
      baseUrl: auth.baseUrl,
      accessToken: auth.profile.accessToken,
      refreshToken: auth.profile.refreshToken,
      clientId: auth.profile.clientId,
      fetch: ctx.io.fetch,
      onTokenRefresh: async (tokens) => {
        const updated = buildStoredProfile(
          auth.baseUrl,
          auth.profile.clientId,
          tokens,
        );
        await upsertCredentialProfile(ctx.configDir, updated);
      },
    }),
  };
}

function writeJson(io: CliIo, data: unknown): void {
  io.stdout(`${JSON.stringify(data, null, 2)}\n`);
}

function writeLines(io: CliIo, lines: Array<string | null | undefined>): void {
  io.stdout(`${lines.filter(Boolean).join("\n")}\n`);
}

function writeError(
  io: CliIo,
  jsonMode: boolean,
  payload: Record<string, unknown>,
  text: string,
): void {
  io.stderr(jsonMode ? `${JSON.stringify({ error: payload })}\n` : `${text}\n`);
}

function formatError(io: CliIo, error: unknown, jsonMode: boolean): void {
  if (error instanceof PlaycraftApiError) {
    const tracePart = error.traceId ? ` (traceId: ${error.traceId})` : "";
    writeError(
      io,
      jsonMode,
      {
        code: error.code,
        message: error.message,
        status: error.status,
        traceId: error.traceId,
      },
      `Error [${error.status} ${error.code}]: ${error.message}${tracePart}`,
    );
    return;
  }

  if (error instanceof PlaycraftTimeoutError) {
    writeError(
      io,
      jsonMode,
      {
        code: "WAIT_TIMEOUT",
        message: error.message,
        executionId: error.executionId,
        timeoutMs: error.timeoutMs,
      },
      `Error [WAIT_TIMEOUT]: ${error.message}`,
    );
    return;
  }

  const message = error instanceof Error ? error.message : String(error);
  writeError(io, jsonMode, { code: "CLI_ERROR", message }, `Error: ${message}`);
}

export async function runCli(
  argv: string[],
  partialIo: Partial<CliIo> = {},
): Promise<number> {
  const io: CliIo = { ...DEFAULT_IO, ...partialIo };
  const env = io.env ?? process.env;
  const configDir = resolveConfigDir(env, io.configDir);
  const ctx: CliContext = { io, env, configDir };
  const jsonRequested = argv.includes("--json");

  if (
    argv.length === 0 ||
    argv[0] === "-h" ||
    argv[0] === "--help" ||
    argv[0] === "help"
  ) {
    const topic = argv[0] === "help" ? argv[1] : undefined;
    if (topic && COMMAND_HELP[topic]) {
      io.stdout(COMMAND_HELP[topic]);
      return 0;
    }
    io.stdout(HELP_TEXT);
    return 0;
  }

  const [command, ...rest] = argv;
  if (
    command &&
    COMMAND_HELP[command] &&
    (rest.includes("-h") || rest.includes("--help"))
  ) {
    io.stdout(COMMAND_HELP[command]);
    return 0;
  }

  try {
    let exitCode = 0;
    switch (command) {
      case "login":
        exitCode = await handleLogin(rest, ctx);
        break;
      case "logout":
        exitCode = await handleLogout(rest, ctx);
        break;
      case "whoami":
        exitCode = await handleWhoami(rest, ctx);
        break;
      case "playbooks":
        exitCode = await handlePlaybooks(rest, ctx);
        break;
      case "connectors":
        exitCode = await handleConnectors(rest, ctx);
        break;
      case "models":
        exitCode = await handleModels(rest, ctx);
        break;
      case "run":
        exitCode = await handleRun(rest, ctx);
        break;
      case "executions":
        exitCode = await handleExecutions(rest, ctx);
        break;
      case "config":
        exitCode = await handleConfig(rest, ctx);
        break;
      case "update":
        exitCode = await handleUpdate(rest, ctx);
        break;
      default:
        throw new Error(
          `未知命令：${command}。运行 \`playcraft --help\` 查看帮助。`,
        );
    }

    if (
      exitCode === 0 &&
      command !== "update" &&
      command !== "config" &&
      command !== "logout"
    ) {
      const cfg = await loadCliConfig(configDir);
      const baseUrl = normalizeBaseUrl(
        env.PLAYCRAFT_URL?.trim() || cfg.defaultUrl || DEFAULT_PLAYCRAFT_URL,
      );
      await emitUpdateNoticeIfAvailable({
        baseUrl,
        configDir,
        env,
        fetch: io.fetch,
        json: jsonRequested,
        stderr: io.stderr,
      });
    }
    return exitCode;
  } catch (error) {
    formatError(io, error, jsonRequested);
    return 1;
  }
}

async function handleLogin(args: string[], ctx: CliContext): Promise<number> {
  const { io, env, configDir } = ctx;
  const parsed = parseArgs({
    args,
    options: {
      url: { type: "string" },
      "web-url": { type: "string" },
      scope: { type: "string" },
      "device-label": { type: "string" },
      "no-open": { type: "boolean", default: false },
      json: { type: "boolean", default: false },
    },
    allowPositionals: false,
  });

  const cliConfig = await loadCliConfig(configDir);
  const apiBaseUrl = normalizeBaseUrl(
    parsed.values.url ??
      env.PLAYCRAFT_URL ??
      cliConfig.defaultUrl ??
      DEFAULT_PLAYCRAFT_URL,
  );
  const webBaseUrl = parsed.values["web-url"]
    ? normalizeBaseUrl(parsed.values["web-url"])
    : apiBaseUrl;
  const permissions = parseScopeFlag(parsed.values.scope);

  const tokens = await performOAuthLogin({
    apiBaseUrl,
    webBaseUrl,
    clientId: OAUTH_CLI_CLIENT_ID,
    permissions,
    deviceLabel: parsed.values["device-label"],
    noOpen: parsed.values["no-open"],
    timeoutMs: io.loginTimeoutMs,
    fetch: io.fetch,
    openBrowser: io.openBrowser,
    onAuthorizeUrl: (url) => {
      io.stderr(`请在浏览器中打开以下地址完成 Playcraft CLI 授权：\n${url}\n`);
    },
  });

  const profile = buildStoredProfile(apiBaseUrl, OAUTH_CLI_CLIENT_ID, tokens);
  await upsertCredentialProfile(configDir, profile);

  if (parsed.values.json) {
    writeJson(io, {
      baseUrl: apiBaseUrl,
      tenant: tokens.tenant,
      permissions: tokens.permissions,
      accessExpiresAt: profile.accessExpiresAt,
      refreshExpiresAt: profile.refreshExpiresAt,
    });
  } else {
    io.stdout(
      `登录成功：${apiBaseUrl}\n租户：${tokens.tenant.name} (${tokens.tenant.code})\n权限：${tokens.permissions.join(", ")}\n`,
    );
  }
  return 0;
}

async function handleLogout(args: string[], ctx: CliContext): Promise<number> {
  const { io, env, configDir } = ctx;
  const parsed = parseArgs({
    args,
    options: {
      url: { type: "string" },
      json: { type: "boolean", default: false },
    },
    allowPositionals: false,
  });

  const targetUrl = parsed.values.url ?? env.PLAYCRAFT_URL;
  const removed = await removeCredentialProfile(configDir, targetUrl);
  if (removed) {
    const client = new PlaycraftClient({
      baseUrl: removed.baseUrl,
      accessToken: removed.accessToken,
      refreshToken: removed.refreshToken,
      clientId: removed.clientId,
      fetch: io.fetch,
    });
    try {
      await client.revokeToken(removed.refreshToken);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      io.stderr(`警告：远端吊销令牌失败（本地凭证已清除）：${msg}\n`);
    }
  }

  if (parsed.values.json) {
    writeJson(io, {
      loggedOut: Boolean(removed),
      baseUrl: removed?.baseUrl ?? null,
    });
  } else if (removed) {
    io.stdout(`已登出：${removed.baseUrl}\n`);
  } else {
    io.stdout("当前没有已保存的登录凭证。\n");
  }
  return 0;
}

async function handleWhoami(args: string[], ctx: CliContext): Promise<number> {
  const { io } = ctx;
  const parsed = parseArgs({
    args,
    options: {
      url: { type: "string" },
      json: { type: "boolean", default: false },
    },
    allowPositionals: false,
  });

  const { client, baseUrl } = await createClient(ctx, parsed.values.url);
  const info = await client.whoami();
  if (parsed.values.json) {
    writeJson(io, info);
  } else {
    writeLines(io, [
      `Server:      ${baseUrl}`,
      `Auth Type:   ${info.authType}`,
      `Actor:       ${info.actor}`,
      `Tenant:      ${info.tenant.name} (${info.tenant.code})`,
      `Permissions: ${info.permissions.join(", ") || "(none)"}`,
    ]);
  }
  return 0;
}

async function handleConnectors(
  args: string[],
  ctx: CliContext,
): Promise<number> {
  const { io } = ctx;
  const [sub, ...rest] = args;
  if (sub === "create") {
    const parsed = parseArgs({
      args: rest,
      options: {
        name: { type: "string" },
        description: { type: "string" },
        type: { type: "string" },
        url: { type: "string" },
        json: { type: "boolean", default: false },
      },
      allowPositionals: true,
    });
    const code = parsed.positionals[0]?.trim() ?? "";
    const name = parsed.values.name?.trim() ?? "";
    if (!code || !name) {
      throw new Error(
        "用法：playcraft connectors create <code> --name <name> [--description <desc>] [--type <http>] [--json]",
      );
    }
    const { client } = await createClient(ctx, parsed.values.url);
    const created = await client.createConnector({
      code,
      name,
      ...(parsed.values.description !== undefined
        ? { description: parsed.values.description }
        : {}),
      ...(parsed.values.type ? { type: parsed.values.type as "http" } : {}),
    });
    if (parsed.values.json) {
      writeJson(io, created);
    } else {
      io.stdout(
        `Created connector ${created.code} (${created.name}) [${created.status}]\n`,
      );
    }
    return 0;
  }

  if (sub !== "list") {
    throw new Error(
      "用法：playcraft connectors <list|create> ...（运行 `playcraft --help` 查看帮助）",
    );
  }
  const parsed = parseArgs({
    args: rest,
    options: {
      keyword: { type: "string" },
      type: { type: "string" },
      page: { type: "string" },
      "page-size": { type: "string" },
      url: { type: "string" },
      json: { type: "boolean", default: false },
    },
    allowPositionals: false,
  });
  const { client } = await createClient(ctx, parsed.values.url);
  const result = await client.listConnectors({
    keyword: parsed.values.keyword,
    type: parsed.values.type,
    page: parseIntegerFlag(parsed.values.page, "page"),
    pageSize: parseIntegerFlag(parsed.values["page-size"], "page-size"),
  });
  if (parsed.values.json) {
    writeJson(io, result);
  } else if (result.items.length === 0) {
    io.stdout("没有可用的连接器。\n");
  } else {
    for (const item of result.items) {
      io.stdout(
        `${item.code}\t${item.type}\t${item.status}\t${item.name}${item.description ? ` — ${item.description}` : ""}\n`,
      );
    }
  }
  return 0;
}

async function handleModels(args: string[], ctx: CliContext): Promise<number> {
  const { io } = ctx;
  const [sub, ...rest] = args;
  if (sub !== "list") {
    throw new Error(
      "用法：playcraft models list [--type <chat|embedding>] [--json]",
    );
  }
  const parsed = parseArgs({
    args: rest,
    options: {
      type: { type: "string" },
      url: { type: "string" },
      json: { type: "boolean", default: false },
    },
    allowPositionals: false,
  });
  const { client } = await createClient(ctx, parsed.values.url);
  const result = await client.listModelOptions({
    modelType: parsed.values.type,
  });
  if (parsed.values.json) {
    writeJson(io, result);
  } else if (result.groups.length === 0) {
    io.stdout("没有可用的模型。\n");
  } else {
    for (const group of result.groups) {
      for (const model of group.models) {
        io.stdout(
          `${group.providerCode}/${model.modelId}\t${model.type}\t${group.providerName} / ${model.name}\n`,
        );
      }
    }
  }
  return 0;
}

async function handlePlaybooks(
  args: string[],
  ctx: CliContext,
): Promise<number> {
  const { io } = ctx;
  const [sub, ...rest] = args;
  if (sub === "list") {
    const parsed = parseArgs({
      args: rest,
      options: {
        keyword: { type: "string" },
        page: { type: "string" },
        "page-size": { type: "string" },
        url: { type: "string" },
        json: { type: "boolean", default: false },
      },
      allowPositionals: false,
    });
    const { client } = await createClient(ctx, parsed.values.url);
    const result = await client.listPlaybooks({
      keyword: parsed.values.keyword,
      page: parseIntegerFlag(parsed.values.page, "page"),
      pageSize: parseIntegerFlag(parsed.values["page-size"], "page-size"),
    });
    if (parsed.values.json) {
      writeJson(io, result);
    } else if (result.items.length === 0) {
      io.stdout("没有可调用的已发布剧本。\n");
    } else {
      for (const item of result.items) {
        io.stdout(
          `${item.code}\tv${item.activeVersion}\t${item.name}${item.description ? ` — ${item.description}` : ""}\n`,
        );
      }
    }
    return 0;
  }

  if (sub === "get") {
    const parsed = parseArgs({
      args: rest,
      options: {
        url: { type: "string" },
        json: { type: "boolean", default: false },
      },
      allowPositionals: true,
    });
    const code = parsed.positionals[0]?.trim();
    if (!code) {
      throw new Error("用法：playcraft playbooks get <code> [--json]");
    }
    const { client } = await createClient(ctx, parsed.values.url);
    const detail = await client.getPlaybook(code);
    if (parsed.values.json) {
      writeJson(io, detail);
    } else {
      writeLines(io, [
        `Code:        ${detail.code}`,
        `Name:        ${detail.name}`,
        `Version:     v${detail.activeVersion}`,
        `Description: ${detail.description || "-"}`,
        `InputSchema: ${JSON.stringify(detail.inputSchema)}`,
      ]);
    }
    return 0;
  }

  if (sub === "create") {
    const parsed = parseArgs({
      args: rest,
      options: {
        name: { type: "string" },
        description: { type: "string" },
        dir: { type: "string" },
        url: { type: "string" },
        json: { type: "boolean", default: false },
      },
      allowPositionals: true,
    });
    const code = parsed.positionals[0]?.trim() ?? "";
    const name = parsed.values.name?.trim() ?? "";
    if (!code || !name) {
      throw new Error(
        "用法：playcraft playbooks create <code> --name <name> [--description <desc>] [--dir <path>] [--json]",
      );
    }
    const { client } = await createClient(ctx, parsed.values.url);
    const created = await client.createPlaybook({
      code,
      name,
      ...(parsed.values.description !== undefined
        ? { description: parsed.values.description }
        : {}),
    });
    const written = parsed.values.dir
      ? await writePlaybookWorkspace(parsed.values.dir, created)
      : null;
    if (parsed.values.json) {
      writeJson(
        io,
        written
          ? {
              ...created,
              dir: written.dir,
              files: written.files,
            }
          : created,
      );
    } else {
      writeLines(io, [
        `Created playbook ${created.code} (${created.name})`,
        ...(written
          ? [
              `Workspace: ${written.dir}`,
              ...written.files.map((file) => `  - ${file}`),
            ]
          : []),
      ]);
    }
    return 0;
  }

  if (sub === "pull") {
    const parsed = parseArgs({
      args: rest,
      options: {
        dir: { type: "string" },
        url: { type: "string" },
        json: { type: "boolean", default: false },
      },
      allowPositionals: true,
    });
    const code = parsed.positionals[0]?.trim();
    if (!code) {
      throw new Error(
        "用法：playcraft playbooks pull <code> [--dir <path>] [--json]",
      );
    }
    const { client } = await createClient(ctx, parsed.values.url);
    const draft = await client.getPlaybookDraft(code);
    const written = await writePlaybookWorkspace(
      parsed.values.dir ?? code,
      draft,
    );
    if (parsed.values.json) {
      writeJson(io, {
        code: draft.code,
        name: draft.name,
        status: draft.status,
        activeVersion: draft.activeVersion,
        hasDraft: draft.hasDraft,
        dir: written.dir,
        files: written.files,
      });
    } else {
      writeLines(io, [
        `Pulled playbook ${draft.code} (${draft.name}) -> ${written.dir}`,
        ...written.files.map((file) => `  - ${file}`),
      ]);
    }
    return 0;
  }

  if (sub === "push") {
    const parsed = parseArgs({
      args: rest,
      options: {
        dir: { type: "string" },
        url: { type: "string" },
        json: { type: "boolean", default: false },
      },
      allowPositionals: true,
    });
    const positionalCode = parsed.positionals[0]?.trim();
    const targetDir = parsed.values.dir ?? positionalCode ?? ".";
    const workspace = await readPlaybookWorkspace(targetDir);
    const code = positionalCode || workspace.code;

    const { client } = await createClient(ctx, parsed.values.url);
    const updated = await client.updatePlaybookDraft(code, workspace.payload);
    if (parsed.values.json) {
      writeJson(io, updated);
    } else {
      writeLines(io, [
        `Pushed draft for ${updated.code} (${updated.name})`,
        `Has Draft: ${updated.hasDraft ? "yes" : "no"}`,
        `Updated:   ${updated.updatedAt}`,
      ]);
    }
    return 0;
  }

  if (sub === "confirm") {
    const parsed = parseArgs({
      args: rest,
      options: {
        url: { type: "string" },
        json: { type: "boolean", default: false },
      },
      allowPositionals: true,
    });
    const stage = parsed.positionals[0]?.trim();
    if (stage !== "requirements" && stage !== "design" && stage !== "develop") {
      throw new Error(
        "用法：playcraft playbooks confirm <requirements|design|develop> [<code>] [--json]",
      );
    }
    let code = parsed.positionals[1]?.trim() ?? "";
    if (!code) {
      const workspace = await readPlaybookWorkspace(".");
      code = workspace.code;
    }
    const { client } = await createClient(ctx, parsed.values.url);
    const updated = await client.confirmPlaybookStage(code, stage);
    if (parsed.values.json) {
      writeJson(io, updated);
    } else {
      io.stdout(
        `Confirmed stage '${stage}' for ${updated.code} (${updated.stages[stage].status})\n`,
      );
    }
    return 0;
  }

  if (sub === "test") {
    const parsed = parseArgs({
      args: rest,
      options: {
        dir: { type: "string" },
        url: { type: "string" },
        json: { type: "boolean", default: false },
      },
      allowPositionals: true,
    });
    const positionalCode = parsed.positionals[0]?.trim();
    let code = positionalCode ?? "";
    let overridePayload: ExternalTestPlaybookRequest | undefined;

    if (parsed.values.dir) {
      const workspace = await readPlaybookWorkspace(parsed.values.dir);
      if (!code) code = workspace.code;
      overridePayload = {
        code: workspace.payload.develop?.code,
        inputSchema: workspace.payload.design?.inputSchema,
        outputSchema: workspace.payload.design?.outputSchema,
        testCases: workspace.payload.testCases,
      };
    }

    if (!code) {
      throw new Error(
        "用法：playcraft playbooks test <code> [--dir <path>] [--json]",
      );
    }

    const { client } = await createClient(ctx, parsed.values.url);
    const result = await client.testPlaybook(code, overridePayload);
    if (parsed.values.json) {
      writeJson(io, result);
    } else {
      const passedCount = result.testResults.filter((r) => r.passed).length;
      writeLines(io, [
        `Test ${code}: ${result.ok ? "PASSED" : "FAILED"}`,
        `Static Check: ${result.staticCheck.ok ? "ok" : `${result.staticCheck.issues.length} issue(s)`}`,
        result.testResults.length === 0
          ? "Test Cases:   0 (compile-only check)"
          : `Test Cases:   ${passedCount}/${result.testResults.length} passed`,
        ...result.staticCheck.issues.map(
          (i) => `  [${i.severity}] ${i.message}`,
        ),
        ...result.testResults
          .filter((r) => !r.passed)
          .map((r) => `  [FAIL] ${r.name}: ${r.errorMessage ?? "mismatch"}`),
      ]);
    }
    return result.ok ? 0 : 1;
  }

  if (sub === "publish") {
    const parsed = parseArgs({
      args: rest,
      options: {
        dir: { type: "string" },
        changelog: { type: "string" },
        url: { type: "string" },
        json: { type: "boolean", default: false },
      },
      allowPositionals: true,
    });
    const positionalCode = parsed.positionals[0]?.trim();
    let code = positionalCode ?? "";

    const { client } = await createClient(ctx, parsed.values.url);

    if (parsed.values.dir) {
      const workspace = await readPlaybookWorkspace(parsed.values.dir);
      if (!code) code = workspace.code;
      await client.updatePlaybookDraft(code, workspace.payload);
    }

    if (!code) {
      throw new Error(
        "用法：playcraft playbooks publish <code> [--dir <path>] [--changelog <msg>] [--json]",
      );
    }

    const published = await client.publishPlaybook(code, {
      changelog: parsed.values.changelog,
    });
    if (parsed.values.json) {
      writeJson(io, published);
    } else {
      writeLines(io, [
        `Published ${published.code} (${published.name})`,
        `Active Version: v${published.activeVersion}`,
        `Updated:        ${published.updatedAt}`,
      ]);
    }
    return 0;
  }

  throw new Error(
    "用法：playcraft playbooks <list|get|create|pull|push|confirm|test|publish> ...（运行 `playcraft --help` 查看帮助）",
  );
}

async function handleRun(args: string[], ctx: CliContext): Promise<number> {
  const { io } = ctx;
  const parsed = parseArgs({
    args,
    options: {
      input: { type: "string" },
      "input-file": { type: "string" },
      version: { type: "string" },
      timeout: { type: "string" },
      wait: { type: "boolean", default: false },
      "poll-interval": { type: "string" },
      url: { type: "string" },
      json: { type: "boolean", default: false },
    },
    allowPositionals: true,
  });

  const code = parsed.positionals[0]?.trim();
  if (!code) {
    throw new Error(
      "用法：playcraft run <code> [--input <json>] [--wait] [--json]",
    );
  }
  if (parsed.values.input && parsed.values["input-file"]) {
    throw new Error("--input 与 --input-file 不能同时指定");
  }

  let inputPayload: Record<string, unknown> | undefined;
  const rawInputText = parsed.values["input-file"]
    ? await readFile(parsed.values["input-file"], "utf8")
    : parsed.values.input;
  if (rawInputText !== undefined) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(rawInputText);
    } catch {
      throw new Error("输入参数必须是合法的 JSON 对象");
    }
    if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
      throw new Error("输入参数必须是 JSON 对象");
    }
    inputPayload = decoded as Record<string, unknown>;
  }

  const version = parseIntegerFlag(parsed.values.version, "version");
  const timeoutMs = parseIntegerFlag(parsed.values.timeout, "timeout");
  const pollIntervalMs = parseIntegerFlag(
    parsed.values["poll-interval"],
    "poll-interval",
  );

  const { client } = await createClient(ctx, parsed.values.url);

  const accepted = await client.submitExecution(code, {
    input: inputPayload,
    version,
    timeoutMs,
  });

  if (!parsed.values.wait) {
    if (parsed.values.json) {
      writeJson(io, accepted);
    } else {
      io.stdout(
        `Execution submitted: ${accepted.executionId}\nStatus: ${accepted.status}\nTraceId: ${accepted.traceId}\n`,
      );
    }
    return 0;
  }

  io.stderr(
    `Submitted execution ${accepted.executionId} (status: ${accepted.status}), waiting...\n`,
  );
  const detail = await client.waitForExecution(accepted.executionId, {
    pollIntervalMs,
    timeoutMs,
    onProgress: (current) => {
      io.stderr(`Execution ${current.id}: ${current.status}\n`);
    },
  });

  if (parsed.values.json) {
    writeJson(io, detail);
  } else {
    writeLines(io, [
      `Execution: ${detail.id}`,
      `Status:    ${detail.status}`,
      `Duration:  ${detail.durationMs ?? "-"}ms`,
      detail.output ? `Output:    ${JSON.stringify(detail.output)}` : null,
      detail.errorMessage ? `Error:     ${detail.errorMessage}` : null,
    ]);
  }

  return detail.status === "succeeded" ? 0 : 1;
}

async function handleExecutions(
  args: string[],
  ctx: CliContext,
): Promise<number> {
  const { io } = ctx;
  const [sub, ...rest] = args;

  if (sub === "list") {
    const parsed = parseArgs({
      args: rest,
      options: {
        playbook: { type: "string" },
        status: { type: "string" },
        "trace-id": { type: "string" },
        keyword: { type: "string" },
        page: { type: "string" },
        "page-size": { type: "string" },
        url: { type: "string" },
        json: { type: "boolean", default: false },
      },
      allowPositionals: false,
    });

    const rawStatus = parsed.values.status?.trim();
    if (
      rawStatus &&
      !PLAYBOOK_EXECUTION_STATUSES.includes(
        rawStatus as PlaybookExecutionStatus,
      )
    ) {
      throw new Error(
        `无效的状态值：${rawStatus}（允许值：${PLAYBOOK_EXECUTION_STATUSES.join(", ")}）`,
      );
    }

    const { client } = await createClient(ctx, parsed.values.url);
    const result = await client.listExecutions({
      playbookCode: parsed.values.playbook,
      status: rawStatus as PlaybookExecutionStatus | undefined,
      traceId: parsed.values["trace-id"],
      keyword: parsed.values.keyword,
      page: parseIntegerFlag(parsed.values.page, "page"),
      pageSize: parseIntegerFlag(parsed.values["page-size"], "page-size"),
    });
    if (parsed.values.json) {
      writeJson(io, result);
    } else if (result.items.length === 0) {
      io.stdout("没有符合条件的执行记录。\n");
    } else {
      for (const item of result.items) {
        const dur = item.durationMs !== null ? `${item.durationMs}ms` : "-";
        io.stdout(
          `${item.id}\t${item.playbookCode}\t${item.status}\t${dur}\t${item.traceId}\t${item.createdAt}\n`,
        );
      }
    }
    return 0;
  }

  if (sub === "logs") {
    const parsed = parseArgs({
      args: rest,
      options: {
        url: { type: "string" },
        json: { type: "boolean", default: false },
      },
      allowPositionals: true,
    });
    const id = parsed.positionals[0]?.trim();
    if (!id) {
      throw new Error("用法：playcraft executions logs <id> [--json]");
    }
    const { client } = await createClient(ctx, parsed.values.url);
    const detail = await client.getExecution(id);
    if (parsed.values.json) {
      writeJson(io, {
        executionId: detail.id,
        traceId: detail.traceId,
        playbookCode: detail.playbookCode,
        status: detail.status,
        errorCode: detail.errorCode,
        errorMessage: detail.errorMessage,
        logs: detail.logs,
      });
    } else if (detail.logs.length === 0) {
      writeLines(io, [
        `Execution ${detail.id} (${detail.status}) has no logs.`,
        detail.errorMessage ? `Error: ${detail.errorMessage}` : null,
      ]);
    } else {
      for (const entry of detail.logs) {
        const dataPart =
          entry.data !== undefined ? ` ${JSON.stringify(entry.data)}` : "";
        io.stdout(
          `${entry.timestamp} [${entry.level.toUpperCase()}] ${entry.message}${dataPart}\n`,
        );
      }
      if (detail.errorMessage) {
        io.stdout(`Error: ${detail.errorMessage}\n`);
      }
    }
    return 0;
  }

  if (sub !== "get" && sub !== "cancel") {
    throw new Error(
      "用法：playcraft executions <list|get|logs|cancel> ...（运行 `playcraft --help` 查看帮助）",
    );
  }

  const parsed = parseArgs({
    args: rest,
    options: {
      url: { type: "string" },
      json: { type: "boolean", default: false },
    },
    allowPositionals: true,
  });
  const id = parsed.positionals[0]?.trim();
  if (!id) {
    throw new Error(`用法：playcraft executions ${sub} <id> [--json]`);
  }

  const { client } = await createClient(ctx, parsed.values.url);

  const detail =
    sub === "get"
      ? await client.getExecution(id)
      : await client.cancelExecution(id);

  if (parsed.values.json) {
    writeJson(io, detail);
  } else {
    writeLines(io, [
      `Execution: ${detail.id}`,
      `Playbook:  ${detail.playbookCode}`,
      `Status:    ${detail.status}`,
      `Duration:  ${detail.durationMs ?? "-"}ms`,
      detail.output ? `Output:    ${JSON.stringify(detail.output)}` : null,
      detail.errorMessage ? `Error:     ${detail.errorMessage}` : null,
    ]);
  }
  return 0;
}

async function handleConfig(args: string[], ctx: CliContext): Promise<number> {
  const { io, configDir } = ctx;
  const [sub, ...rest] = args;
  if (sub === "set-url") {
    const parsed = parseArgs({
      args: rest,
      options: {
        json: { type: "boolean", default: false },
      },
      allowPositionals: true,
    });
    const rawUrl = parsed.positionals[0]?.trim();
    if (!rawUrl) {
      throw new Error("用法：playcraft config set-url <url> [--json]");
    }
    const normalized = await setDefaultServerUrl(configDir, rawUrl);
    if (parsed.values.json) {
      writeJson(io, {
        defaultUrl: normalized,
        configPath: configFilePath(configDir),
      });
    } else {
      io.stdout(`默认服务地址已设置为：${normalized}\n`);
    }
    return 0;
  }

  if (sub === "show") {
    const parsed = parseArgs({
      args: rest,
      options: {
        json: { type: "boolean", default: false },
      },
      allowPositionals: false,
    });
    const cfg = await loadCliConfig(configDir);
    if (parsed.values.json) {
      writeJson(io, {
        defaultUrl: cfg.defaultUrl ?? null,
        configPath: configFilePath(configDir),
      });
    } else {
      writeLines(io, [
        `Default URL: ${cfg.defaultUrl ?? "(not set)"}`,
        `Config Path: ${configFilePath(configDir)}`,
      ]);
    }
    return 0;
  }

  throw new Error(
    "用法：playcraft config <set-url|show> ...（运行 `playcraft --help` 查看帮助）",
  );
}

async function handleUpdate(args: string[], ctx: CliContext): Promise<number> {
  const { io, env, configDir } = ctx;
  const parsed = parseArgs({
    args,
    options: {
      check: { type: "boolean", default: false },
      later: { type: "boolean", default: false },
      hours: { type: "string" },
      skip: { type: "boolean", default: false },
      url: { type: "string" },
      json: { type: "boolean", default: false },
    },
    allowPositionals: false,
  });

  if (
    [parsed.values.check, parsed.values.later, parsed.values.skip].filter(
      Boolean,
    ).length > 1
  ) {
    throw new Error("--check、--later 与 --skip 不能同时指定");
  }

  if (parsed.values.later) {
    const hours =
      parseIntegerFlag(parsed.values.hours, "hours") ??
      DEFAULT_REMIND_LATER_HOURS;
    const result = await snoozeCliUpdate(configDir, hours);
    if (parsed.values.json) {
      writeJson(io, { action: "later", ...result });
    } else {
      io.stdout(
        `Update reminder snoozed for ${result.hours}h (until ${result.remindAfter}).\n`,
      );
    }
    return 0;
  }

  const cfg = await loadCliConfig(configDir);
  const baseUrl = normalizeBaseUrl(
    parsed.values.url?.trim() ||
      env.PLAYCRAFT_URL?.trim() ||
      cfg.defaultUrl ||
      DEFAULT_PLAYCRAFT_URL,
  );

  if (parsed.values.skip) {
    const result = await skipCliUpdate({
      baseUrl,
      configDir,
      fetch: io.fetch,
    });
    if (parsed.values.json) {
      writeJson(io, { action: "skip", ...result });
    } else {
      io.stdout("Skipped current CLI/Skill server version.\n");
    }
    return 0;
  }

  if (parsed.values.check) {
    const result = await checkForCliUpdates({
      baseUrl,
      configDir,
      fetch: io.fetch,
      ignoreThrottle: true,
    });
    if (parsed.values.json) {
      writeJson(io, result);
    } else if (!result.cliUpdateAvailable && !result.skillUpdateAvailable) {
      io.stdout("Playcraft CLI and Skill are up to date.\n");
    } else {
      const targets = [
        result.cliUpdateAvailable ? "CLI" : null,
        result.skillUpdateAvailable ? "Skill" : null,
      ].filter((t): t is string => t !== null);
      writeLines(io, [
        `Update available: ${targets.join(" & ")}`,
        "  - Update now:   playcraft update",
        "  - Remind later: playcraft update --later",
        "  - Skip version: playcraft update --skip",
      ]);
    }
    return 0;
  }

  const result = await applyCliUpdates({
    baseUrl,
    configDir,
    fetch: io.fetch,
  });
  if (parsed.values.json) {
    writeJson(io, { action: "update", ...result });
  } else if (!result.updatedCli && !result.updatedSkill) {
    io.stdout("Playcraft CLI and Skill are already up to date.\n");
  } else {
    writeLines(io, [
      `CLI:   ${result.updatedCli ? "updated" : "up to date"}`,
      `Skill: ${result.updatedSkill ? `updated (${result.updatedSkillPaths.length} installed path(s))` : "up to date"}`,
      ...result.updatedSkillPaths.map((p) => `  - ${p}`),
      ...result.skippedMissingSkillPaths.map(
        (p) => `  - skipped missing: ${p}`,
      ),
    ]);
  }
  return 0;
}
