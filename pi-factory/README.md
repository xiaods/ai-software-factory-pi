# pi-factory

The AI software factory, as a [pi](https://pi.dev) package. Tickets go in one
end; specs, parallel builds in git worktrees, independent inspection, an
approval gate and a merge queue happen in between; tested code lands on the
default branch at the other end. A person only looks at the tickets the line
can't settle on its own.

This is the pi-native rebuild of the Claude Code factory
[patchy631/ai-software-factory](https://github.com/patchy631/ai-software-factory).
It keeps the design — agents decide, the CLI records — and swaps every moving
part for its pi equivalent:

| Claude Code version | This package |
| --- | --- |
| A plugin with agents, skills and command hooks | A pi package with station agents, skills and one TypeScript extension |
| Subagents (` .claude/agents/*.md`, `isolation: worktree`) | pi agent definitions in `.pi/agents/factory-*.md` + worktrees the CLI creates |
| Skills `/factory:run` … | Skills `/skill:factory-run` … |
| `PostToolUse` shell hook (edit check) | `tool_result` handler in `hooks/index.ts` |
| `SubagentStop` shell hook (stop cord) | `agent_before_settle` handler in `hooks/index.ts` |
| `claude -p` headless runs | `pi --mode json` headless runs |
| `plugins/factory` on PATH | `factory/config.json → cli` records the CLI command |

## Layout

```
pi-factory/
├── package.json        pi package manifest: the hooks extension and the skills
├── agents/             the four stations (name, tools, system prompt)
│   ├── factory-spec-writer.md     writes factory/specs/<id>.md
│   ├── factory-builder.md         builds in its own worktree
│   ├── factory-evaluator.md       independent inspection, read-only
│   └── factory-approver.md        MERGE or ESCALATE, read-only
├── skills/             the commands the user runs
│   ├── factory-run/SKILL.md       the line supervisor
│   ├── factory-board/SKILL.md     board + yield report
│   ├── factory-approve/SKILL.md   accept an escalated ticket
│   ├── factory-reject/SKILL.md    reject a ticket, feed the kaizen backlog
│   ├── factory-add/SKILL.md       file a ticket
│   └── factory-init/SKILL.md      set the factory up in a repository
├── hooks/index.ts      the quality hooks (edit check + stop cord)
├── scripts/
│   ├── cli.ts          the deterministic half: board, next, worktree, merge…
│   └── listen-issues.sh  GitHub issue intake
├── dist/cli.js         scripts/cli.ts compiled (built, gitignored): what the npm package runs
├── bin/
│   ├── factory         the shim the repository uses (`npm run factory`)
│   └── factory.mjs     the npm bin, on PATH as `factory`
├── test/cli.test.ts    node:test checks for version, install and preflight
├── CHANGELOG.md        what each published version changed
└── templates/          starter config.json and kaizen.md
```

## How the line works

```
ready -> spec -> build -> inspect -> approve -> merge queue -> merged
                 ^          |
                 +-- FAIL --+   (fresh worktree, at most maxRounds builds)
```

`/skill:factory-run` is the supervisor. It runs in your pi session, spawns the
stations as subagents with the orchestration tools, passes each one exactly
what it needs, and records the result through the CLI. It never writes product
code. Merging is the one step that runs strictly one at a time.

| Station | Agent | Where it runs | What it may change |
| --- | --- | --- | --- |
| Spec | `factory-spec-writer` | main checkout | only `factory/specs/<id>.md` |
| Build | `factory-builder` | its own worktree under `.pi/worktrees/` | a commit on its branch |
| Inspect | `factory-evaluator` | the builder's worktree | nothing (the screenshot goes to `factory/evidence/`) |
| Approve | `factory-approver` | main checkout | nothing (read-only) |
| Merge | the CLI | main checkout | the default branch |
| Supervise | `/skill:factory-run` | your session | `factory/`, only through the CLI |

Deterministic behaviour lives in `scripts/cli.ts`, a dependency-free TypeScript
script every station can invoke. `factory/config.json` records how, under `cli`
(for example `node pi-factory/scripts/cli.ts`), so the same command works in
every checkout.

## Install it in your own repository

The package is published to npm as `@xds2000/pi-factory`, so install it by
version. `@1.0.0` is pinned; `@1` follows the newest 1.x, and a bare name
follows the newest release. The `@xds2000` scope is what keeps the name tied
to its owner; an unscoped `pi-factory` was already taken.

```bash
cd /path/to/your-repo
pi install npm:@xds2000/pi-factory@1.0.0     # personal scope: every pi process gets it
npx --yes @xds2000/pi-factory@1.0.0 install   # links the station agents into .pi/agents/
/skill:factory-init                             # writes factory/config.json, folders, starter tickets
```

Without npm, the same three steps work from a checkout of this repository:
`pi install /path/to/pi-factory`, then
`node /path/to/pi-factory/scripts/cli.ts install`, then `/skill:factory-init`.

Personal scope is recommended: the quality hooks then run inside the headless
subagents the line spawns in worktrees. Project scope
(`pi install … --local`) works too, but a fresh worktree is a project path pi
has not been asked to trust, and pi skips protected project resources there
rather than prompting headlessly.

`factory install` prints the `cli` command to put in `factory/config.json`.
From an npm install that is `node ~/.pi/agent/npm/node_modules/@xds2000/pi-factory/dist/cli.js`
(the `~` path is the same on every machine, and stays valid across version
updates). It is safe to run `factory install` again after an update: it
repairs agent links that npm's reinstall left dangling, and `preflight` names
any that are broken.

To move to a newer release:

```bash
pi update --extensions                         # reinstalls packages whose spec allows it
npx --yes @xds2000/pi-factory@latest install
pi install npm:@xds2000/pi-factory@1.1.0     # or pin the new version explicitly
```

A spec pinned to an exact version, like `@1.0.0`, is never updated by
`pi update --extensions`; change the spec to move.

## Publish a version

`pi-factory/package.json` carries everything npm and pi need: the `pi`
manifest (extension + skills + changelog), `bin.factory`, `files`, and
`publishConfig.access: public`. `prepublishOnly` builds `dist/cli.js` from
`scripts/cli.ts` and runs the tests, so a broken build never reaches the
registry.

```bash
cd pi-factory
npm version patch          # or minor/major; this writes the version and the tag
npm publish                # publishes @xds2000/pi-factory@<version>
git push --follow-tags
```

`npm publish` needs an npm account that owns the name
(`npm login`, or `NODE_AUTH_TOKEN` in CI). `npm pack --dry-run` shows exactly
what the tarball will contain; it must include `agents/`, `skills/`, `hooks/`,
`dist/`, `scripts/`, `templates/`, `bin/`, `CHANGELOG.md` and `LICENSE`.

`.github/workflows/publish-pi-factory.yml` does the same from CI: pushing a
tag like `pi-factory-v1.0.0` publishes that version with provenance, and fails
if the tag and `package.json` disagree. Add the repository secret `NPM_TOKEN`.

Node cannot strip types from a `.ts` file under `node_modules`, which is why
the CLI ships compiled in `dist/`. The hooks stay TypeScript: pi loads those
itself.

Station agents carry no model of their own, so by default every station
runs on the session's model. Set per-station models in `factory/config.json`
under `stations`, for example `{"builder": "sonnet", "evaluator":
"opus:high"}`; `/skill:factory-run` passes a station's entry as the task's
`model`. Tools are limited per station in `agents/*.md` —
`read, bash, edit, write, grep, find, ls` for a builder, `read, grep, find,
ls, write` for a spec writer.

## The quality hooks

`hooks/index.ts` runs inside the pi process and does two jobs, both inert
unless the working directory holds a `factory/config.json`:

- **Edit check** — after every `write` or `edit`, runs the per-file checks
  under `editChecks` in the config on the file as written. A failing check
  turns the tool result into an error for the editing agent.
- **Stop cord** — when a builder tries to finish, checks for uncommitted work
  and a failing `commands.check` in its worktree, and sends the reason back as
  the builder's next instruction. After `gate.maxBlocks` attempts (3 by
  default) it gives up, so the line escalates instead of looping.

State for the cord lives in `.factory-worktree.json` at the worktree root,
which the CLI writes and `.gitignore` must ignore.

## Adapting it

Rules every agent follows belong in the repository's `CLAUDE.md` (pi reads it
too). Commands, edit checks, escalation rules and limits belong in
`factory/config.json`. When an agent, skill or hook itself must change, edit
this package and reload with `/reload`.
