import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "../errors.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../../..");
const DEFAULT_CLI_BUNDLE_PATH = path.join(
  REPO_ROOT,
  "packages/cli/dist/playcraft.mjs",
);
const DEFAULT_SKILL_PATH = path.join(
  REPO_ROOT,
  "packages/cli/skills/playcraft/SKILL.md",
);

const SAFE_ORIGIN_RE = /^https?:\/\/[A-Za-z0-9._:-]+$/;

export interface CliDistributionRoutesOptions {
  readonly cliBundlePath?: string;
  readonly skillPath?: string;
  readonly isProduction?: boolean;
  readonly trustProxy?: boolean;
}

function parseSafeOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    const origin = parsed.origin;
    return SAFE_ORIGIN_RE.test(origin) ? origin : null;
  } catch {
    return null;
  }
}

function firstHeaderValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return (value[0] ?? "").trim();
  if (typeof value === "string") return (value.split(",")[0] ?? "").trim();
  return "";
}

function resolvePublicOrigin(
  request: FastifyRequest,
  options: { readonly isProduction: boolean; readonly trustProxy: boolean },
): string {
  const canTrustForwarded = !options.isProduction || options.trustProxy;
  if (canTrustForwarded) {
    const forwardedHost = firstHeaderValue(request.headers["x-forwarded-host"]);
    const forwardedProto = firstHeaderValue(
      request.headers["x-forwarded-proto"],
    );
    if (forwardedHost) {
      const proto =
        forwardedProto === "https" || forwardedProto === "http"
          ? forwardedProto
          : request.protocol;
      const candidate = parseSafeOrigin(`${proto}://${forwardedHost}`);
      if (candidate) {
        return candidate;
      }
    }
  }

  const host = firstHeaderValue(request.headers.host) || "localhost:3000";
  const fallback = parseSafeOrigin(`${request.protocol}://${host}`);
  return fallback ?? "http://localhost:3000";
}

