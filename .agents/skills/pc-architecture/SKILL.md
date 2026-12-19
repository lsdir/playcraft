---
name: pc-architecture
description: >
  Own the architecture: the programming language, the structural shape, and the
  technology stack, and keep the document that records them true. Use when a
  change alters or depends on a structural decision, when a new framework or
  dependency would enter the project, when the architecture document is missing
  or stale, or when an existing technology is being replaced or removed. New
  technology requires a written proposal and the user's approval before any code
  or dependency lands.
whenToUse: An architecture decision is being made, recorded, or challenged, or a
  new technology is proposed for the project.
---

# PC Architecture

Architecture here means three things and only three:

- **Language** — what the code is written in, and the version floor.
- **Shape** — how the parts are divided and how they talk: layering, boundaries,
  process model, data ownership.
- **Stack** — the frameworks, runtimes, and services those parts are built on.

Everything else is implementation. A function's internals, a helper's name, a
query's index, a test's structure — those belong to the change that makes them.
If you cannot name which of the three an item belongs to, it is not architecture,
and it does not go through the gate below.

Two duties follow. The document must describe the architecture that exists, and
the architecture must not drift away from the document without a decision.

## The document is the record

`docs/architecture.md` is the source of truth; `docs/architecture.zh-CN.md` is its
Chinese counterpart, and the two carry mutual links at the top. This repository's
`AGENTS.md` sets that convention, and it is not optional: a change to one without
the other leaves the pair contradictory, which is worse than either being stale.

Read the document before you propose anything, and read the sections that the
change touches before you edit them. Do not restate it from memory — the numbers
in it are measured, and the decisions in it were argued.

When the document does not exist yet, creating it is itself a proposal: say what
it will cover, in what order, and which decisions it inherits from elsewhere.

### No estimates in a design

A design stage document states what was decided and what was observed. It does
not state how fast something will be, how many tokens it will cost, or how much
load it will carry. Those numbers are guesses dressed as facts: they are never
reproduced at design time, and once written down they are quoted later as if they
had been measured.

So keep them out. Do not add latency budgets, throughput targets, cost estimates,
or per-request figures to the architecture document, and do not carry a number
forward from a different host, runtime, or version.

What belongs instead is the qualitative claim the number was standing in for.
"Starting a process per call dominates the call" says what the decision depends
on; "67 ms per start" pretends to a precision nobody has yet. If a comparison
drove a decision, record the direction — cheaper, slower, blocks, does not block —
not the reading.

An observation that is binary does not have this problem: a syntax the runtime
rejects, a path it refuses to read, a capability it leaves ungated. Those are
facts about behaviour, not measurements of speed, and they can be recorded as
such, with the command that shows them.

When the platform exists and someone measures it, the measurement belongs in a
benchmark or a report of its own, with its host, version, and method. The
architecture document may then cite the result. It does not originate it.

### Record only settled architecture

The architecture document describes what the system *is*: the settled language,
shape, and stack. Write it as one coherent, current statement rather than a log
of past discussions.

- Do not include rejected alternatives, obsolete choices, or patch-style notes
  explaining what used to be considered. Alternatives belong in the proposal
  discussion or commit history, not in the architecture document.
- Do not speculate on unsettled implementation details; leave them out until
  they are actually decided.

## Recording a change that already happened

When architecture changes as a consequence of approved work, updating the
document is part of that work, not a follow-up. In the same change:

1. Identify every section the change makes inaccurate — the stack list, the
   shape diagrams, the constraints, and any observed tables — and rewrite them
   directly so they read cleanly as the current design.
2. Edit both language versions. Keep them equivalent in meaning; do not let the
   translation drift into a summary of the English.
3. Re-run any observation whose result the change affects, and update the
   command and output if still relevant.

If an architecture change is large enough that the document needs restructuring
rather than editing, treat that as a proposal too, because a reorganized document
is a claim about how the system is divided.

## Proposing new technology

Introducing a framework, runtime, database, service, or language extension
changes the carrying cost of the whole project: install steps, upgrade cadence,
security surface, and the number of things a contributor must know. That cost is
paid by everyone, while the benefit often accrues to one change. So it requires
approval before it requires code.

Stop before you add the dependency, before you write the import, and before you
restructure anything to accommodate it. Prepare the proposal, present it, and
wait.

The proposal answers these, with evidence where evidence is possible:

- **What is being added**, at what version, and what it replaces or extends.
- **Why the current architecture cannot serve this need.** Name the limit that was
  actually hit — the measured one, the reproducible failure, the constraint in the
  current design — not a preference for how the new tool feels. "It would be
  cleaner" is not a reason.
- **What the alternatives are**, including the option of doing nothing and the
  option of a smaller change inside the existing stack. Say why each was rejected.
- **What it costs.** A new toolchain or runtime is a daily cost; a service is an
  operational one. State the install and upgrade burden, and whether it splits the
  project into two skill sets.
- **What it binds.** Licence, vendor, hosting, and support model. A decision that
  cannot be reversed in a week deserves more scrutiny than one that can.
- **What it touches.** Which existing parts must change, and whether the change is
  contained or spreads across boundaries.
- **How it was validated.** A prototype, a measurement, a spike — something that
  shows the claim holds here, on this runtime, rather than in a vendor's example.
- **What rollback looks like.** If this is wrong in three months, what is the cost
  of removing it.

Ask for approval of that proposal. Approval covers the named technology at the
named version for the named purpose; it does not authorize the next dependency,
a later major version, or an adjacent adoption. When the answer is yes, land the
dependency and the document update together, so the record and the code never
disagree.

When approval is withheld, do not route around it — no vendored copy, no
transitive dependency that arrives the same capability, no generated file that
smuggles it in. Report the blocker and continue with what the current stack can
do, or say plainly that the task cannot be completed without the decision.

## Retiring technology

Removal is a decision of the same size as adoption, and it is the one most often
skipped. When a technology is no longer used, or is being replaced, remove the
dependency, its configuration, and its references in the architecture document
in the same change, rewriting the affected sections to reflect the current
architecture directly. Record what left and why in the commit message rather
than leaving retired entries in the document. A half-removed stack leaves two
things to maintain and no record of which is authoritative.

## Drift

The document and the code disagree in two directions, and both are defects:

- **The code moved.** Something changed without the document following. Fix the
  document as part of the next change that touches that area, and say what was
  stale.
- **The document moved ahead.** A decision is recorded that no code implements.
  That is legitimate only while the document says so explicitly — this repository
  records a design, not a running system, and it says that in its first sentence.
  Do not read a plan as a description of what exists.

When you notice drift you cannot fix in the current task, report it with the
section and the mismatch. Do not quietly edit the code to match a stale document,
and do not quietly edit the document to match hurried code: either direction can
turn a mistake into policy.

## Outside the gate

Not every dependency question is an architecture change. These stay with the
change that needs them:

- A patch or minor upgrade within a stack already recorded, when it changes no
  constraint the document states.
- A development-only tool with no runtime, install, or contributor cost.
- Using a capability the current stack already provides, in a way the document
  does not restrict.

When you are unsure which side a change falls on, say what makes it ambiguous and
ask. Guessing in the direction of "it is small" is how a stack grows one
reasonable addition at a time.
