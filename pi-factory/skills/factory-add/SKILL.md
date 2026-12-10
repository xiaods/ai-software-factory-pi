---
name: factory-add
description: Files a new factory ticket.
disable-model-invocation: true
---

# Add a ticket

The user's arguments arrive as a message after these instructions: a title,
then any details.

Run the factory CLI's `add --title "<title>" --body "<any details given>"`
from the repository root, then `<cli> commit-ledger "factory: add <id>"`,
and print the new id. The CLI command is in `factory/config.json` under
`cli` (in this repository, `node pi-factory/scripts/cli.ts`).

A ticket the line can finish is small, describes behavior a user can see, and
says what done looks like. If the request is vague ("improve search") or
holds several features, say so and suggest a sharper title or a split before
filing.