function renderInstallScript(baseUrl: string): string {
  return `#!/usr/bin/env sh
set -eu

BASE_URL='${baseUrl}'
BIN_DIR="\${PLAYCRAFT_INSTALL_BIN_DIR:-\$HOME/.local/bin}"
CONFIG_DIR="\${PLAYCRAFT_CONFIG_DIR:-\$HOME/.config/playcraft}"
BIN_PATH="\$BIN_DIR/playcraft"
SKILL_BACKUP_PATH="\$CONFIG_DIR/SKILL.md"

SCOPE="\${PLAYCRAFT_SKILL_SCOPE:-}"
AGENTS="\${PLAYCRAFT_SKILL_AGENTS:-}"
NON_INTERACTIVE="\${PLAYCRAFT_YES:-0}"

while [ "\$#" -gt 0 ]; do
  case "\$1" in
    -y|--yes)
      NON_INTERACTIVE=1
      shift
      ;;
    --scope)
      [ "\$#" -ge 2 ] || { echo "Error: --scope requires a value (global|project|skip)" >&2; exit 1; }
      SCOPE="\$2"
      shift 2
      ;;
    --scope=*)
      SCOPE="\${1#*=}"
      shift
      ;;
    --agents|--agent)
      [ "\$#" -ge 2 ] || { echo "Error: --agents requires a comma-separated list" >&2; exit 1; }
      AGENTS="\$2"
      shift 2
      ;;
    --agents=*|--agent=*)
      AGENTS="\${1#*=}"
      shift
      ;;
    --skip-skill)
      SCOPE="skip"
      shift
      ;;
    -h|--help)
      cat <<'EOF'
Playcraft CLI & Agent Skill Installer

Options:
  --scope <global|project|skip>   Skill installation scope
  --agents <list>                 Comma-separated: detected,all,claude,codex,cursor,antigravity,agents
  -y, --yes                       Non-interactive mode (accept defaults)
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: \$1" >&2
      exit 1
      ;;
  esac
done

if [ "\${PLAYCRAFT_SKIP_SKILL:-0}" = "1" ]; then
  SCOPE="skip"
fi

if ! command -v curl >/dev/null 2>&1; then
  echo "Error: curl is required to install Playcraft CLI." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js >= 24 is required to run Playcraft CLI." >&2
  exit 1
fi

NODE_MAJOR="\$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "\$NODE_MAJOR" -lt 24 ]; then
  echo "Error: Node.js >= 24 is required (detected \$(node -v))." >&2
  exit 1
fi

mkdir -p "\$BIN_DIR" "\$CONFIG_DIR"
chmod 700 "\$CONFIG_DIR" 2>/dev/null || true

TMP_BIN="\$BIN_PATH.tmp.\$\$"
echo "Downloading Playcraft CLI from \$BASE_URL ..."
curl -fsSL "\$BASE_URL/api/cli/playcraft.mjs" -o "\$TMP_BIN"
chmod 755 "\$TMP_BIN"
mv "\$TMP_BIN" "\$BIN_PATH"

echo "Configuring default Playcraft server: \$BASE_URL"
PLAYCRAFT_CONFIG_DIR="\$CONFIG_DIR" "\$BIN_PATH" config set-url "\$BASE_URL" >/dev/null

IS_INTERACTIVE=0
TTY_IN="\${PLAYCRAFT_TTY_IN:-/dev/tty}"
if [ "\$NON_INTERACTIVE" != "1" ]; then
  if [ "\$TTY_IN" = "-" ]; then
    IS_INTERACTIVE=1
  elif [ -n "\${PLAYCRAFT_TTY_IN:-}" ] && [ -r "\$TTY_IN" ]; then
    IS_INTERACTIVE=1
  elif [ -t 1 ] && [ -r /dev/tty ]; then
    IS_INTERACTIVE=1
  fi
fi
if [ "\$IS_INTERACTIVE" = "1" ]; then
  if [ "\$TTY_IN" = "-" ]; then
    exec 3<&0
  else
    exec 3< "\$TTY_IN"
  fi
fi

INSTALLED_SKILLS=""
INSTALLED_SKILL_PATHS=""
INSTALLED_KEYS="|"
install_skill_to() {
  target_dir="\$1/playcraft"
  case "\$INSTALLED_KEYS" in
    *"|\$target_dir|"*) return 0 ;;
  esac
  mkdir -p "\$target_dir"
  cp "\$SKILL_BACKUP_PATH" "\$target_dir/SKILL.md"
  INSTALLED_KEYS="\${INSTALLED_KEYS}\${target_dir}|"
  INSTALLED_SKILLS="\${INSTALLED_SKILLS}  - \$target_dir/SKILL.md\n"
  INSTALLED_SKILL_PATHS="\${INSTALLED_SKILL_PATHS}\${target_dir}/SKILL.md\n"
}

resolve_agent_dir() {
  scope_arg="\$1"
  agent_arg="\$2"
  if [ "\$scope_arg" = "project" ]; then
    case "\$agent_arg" in
      claude) echo "\$PWD/.claude/skills" ;;
      codex) echo "\$PWD/.codex/skills" ;;
      cursor) echo "\$PWD/.cursor/skills" ;;
      antigravity|agents) echo "\$PWD/.agents/skills" ;;
      *) return 1 ;;
    esac
  else
    case "\$agent_arg" in
      claude) echo "\$HOME/.claude/skills" ;;
      codex) echo "\$HOME/.codex/skills" ;;
      cursor) echo "\$HOME/.cursor/skills" ;;
      antigravity) echo "\$HOME/.gemini/antigravity/skills" ;;
      agents) echo "\$HOME/.agents/skills" ;;
      *) return 1 ;;
    esac
  fi
}

agent_detected() {
  case "\$1" in
    claude) [ -d "\$HOME/.claude" ] ;;
    codex) [ -d "\$HOME/.codex" ] ;;
    cursor) [ -d "\$HOME/.cursor" ] ;;
    antigravity) [ -d "\$HOME/.gemini/antigravity" ] ;;
    agents) [ -d "\$HOME/.agents" ] ;;
    *) return 1 ;;
  esac
}

if [ -n "\${PLAYCRAFT_SKILL_DIRS:-}" ] && [ "\$SCOPE" != "skip" ]; then
  TMP_SKILL="\$SKILL_BACKUP_PATH.tmp.\$\$"
  curl -fsSL "\$BASE_URL/api/cli/SKILL.md" -o "\$TMP_SKILL"
  mv "\$TMP_SKILL" "\$SKILL_BACKUP_PATH"
  OLD_IFS="\$IFS"
  IFS=':'
  for dir in \$PLAYCRAFT_SKILL_DIRS; do
    [ -n "\$dir" ] && install_skill_to "\$dir"
  done
  IFS="\$OLD_IFS"
elif [ "\$SCOPE" != "skip" ]; then
  if [ -z "\$SCOPE" ]; then
    if [ "\$IS_INTERACTIVE" = "1" ]; then
      echo ""
      echo "Install Playcraft Agent Skill:"
      echo "  1) Global (all projects, default)"
      echo "  2) Project (current directory: \$PWD)"
      echo "  3) Skip Skill installation"
      printf "Select scope [1]: "
      read -r scope_choice <&3 || scope_choice=""
      case "\$scope_choice" in
        ""|1|global) SCOPE="global" ;;
        2|project) SCOPE="project" ;;
        3|skip) SCOPE="skip" ;;
        *)
          echo "Invalid selection '\$scope_choice', defaulting to global."
          SCOPE="global"
          ;;
      esac
    else
      SCOPE="global"
    fi
  fi

  case "\$SCOPE" in
    global|project|skip) ;;
    *)
      echo "Error: invalid --scope '\$SCOPE' (expected global, project, or skip)" >&2
      exit 1
      ;;
  esac

  if [ "\$SCOPE" != "skip" ]; then
    TMP_SKILL="\$SKILL_BACKUP_PATH.tmp.\$\$"
    curl -fsSL "\$BASE_URL/api/cli/SKILL.md" -o "\$TMP_SKILL"
    mv "\$TMP_SKILL" "\$SKILL_BACKUP_PATH"

    if [ -z "\$AGENTS" ]; then
      if [ "\$IS_INTERACTIVE" = "1" ]; then
        echo ""
        echo "Select target AI Agents (comma-separated, Enter for default):"
        if [ "\$SCOPE" = "project" ]; then
          echo "  0) All detected agents / .agents (default)"
        else
          echo "  0) All detected agents (default)"
        fi
        for item in "1:claude:Claude Code" "2:codex:Codex" "3:cursor:Cursor" "4:antigravity:Antigravity" "5:agents:Generic (.agents)"; do
          num="\${item%%:*}"
          rest="\${item#*:}"
          key="\${rest%%:*}"
          label="\${rest#*:}"
          dir_preview="\$(resolve_agent_dir "\$SCOPE" "\$key")"
          tag=""
          if agent_detected "\$key"; then
            tag=" [detected]"
          fi
          printf "  %s) %-18s (%s)%s\\n" "\$num" "\$label" "\$dir_preview" "\$tag"
        done
        printf "Select agents [0]: "
        read -r agent_choice <&3 || agent_choice=""
        if [ -z "\$agent_choice" ] || [ "\$agent_choice" = "0" ]; then
          AGENTS="detected"
        else
          AGENTS=""
          OLD_IFS="\$IFS"
          IFS=', '
          for tok in \$agent_choice; do
            case "\$tok" in
              0|detected) AGENTS="\${AGENTS:+\$AGENTS,}detected" ;;
              1|claude) AGENTS="\${AGENTS:+\$AGENTS,}claude" ;;
              2|codex) AGENTS="\${AGENTS:+\$AGENTS,}codex" ;;
              3|cursor) AGENTS="\${AGENTS:+\$AGENTS,}cursor" ;;
              4|antigravity) AGENTS="\${AGENTS:+\$AGENTS,}antigravity" ;;
              5|agents) AGENTS="\${AGENTS:+\$AGENTS,}agents" ;;
              all) AGENTS="\${AGENTS:+\$AGENTS,}all" ;;
            esac
          done
          IFS="\$OLD_IFS"
          [ -n "\$AGENTS" ] || AGENTS="detected"
        fi
      else
        AGENTS="detected"
      fi
    fi

    OLD_IFS="\$IFS"
    IFS=','
    for entry in \$AGENTS; do
      case "\$entry" in
        all)
          for a in claude codex cursor antigravity agents; do
            install_skill_to "\$(resolve_agent_dir "\$SCOPE" "\$a")"
          done
          ;;
        detected)
          found_any=0
          for a in claude codex cursor antigravity agents; do
            if agent_detected "\$a"; then
              found_any=1
              install_skill_to "\$(resolve_agent_dir "\$SCOPE" "\$a")"
            fi
          done
          if [ "\$found_any" = "0" ] && [ "\$SCOPE" = "project" ]; then
            install_skill_to "\$(resolve_agent_dir project agents)"
          fi
          ;;
        claude|codex|cursor|antigravity|agents)
          install_skill_to "\$(resolve_agent_dir "\$SCOPE" "\$entry")"
          ;;
        "") ;;
        *)
          echo "Error: unknown agent '\$entry' (expected claude, codex, cursor, antigravity, agents, detected, or all)" >&2
          exit 1
          ;;
      esac
    done
    IFS="\$OLD_IFS"
  fi
fi

if [ "\$IS_INTERACTIVE" = "1" ]; then
  exec 3<&-
fi

STATE_PATH="\$CONFIG_DIR/install-state.json"
PC_STATE_PATH="\$STATE_PATH" PC_BIN_PATH="\$BIN_PATH" PC_SKILL_BACKUP="\$SKILL_BACKUP_PATH" PC_SKILL_PATHS="\$INSTALLED_SKILL_PATHS" node -e '
const crypto = require("node:crypto");
const fs = require("node:fs");
const statePath = process.env.PC_STATE_PATH;
const binPath = process.env.PC_BIN_PATH;
const skillBackup = process.env.PC_SKILL_BACKUP;
const addedSkills = (process.env.PC_SKILL_PATHS || "").split("\\n").map((s) => s.trim()).filter(Boolean);
const sha256File = (p) => {
  try { return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex"); } catch { return null; }
};
let prev = {};
try { prev = JSON.parse(fs.readFileSync(statePath, "utf8")) || {}; } catch {}
const prevSkills = Array.isArray(prev.skillPaths) ? prev.skillPaths.filter((s) => typeof s === "string" && s.trim()) : [];
const skillPaths = [...new Set([...prevSkills, ...addedSkills])];
const next = {
  binPath,
  cliSha256: sha256File(binPath) || prev.cliSha256 || null,
  skillSha256: sha256File(skillBackup) || prev.skillSha256 || null,
  skillPaths,
  lastCheckedAt: new Date().toISOString(),
};
fs.writeFileSync(statePath, JSON.stringify(next, null, 2) + "\\n", "utf8");
' 2>/dev/null || true

if [ -n "\$INSTALLED_SKILLS" ]; then
  echo ""
  echo "Installed Playcraft Agent Skill:"
  printf "%b" "\$INSTALLED_SKILLS"
elif [ "\$SCOPE" != "skip" ]; then
  echo ""
  echo "Saved Playcraft Agent Skill to: \$SKILL_BACKUP_PATH"
  echo "Copy it into your AI Agent's skills directory (e.g. ~/.claude/skills/playcraft/SKILL.md)."
fi

echo ""
echo "Playcraft CLI installed to: \$BIN_PATH"
case ":\$PATH:" in
  *":\$BIN_DIR:"*) ;;
  *)
    echo "Note: \$BIN_DIR is not in your PATH. Add it to your shell profile:"
    echo "  export PATH=\"\$BIN_DIR:\\\$PATH\""
    ;;
esac
echo ""
echo "Next step: run 'playcraft login' to authorize this device in your browser."
`;
}

