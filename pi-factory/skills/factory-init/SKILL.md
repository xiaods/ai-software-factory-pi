---
name: factory-init
description: Sets up the factory in the current repository. Finds the project's setup, check, e2e and screenshot commands, writes factory/config.json, installs the station agents and the pi package, and runs preflight.
disable-model-invocation: true
---

# Set up the factory in this repository

The factory only works if every station can run the project's checks with one
command each. This skill finds those commands, records them, and creates the
files the line needs. It does not change product code. If the repository
already has a `factory/config.json`, treat this as a re-check: keep what works
and fix what doesn't.

The factory CLI command is `factory/config.json`'s `cli` value once you have
written it. Before that, if this repository ships the plugin at
`pi-factory/`, the command is `node pi-factory/scripts/cli.ts`. Otherwise use
the published package, versioned: `npx --yes @xds2000/pi-factory@<version>
<command>` runs the CLI without installing anything, and `<cli> install`
prints both its plugin directory and the exact `cli` command to record.

## 1. Check the basics

- The current directory is the root of a git repository with at least one commit.
- `node -v` is 22.18 or newer (the factory CLI runs on Node, whatever the
  project's language). `jq` and `git` are installed.
- Note the default branch (`git symbolic-ref --short refs/remotes/origin/HEAD`,
  falling back to the current branch).

Stop and say what is missing if any of these fail.

## 2. Find the commands

Look at the package manager files (`package.json`, `pyproject.toml`,
`Cargo.toml`, `go.mod`, `Gemfile`, `Makefile`, `justfile`), CI config under
`.github/workflows/`, `CLAUDE.md` and the README. Work out:

- **setup**: installs dependencies in a fresh checkout. Every builder runs it
  in a new worktree, so it must work from nothing (`npm ci`, `uv sync`,
  `poetry install`, `go mod download`, `cargo fetch`, `bundle install`).
- **check**: type check or lint plus unit tests, in one command, fast enough to
  run after every build (aim for under a minute). If there is no single
  command, propose one (a `package.json` script, a `Makefile` target, or a
  plain `ruff check . && pytest -q` string) and ask before adding it to any
  project file.
- **e2e**: integration or browser tests, or `true` if there are none.
- **screenshot**: renders the project to an image at `{out}`, or `true` if the
  project has no UI.
- **editChecks**: a fast per-file check for the main languages, keyed by glob,
  with `{file}` for the edited path. It runs after every edit, so it must take
  seconds, and it should pass quietly when dependencies are not installed yet.
  Examples: `"*.ts": "test ! -d node_modules || npx --no-install tsc --noEmit -p ."`,
  `"*.py": "ruff check {file}"`, `"*.go": "gofmt -l {file} | (! grep .)"`,
  `"*.rs": "cargo check -q"`. Leave it `{}` if nothing fast fits.

Run setup, check, e2e and screenshot once each to confirm they work and pass
on the default branch. If check or e2e fails on a clean checkout, stop: the
line needs a green starting point. Report the failure instead of writing the
config.

## 3. Decide what a person must see

- **alwaysEscalate**: path prefixes where a wrong merge is expensive: auth,
  billing, infrastructure, CI config (`.github/`), dependency manifests and
  lockfiles, plus `.pi/`, `.agents/` and `factory/` so the line can't change
  its own rules. Look at the actual tree and use real paths.
- **migrations**: if schema changes live in one directory of SQL files, set
  `{ "path": "<dir>/", "destructive": "\\b(DROP|RENAME|DELETE)\\b" }`. New
  additive migrations then merge on their own, while edits to existing ones or
  destructive SQL escalate. Otherwise leave the key out and add the schema
  paths to `alwaysEscalate`.
- **maxDiffLines**: keep 400 unless the user says otherwise.
- **stations**: optional per-station models, for example
  `{"builder": "sonnet", "evaluator": "opus:high"}`. Station agents carry no
  model of their own, so without entries every station runs on the session's
  model. Ask the user which models they want before filling this in.

## 4. Show the plan, then write it

Show the user, in one message, the config you are about to write and every
file you will create or change. Ask once for confirmation, then:

1. Write `factory/config.json`, starting from `pi-factory/templates/config.json`
   if this repository ships the plugin, otherwise from the plugin directory
   that `<cli> install` reports. Set `cli` to a command that runs the CLI from
   the repository root, for example `node <plugin path>/scripts/cli.ts`.
2. Create `factory/tickets/`, `factory/specs/`, `factory/runs/` and
   `factory/evidence/`, each with a `.gitkeep`. Copy
   `pi-factory/templates/kaizen.md` to `factory/kaizen.md` if it doesn't exist.
3. Run `<cli> install`. It links the four station agents into `.pi/agents/`.
4. Install the pi package so the stations and hooks are available to every pi
   process, including the headless subagents the line spawns. Prefer the
   versioned npm install, personal scope (recommended):
   `pi install npm:@xds2000/pi-factory@<version>`; a checkout works too:
   `pi install <plugin dir>`. Add `--local` for this project only. Say which
   one you used, and that a personal install is what makes the quality hooks
   run inside builders. When the package comes from npm, set `cli` to the
   command `<cli> install` reports, which points at
   `~/.pi/agent/npm/node_modules/@xds2000/pi-factory/dist/cli.js`.
5. Make sure `.gitignore` contains the worktree directory from
   `config.worktrees.dir` (default `.pi/worktrees/`), `.factory/`,
   `.factory-worktree.json`, `factory/evidence/*` and `!factory/evidence/.gitkeep`.
6. If there is no `CLAUDE.md`, offer to write a short one with the stack, the
   commands, the layout and the conventions a builder must follow. Every
   station reads it. If one exists, check it names the commands and suggest
   additions instead of rewriting it.

## 5. Starter tickets

If `factory/tickets/` has no tickets, ask the user for three to five small,
well specified tasks and file each with
`<cli> add --title "..." --body "..."`. Good starters are chores and small
features that describe behavior a user can see and say what done looks like.
Leave design and taste work out of the factory.

## 6. Commit and preflight

The line needs a clean default branch, so ask the user whether to commit the
setup as `factory: set up the line`. Then run `<cli> preflight` and report:

- what is ready, and anything preflight still lists
- the next step: `/skill:factory-board`, then `/skill:factory-run 1`
- for the GitHub issue trigger, the listener command to run from this
  repository's root in a terminal: `<plugin dir>/scripts/listen-issues.sh`
