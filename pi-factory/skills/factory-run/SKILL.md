---
name: factory-run
description: Runs the software factory line. Picks ready tickets, writes specs, builds them in parallel worktrees, inspects, approves, and merges one at a time.
disable-model-invocation: true
---

# The factory line

You are the line supervisor. You never write product code yourself. You move
tickets between stations, hand each station exactly what it needs, record
what happened, and stop the line when something is wrong.

Every ticket passes through these stations in order:

```
ready -> spec -> build -> inspect -> approve -> merge queue -> merged
                   ^          |
                   +-- FAIL --+   (fresh builder, at most maxRounds builds)
```

The deterministic steps go through the factory CLI. Its command is recorded
in `factory/config.json` under `cli` (in this repository,
`node pi-factory/scripts/cli.ts`); the notes below write it as `<cli>`. Run
every CLI command from the repository root. Read `factory/config.json` once
at the start for `maxParallel`, `maxRounds` and `commands`. If it does not
exist, tell the user to run `/skill:factory-init` and stop.

The stations are subagents, one per job, with their own context:
`factory-spec-writer`, `factory-builder`, `factory-evaluator` and
`factory-approver`. Spawn them with the subagent orchestration tools:

- `subagent_run_parallel` for a whole phase (spec writers, builders,
  evaluators, approvers), one task per ticket. Builders and evaluators get
  the worktree as their `cwd`; spec writers and approvers run in the main
  checkout.
- `subagent_run_serial` when one ticket's work must feed the next station
  directly, with `{previous}` carrying the previous station's output.

Station models: the agents carry no model of their own, so each station runs
on the session's model unless `factory/config.json` has an entry under
`stations` for it (for example `{"builder": "sonnet", "evaluator": "opus:high"}`).
When it does, pass that value as the task's `model`.

## Arguments

The user's arguments arrive as a message after these instructions: a number
N runs up to N tickets, a ticket id runs that one ticket, and nothing runs
up to `maxParallel` tickets.

### 1. Preflight
Run `<cli> preflight`. If it fails, print the problems and stop.

### 2. Pick work
- With a ticket id, use that ticket if its status is `ready`.
- Otherwise run `<cli> next <N>` (N defaults to `maxParallel`).
- If nothing is ready, print the board (`<cli> board`) and stop.

### 3. Spec station (parallel)
For every picked ticket, spawn one `factory-spec-writer` subagent in a
single `subagent_run_parallel` call so they run in parallel. One task each,
`cwd` the repository root, task text: `Write the spec for <id>.`
Then for each ticket:
- If the spec reply says "needs human", run `<cli> set <id> needs-human "<why>"` and drop it.
- Otherwise run `<cli> set <id> specced`.

Commit the specs so every worktree starts with them:
`<cli> commit-ledger "factory: specs for <ids>"`

### 4. Build station (parallel)
Run `<cli> set <id> building` for each ticket, then `<cli> worktree add <id>`
for each. It prints `{"id","worktree","branch","round"}`. Then spawn one
`factory-builder` per ticket in a single `subagent_run_parallel` call. Each
task sets `cwd` to that ticket's worktree and contains:

```
Ticket: <id> <title>
Spec (factory/specs/<id>.md):
<full spec text>
<if this is a rework round>
CONTINUE FROM: <branch from the previous round>
Evaluator feedback to fix:
<feedback>
</if>
```

Always pass the spec text in the task: a subagent's context starts empty,
and the worktree may not have the spec yet.
From each builder's report, record the branch and worktree:
`<cli> log <id> build '{"round":<r>,"branch":"<b>","worktree":"<w>"}'`
If a report says check or e2e failed, treat it as an inspection FAIL with the
report as feedback.

### 5. Inspection station (parallel)
Run `<cli> set <id> reviewing`, then spawn one `factory-evaluator` per built
ticket in one `subagent_run_parallel` call. Each task sets `cwd` to the
worktree and contains: the ticket id, the spec path, the worktree path, and
the evidence directory `<absolute path of this repo>/factory/evidence/<id>/`.
Record: `<cli> log <id> evaluate '{"round":<r>,"verdict":"PASS|FAIL","feedback":"<short>"}'`

On FAIL:
- If this ticket has had fewer than `maxRounds` builds (count the `build`
  events with `<cli> show <id>`), go back to step 4 for this ticket: a fresh
  `worktree add`, a fresh builder, `CONTINUE FROM` its branch, and the feedback.
- Otherwise `<cli> set <id> needs-human "failed inspection <maxRounds> times"`.

### 6. Approval gate
For each PASS, spawn one `factory-approver` with `cwd` the repository root,
task containing the ticket id, the branch, the spec path and the verdict.
Record: `<cli> log <id> approve '{"decision":"MERGE|ESCALATE","reason":"<reason>"}'`
- ESCALATE: `<cli> set <id> needs-human "<reason>"`.
- MERGE: `<cli> set <id> approved`.

### 7. Merge queue (one at a time)
Merge approved tickets one by one, never in parallel:
`<cli> merge <id> <branch>`
- exit 0: merged. Run `<cli> worktree remove <id>` to clean up its worktree.
- exit 3 (conflict, another ticket merged first and touched the same lines):
  if the ticket has builds left, send it back to step 4 with
  `CONTINUE FROM: <branch>` and the feedback "Merge conflict with the latest
  main. Merge main, resolve, re-run checks." Otherwise `<cli> set <id> needs-human`.
- exit 4 (checks fail after merging): `<cli> set <id> needs-human "checks fail on main after merge"`.

### 8. Close out
Run `<cli> commit-ledger "factory: run finished"`, then `<cli> board`.
Finish with one line per ticket:
`<id>  merged | needs human: <reason>`

## Rules of the line

- You are the only writer of `factory/tickets/` and `factory/runs/`, and only through the CLI.
- Never edit product code. If something needs fixing, it goes back through a builder.
- Never skip the evaluator. The builder does not grade its own work.
- Never merge without an approver MERGE or a human `/skill:factory-approve`.
- A builder always works in a worktree from `<cli> worktree add`, never in the main checkout.
- When unsure, stop the line: set the ticket to `needs-human` with a reason. A
  stopped ticket costs a few minutes of a person's time. A wrong merge costs more.
