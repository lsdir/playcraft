---
name: playcraft
description: >
  Discover, execute, troubleshoot, and develop Playcraft playbooks from the
  command line using the `playcraft` CLI. Use whenever the user asks to list or
  inspect playbooks, run a playbook, inspect execution history/logs, cancel a
  running execution, or pull/edit/verify/publish playbook code locally.
---

# Playcraft CLI Skill

Use the `playcraft` CLI to interact with a Playcraft server on behalf of the
user. Always pass `--json` so stdout contains strict machine-readable JSON
(progress and errors are written to stderr).

## 1. Check Authentication First

Before running playbooks or authoring commands, verify the active identity:

```bash
playcraft whoami --json
```

- If `whoami` succeeds, inspect `authType`, `tenant`, and `permissions`.
- If `whoami` fails with `401` or reports missing credentials, ask the user to
  run `playcraft login` in their terminal (browser OAuth 2.0 PKCE approval) or
  configure `PLAYCRAFT_URL` + `PLAYCRAFT_API_KEY`. Never invent credentials.

## 2. Discover Playbooks and Read Input Schema

Never guess a playbook's code or input parameters:

```bash
# List available published playbooks (supports --keyword, --page, --page-size)
playcraft playbooks list --json

# Read exact inputSchema and outputSchema before running
playcraft playbooks get <playbook-code> --json
```

Check `inputSchema.required` and property types carefully before constructing
the `--input` JSON payload. If required user inputs are missing, ask the user
instead of guessing.

## 3. Execute Playbooks & Troubleshoot Executions

### Run and wait for completion (preferred for interactive tasks)

```bash
playcraft run <playbook-code> --input '{"key":"value"}' --wait --json
```

- For large JSON payloads, write a temp file and pass `--input-file <path>`.
- Optional flags: `--version <n>`, `--timeout <ms>`, `--poll-interval <ms>`.
- Exit `0` = `succeeded` (`output` in stdout JSON); exit `1` = `failed`/`cancelled`
  or API error (`error` JSON in stderr).

### Inspect execution history, details, logs, or cancel

```bash
# List recent executions (filter by --playbook, --status, --trace-id, --keyword)
playcraft executions list --playbook <playbook-code> --status failed --json

# Inspect full execution detail (input, output, errorMessage, logs)
playcraft executions get <execution-id> --json

# Inspect execution logs directly
playcraft executions logs <execution-id> --json

# Cancel an in-flight execution
playcraft executions cancel <execution-id> --json
```

## 4. Local Playbook Authoring Workflow (OAuth User + `playbook:write`)

Playbooks follow 5 stages: `requirements` → `design` → `develop` → `test` → `release`.
Modifying any stage resets that stage and all downstream stages to `pending`.

```bash
# Discover available dependencies first (connectors, models, sub-playbooks)
playcraft connectors list --json
playcraft models list --json
playcraft playbooks list --json

# Optional: create a draft connector shell (requires connector:write; configure secrets/auth headers in the Web Console)
playcraft connectors create <connector-code> --name "Display Name" --description "Optional summary" --json

# 0. Optional: create a new playbook draft and initialize local files
playcraft playbooks create <playbook-code> --name "Display Name" --description "Optional summary" --dir ./<playbook-code> --json

# 1. Or pull an existing playbook into local files (playbook.json, index.ts, REQUIREMENTS.md)
#    playbook.json holds inputSchema, outputSchema, dependencies, optional diagram (two-layer Mermaid), and testCases
playcraft playbooks pull <playbook-code> --dir ./<playbook-code> --json

# 2. Edit REQUIREMENTS.md, index.ts, or playbook.json locally

# 3. Push local changes to server draft
playcraft playbooks push <playbook-code> --dir ./<playbook-code> --json

# 4. Confirm requirements, design, and develop stage gates
playcraft playbooks confirm requirements <playbook-code> --json
playcraft playbooks confirm design <playbook-code> --json
playcraft playbooks confirm develop <playbook-code> --json

# 5. Run cloud static check + sandbox test cases (0 cases = compile-only pass)
playcraft playbooks test <playbook-code> --dir ./<playbook-code> --json

# 6. Publish a new immutable version (enforces all 4 stages passed)
playcraft playbooks publish <playbook-code> --changelog "Describe change" --json
```

### `playbook.json` `diagram` Contract (Two-Layer Mermaid + Summaries)

When authoring `playbook.json`, include `diagram` following the exact contract
expected by the Playcraft console (so clicking nodes drills down cleanly and
every layer has a PPT-style explanation):

```json
{
  "diagram": {
    "overview": "flowchart LR\n  Start([\"输入\"]) --> S1[\"1. 校验与清洗\"]\n  S1 --> S2[\"2. 核心处理\"]\n  S2 --> End([\"输出\"])",
    "summary": "- **核心意图**：1 句话点明整条流程解决的问题。\n- **关键规则 / 分支**：2～4 条要点说明核心处理逻辑、关键分支、默认值或外部依赖。\n- **异常与边界**：说明非法输入、错误码或早退/跳过策略。",
    "details": [
      {
        "nodeId": "S1",
        "title": "1. 校验与清洗",
        "summary": "- **核心意图**：1 句话点明该阶段职责。\n- **关键规则 / 分支**：2～4 条要点说明内部判断与处理步骤。\n- **异常与边界**：说明本阶段的错误出口或跳过策略。",
        "mermaid": "flowchart TD\n  A([\"原始输入\"]) --> B{\"合法?\"}\n  B -- 否 --> E([\"返回错误\"])\n  B -- 是 --> C[\"标准化字段\"]"
      }
    ]
  }
}
```

Rules:
- **4 unified node shapes**: `(["..."])` capsule for start/end/error exits, `["..."]` rectangle for processing stages, `{"..."}` diamond for decisions, `[["..."]]` subroutine box for external dependencies (connectors / models / sub-playbooks).
- **Layer 1 `overview`**: must use `flowchart LR`; abstract to 4–6 main stage nodes (excluding start/end capsules); no loops, per-field checks, or timeout fallbacks; concise labels (≤ 12 chars); simple IDs (`S1`, `S2`, `S3`, ...).
- **Layer 2 `details`**: generate one `flowchart TD` sub-diagram (3–8 nodes) per key stage node; `nodeId` must strictly match the node ID in `overview`; do **not** include Markdown code fences (`` ``` ``) inside `mermaid`.
- **One diagram, one summary (required when `diagram` is present)**: provide `summary` for `overview` and `details[].summary` for every sub-diagram using concise Chinese Markdown (no `#` headings) with the three PPT-style bullets above (`**核心意图**`, `**关键规则 / 分支**`, `**异常与边界**`).

## 5. Configuration & Session Management

```bash
playcraft config show --json
playcraft config set-url https://your-playcraft-host
playcraft login
playcraft logout
```

## 6. Handling CLI & Skill Updates (Ask the User First)

The CLI checks `GET /api/cli/manifest` at most once per hour using local state
in `~/.config/playcraft/install-state.json` (never stored on the server) and
**never** overwrites local files automatically.

If a command's `stderr` contains an `updateAvailable` JSON notice (or text
mentioning `Update available`), **ask the user how to proceed before running
any update command**:

1. **立即更新（Update now）** → `playcraft update --json`
2. **稍后更新（Remind later, 24h）** → `playcraft update --later --json`
3. **跳过此版本（Skip this version）** → `playcraft update --skip --json`

Set `PLAYCRAFT_NO_UPDATE_CHECK=1` to disable update checks in CI or pinned
environments.