async function serveStaticDistributionFile(
  filePath: string,
  contentType: string,
  notFoundCode: string,
  notFoundMessage: string,
  reply: FastifyReply,
): Promise<string> {
  try {
    const content = await readFile(filePath, "utf8");
    reply
      .header("Content-Type", contentType)
      .header("Cache-Control", "no-cache");
    return content;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      throw new AppError(503, notFoundCode, notFoundMessage);
    }
    throw error;
  }
}

interface CachedManifestEntry {
  mtimeMs: number;
  size: number;
  sha256: string;
}

const manifestCache = new Map<string, CachedManifestEntry>();

async function computeFileDigest(
  filePath: string,
  notFoundCode: string,
  notFoundMessage: string,
): Promise<{ sha256: string; size: number }> {
  let info: { mtimeMs: number; size: number };
  try {
    info = await stat(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      throw new AppError(503, notFoundCode, notFoundMessage);
    }
    throw error;
  }

  const cached = manifestCache.get(filePath);
  if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
    return { sha256: cached.sha256, size: cached.size };
  }

  const buffer = await readFile(filePath);
  const sha256 = createHash("sha256").update(buffer).digest("hex");
  manifestCache.set(filePath, {
    mtimeMs: info.mtimeMs,
    size: info.size,
    sha256,
  });
  return { sha256, size: info.size };
}

