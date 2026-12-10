**English** | [简体中文](README.zh-CN.md)

# agentic-function

**Natural language in, executable functions out — a remote execution layer for
agents.**

## Why this exists

An agent working on a repeated task re-derives the same procedure every time: it
reasons, calls a tool, reads the result, reasons again, calls the next tool. That
chain has three costs that compound as a workflow matures.

- **It is expensive.** Every step is a model round-trip. A procedure that runs
  daily pays the full reasoning cost daily, even though it never changes.
- **It is not stable.** The same intent can take a slightly different path on a
  different day. When the output matters, "usually the same" is a defect.
- **It is opaque.** What actually ran is a transcript, not code. Nobody can read
  it, review it before it runs, version it, fix the broken branch, or alert on
  it.

The usual answer is to hand-write a tool. But the tools an agent needs are
discovered in the middle of the work, not designed up front, and writing one by
hand for every recurring intent does not keep up.

## The idea

Let the intent itself become the function.

```
natural language intent
        │  authored once
        ▼
executable function   ← readable, reviewable before it runs
        │  registered
        ▼
callable interface    ← callers discover and invoke it by name
        │  invoked
        ▼
remote execution      ← plain code runs, the run is recorded
```

The reasoning happens once, at authoring time. Execution is plain code running
remotely.

That makes the callable surface dynamic. A conventional tool service publishes a
fixed set of capabilities at startup. Here the exposure layer grows at runtime:
a new intent becomes a new callable function, without redeploying anything.

| | A conventional static tool service | agentic-function |
|---|---|---|
| Callable surface | Fixed at startup | Grows as intents are expressed |
| Function author | A developer | Generated, reviewed as code |
| Execution | Built-in server logic | A stored, inspectable script |
| Changing it | Redeploy the service | Update or version the function |
| Workflow cost | A chain of model round-trips | One call, plus one-time authoring |

## What this buys a team

- **Stability.** The same function for the same intent. Determinism is the
  default, not a property you hope the model preserves.
- **Explainability.** The script *is* the explanation. You can read what will
  run before it runs, instead of inferring it from a transcript afterwards.
- **Operability.** Generated functions are ordinary code: diff them, review
  them, version them, instrument them, roll them back, fix the branch that broke
  last Tuesday.
- **Lower token spend.** A recurring workflow costs one call instead of a chain
  of reasoning steps. The saving scales with how often it repeats.

## Who it is for

Teams that depend on agents doing real work repeatedly, and therefore need the
execution layer to behave like infrastructure rather than improvisation:

- recurring multi-step workflows, where per-run cost and variance matter
- environments that require an auditable record of what ran
- operators who need to inspect, patch, or roll back agent behaviour
- cost-sensitive workloads where reasoning tokens are the dominant expense

## Who it is not for

- one-off exploratory tasks, where authoring a function costs more than the work
- workflows already served by a single deterministic call
- settings where nobody owns the running system — generated code still needs an
  owner

## Vocabulary

- **Intent** — what the agent wants done, expressed in natural language.
- **Function** — the executable script that intent compiles into; the unit the
  platform stores, exposes, and runs.
- **Exposure layer** — the simple interface through which callers discover and
  invoke functions as the catalog grows at runtime.
- **Execution layer** — the platform's role: run functions remotely, on behalf of
  an agent, with a record of what ran.

## Working in this repository

Read [`AGENTS.md`](AGENTS.md) before changing anything. It defines the layout,
the skill conventions, and how changes are verified.

The architecture baseline is in [`docs/architecture.md`](docs/architecture.md).
