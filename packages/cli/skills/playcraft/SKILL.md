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

Pull, edit, verify in the cloud sandbox, and publish playbooks directly from
the local workspace (requires OAuth user login with `playbook:write`; App
Credentials cannot edit or publish playbooks):

```bash
# 1. Pull playbook into local files (playbook.json, index.ts, SOP.md)
playcraft playbooks pull <playbook-code> --dir ./<playbook-code> --json

# 2. Edit index.ts, SOP.md, or playbook.json locally

# 3. Verify local changes via cloud static check + sandbox test cases (exit 0 = passed)
playcraft playbooks verify <playbook-code> --dir ./<playbook-code> --json

# 4. Push local changes to server draft
playcraft playbooks push <playbook-code> --dir ./<playbook-code> --json

# 5. Publish a new immutable version (pass --dir to push & publish in one step)
playcraft playbooks publish <playbook-code> --dir ./<playbook-code> --changelog "Describe change" --json
```

## 5. Configuration & Session Management

```bash
playcraft config show --json
playcraft config set-url https://your-playcraft-host
playcraft login
playcraft logout
```
