---
name: factory-approve
description: A person has reviewed an escalated factory ticket and accepts it. Sends it through the merge queue.
disable-model-invocation: true
---

# Approve

The user's arguments arrive as a message after these instructions: the ticket id.

1. Run the factory CLI's `show <id>` command and find the branch of the last
   `build` event in the run record. If the ticket is not `needs-human` or has
   no build, say so and stop. The CLI command is in `factory/config.json`
   under `cli` (in this repository, `node pi-factory/scripts/cli.ts`); run it
   from the repository root.
2. Run `<cli> preflight`. If it fails, print the problems and stop.
3. Run `<cli> set <id> approved "approved by human"`.
4. Run `<cli> merge <id> <branch>`.
   - exit 0: merged. Run `<cli> worktree remove <id>`.
   - exit 3 (merge conflict with the latest default branch): run
     `<cli> set <id> needs-human "merge conflict with the latest default branch"`
     and tell the user to merge the default branch into `<branch>`, resolve,
     and run `/skill:factory-approve <id>` again.
   - exit 4 (checks fail after merging): run
     `<cli> set <id> needs-human "checks fail on main after merge"`.
5. Run `<cli> commit-ledger "factory: <id> approved by human"` and print
   one line: `<id>  merged`.
