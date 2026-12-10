---
name: factory-board
description: Shows the factory board (every ticket by status) and the yield report.
disable-model-invocation: true
---

Run the factory CLI's `board` and `report` commands from the repository root
and show both outputs. The CLI command is recorded in `factory/config.json`
under `cli` (in this repository, `node pi-factory/scripts/cli.ts`).

For each ticket in NEEDS-HUMAN, add one line with the reason from its run
record (`<cli> show <id>`), and remind the user they can run
`/skill:factory-approve <id>` or `/skill:factory-reject <id> <reason>`.
