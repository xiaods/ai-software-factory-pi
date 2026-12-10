---
name: factory-reject
description: Rejects a factory ticket with a reason and records what the factory should do differently in the kaizen backlog.
disable-model-invocation: true
---

# Reject

The user's arguments arrive as a message after these instructions: the ticket
id first, then the reason.

1. Run the factory CLI's `set <id> rejected "<reason>"` from the repository
   root. The CLI command is in `factory/config.json` under `cli` (in this
   repository, `node pi-factory/scripts/cli.ts`).
2. Append one line to `factory/kaizen.md` under "Open" describing what the
   factory should do differently next time (a rule for an agent, `CLAUDE.md`,
   or `factory/config.json`), not a restatement of the reason.
3. Run `<cli> commit-ledger "factory: reject <id>"`.
