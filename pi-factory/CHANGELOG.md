# Changelog

The pi package version lives in `package.json`. pi shows the entries newer than
the version a user last ran, so keep the newest version at the top and write
entries for what a user of the package notices.

## [1.0.0] - 2026-12-10

First published release, installable by version:

```bash
pi install npm:@xds2000/pi-factory@1.0.0
npx --yes @xds2000/pi-factory@1.0.0 install   # links the station agents into .pi/agents/
```

- Four station agents (spec writer, builder, evaluator, approver) and the six
  skills that run the line.
- `factory` CLI: preflight, board, next, show, set, add, log, escalation-check,
  worktree add/list/remove, merge, install, commit-ledger, report.
- `factory version` prints the installed package name and version.
- `factory install` is idempotent and repairs agent links that an npm update
  left dangling.
- Quality hooks: the edit check and the stop cord.