export function registerCliDistributionRoutes(
  app: FastifyInstance,
  options: CliDistributionRoutesOptions = {},
): void {
  const cliBundlePath = options.cliBundlePath ?? DEFAULT_CLI_BUNDLE_PATH;
  const skillPath = options.skillPath ?? DEFAULT_SKILL_PATH;
  const isProduction = options.isProduction ?? false;
  const trustProxy = options.trustProxy ?? false;

  app.get("/api/cli/manifest", async (_request, reply) => {
    const [cli, skill] = await Promise.all([
      computeFileDigest(
        cliBundlePath,
        "CLI_BUNDLE_UNAVAILABLE",
        "CLI 产物尚未构建，请先在服务端执行 pnpm --filter @pc/cli build",
      ),
      computeFileDigest(
        skillPath,
        "CLI_SKILL_UNAVAILABLE",
        "Agent Skill 文档未找到",
      ),
    ]);
    reply.header("Cache-Control", "no-cache");
    return {
      cli: {
        sha256: cli.sha256,
        size: cli.size,
        url: "/api/cli/playcraft.mjs",
      },
      skill: {
        sha256: skill.sha256,
        size: skill.size,
        url: "/api/cli/SKILL.md",
      },
    };
  });

  app.get("/api/cli/install.sh", async (request, reply) => {
    const origin = resolvePublicOrigin(request, { isProduction, trustProxy });
    reply
      .header("Content-Type", "text/x-shellscript; charset=utf-8")
      .header("Cache-Control", "no-cache");
    return renderInstallScript(origin);
  });

  app.get("/api/cli/playcraft.mjs", (_request, reply) =>
    serveStaticDistributionFile(
      cliBundlePath,
      "text/javascript; charset=utf-8",
      "CLI_BUNDLE_UNAVAILABLE",
      "CLI 产物尚未构建，请先在服务端执行 pnpm --filter @pc/cli build",
      reply,
    ),
  );

  app.get("/api/cli/SKILL.md", (_request, reply) =>
    serveStaticDistributionFile(
      skillPath,
      "text/markdown; charset=utf-8",
      "CLI_SKILL_UNAVAILABLE",
      "Agent Skill 文档未找到",
      reply,
    ),
  );
}
