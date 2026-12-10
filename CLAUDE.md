# The factory

This repository ships the AI software factory as a pi package in `pi-factory/`.
Tickets go in, tested code lands on `main`, and the line is run on this repo
too — the station agents are given practice on the thing that drives them.

## Stack

- CLI: `pi-factory/scripts/cli.ts` (TypeScript, type stripping), or the
  published npm package `@xds2000/pi-factory`, which ships it compiled as
  `dist/cli.js`; `pi-factory/bin/factory` for a shell. Install a release into
  another repository with `pi install npm:@xds2000/pi-factory@<version>`.
- Agents: agent definitions in `.pi/agents/factory-*.md`, linked from
  `pi-factory/agents/`.
- Data: a ledger in `factory/`. Tickets in `factory/tickets/`, specs in
  `factory/specs/`, run records in `factory/runs/`, evidence in
  `factory/evidence/`.
- Tests: `pi-factory/test/`, node:test. They use saved fixtures, never the
  network.

## Commands

- `npm run check` type checks and runs the CLI unit tests. Must pass before any
  commit.
- `npm run factory -- <command>` is the factory CLI (see `pi-factory/scripts/cli.ts`).
- `npm run factory:build` builds `pi-factory/dist/cli.js` from `scripts/cli.ts`.
- `npm run factory:test` runs the CLI's unit tests in `pi-factory/test/`.
- `npm run release:factory` bumps the version and publishes
  `@xds2000/pi-factory` to npm; a `pi-factory-v<version>` tag does the same in
  CI (`.github/workflows/publish-pi-factory.yml`, secret `NPM_TOKEN`).

## Layout

```
pi-factory/                    the factory as a pi package
  agents/factory-*.md           the four stations
  skills/factory-*/SKILL.md     run, board, approve, reject, add, init
  hooks/index.ts                edit check + stop cord (pi extension)
  scripts/cli.ts                the deterministic half of the factory
  bin/factory                   CLI shim
  test/cli.test.ts              node:test tests for the CLI
  templates/                    starter config.json and kaizen.md
```

## Conventions

- Styles and code are in `pi-factory/`. Never edit `.pi/agents/` by hand; run
  `factory install` instead so the links are kept in sync.
- Every user-facing behavior gets a unit test in `pi-factory/test/`.
- System-level behavior (preflight, merge queue) belongs in
  `pi-factory/scripts/cli.ts`, not in the agents.
- Agents are stateless subagents; the CLI carries the state.
- `factory/config.json` records how the CLI runs, under `cli`.
- Never edit an existing migration. Additive SQL files merge on their own;
  anything matching `DROP`, `RENAME` or `DELETE` escalates to a person.
- LLM calls are never made by the factory: the agents call whatever the
  workpiece asks of them.

## The factory line

- **Spec** writes `factory/specs/T-NNN.md` from a fixed template.
- **Build** gets its own worktree from `factory worktree add <id>` and puts a
  commit and report there.
- **Inspect** runs the workpiece's check command, rereads the spec and diff,
  and answers PASS or FAIL with numbered fixes.
- **Approve** runs `factory escalation-check <branch>`, then reads the diff.
- **Merge** runs `factory merge <id> <branch>`: one at a time, checks pass on
  the merged result, or the ticket loops.
- **Skip** `factory/reject` casts aside a ticket and adds a kaizen line to
  `factory/kaizen.md`.
- Only the factory skills (`/skill:factory-run`, `/skill:factory-approve`, ...)
  write to `factory/`, through the CLI.
- Builders work in git worktrees under `.pi/worktrees/` and never touch the
  main checkout.
