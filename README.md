<p align="center">
  <img src="docs/images/banner.png" alt="Tickets enter a factory drawn as a code editor window with four stations, spec-writer.md, builder.md, evaluator.md and approver.md, checked code merges into main, and a rejected ticket drops into a needs-human tray" width="100%">
</p>

<h1 align="center">AI Software Factory on pi</h1>

<p align="center">
  Tickets go in, tested code lands on <code>main</code>, and you only review what the line can't settle on its own.<br>
  Built from plain pi parts: agent definitions, skills, one extension, git worktrees and a small CLI, packaged as one pi package.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/github/license/patchy631/ai-software-factory?color=blue"></a>
  <a href="#requirements"><img alt="Node 22.18 or later" src="https://img.shields.io/badge/node-%3E%3D22.18-339933?logo=node.js&logoColor=white"></a>
  <a href="pi-factory/"><img alt="pi package" src="https://img.shields.io/badge/pi-package-7C3AED?logo=data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA0IDQiPjxjaXJjbGUgY3g9IjIiIGN5PSIyIiByPSIxLjgiIGZpbGw9IiNmZmYiLz48L3N2Zz4="></a>
</p>

<p align="center">
  <a href="#get-started">Get started</a> ·
  <a href="#how-the-line-works">How the line works</a> ·
  <a href="#bring-the-factory-to-your-own-codebase">Use it in your codebase</a> ·
  <a href="#differences-from-the-claude-code-version">vs. the Claude Code version</a>
</p>

A working AI software factory you can run on your laptop and install into your
own codebase. Tickets go in one end. Specs, parallel builds, independent
inspection, an approval gate and a merge queue happen in between. Tested code
lands on `main` at the other end, and a person only looks at the tickets the
line can't settle on its own.

It is a rebuild of [patchy631/ai-software-factory](https://github.com/patchy631/ai-software-factory)
for [pi](https://pi.dev), keeping the design and swapping every moving part
for its pi-native equivalent. There is no framework or hosted service. Every
piece is a file you can read in a few minutes:

- **The supervisor is a skill.** `/skill:factory-run` guides your session to
  run the stations as subagents, one job each, and to record every step
  through the CLI.
- **The stations are agent definitions.** `factory-spec-writer`,
  `factory-builder`, `factory-evaluator` and `factory-approver` each carry
  their own tool list and system prompt in `.pi/agents/`. Models are optional
  per station in `factory/config.json`.
- **The quality gates are an extension.** `pi-factory/hooks/index.ts` runs the
  per-file edit check and the builder stop cord inside every pi process,
  including the headless subagents the line spawns.
- **Everything deterministic is a CLI.** `pi-factory/scripts/cli.ts` picks
  tickets, creates worktrees, applies hard rules and merges, one branch at a
  time.

To give the factory something real to work on, the repo also ships a small app
called Paper Tracker, a research inbox for AI papers, plus a backlog of
tickets for it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/app-dark.png">
  <img alt="Paper Tracker: a sidebar with library views, tag counts and reading progress next to a list of AI papers with tag chips and status menus" src="docs/images/app-light.png">
</picture>

## Contents

- [What you'll learn](#what-youll-learn)
- [How the line works](#how-the-line-works)
- [Where the quality comes from](#where-the-quality-comes-from)
- [Agents decide, the CLI records](#agents-decide-the-cli-records)
- [Get started](#get-started)
- [Running the factory](#running-the-factory)
- [The workpiece: Paper Tracker](#the-workpiece-paper-tracker)
- [Bring the factory to your own codebase](#bring-the-factory-to-your-own-codebase)
- [Settings you can change](#settings-you-can-change)
- [Differences from the Claude Code version](#differences-from-the-claude-code-version)
- [Troubleshooting](#troubleshooting)
- [Repo map](#repo-map)

## What you'll learn

This is a teaching repo. Working through it shows you how to:

- split software delivery into stations, each run by an agent with one job and only the tools it needs
- run several tickets at once without agents stepping on each other, using git worktrees the CLI hands out
- keep the agent that builds a change from grading it, and make the grader collect its own evidence
- write hard rules that decide which changes a person must see, so you review the risky few instead of every diff
- use pi's extension events as quality gates that work for subagents, not just for your own session
- merge parallel work safely, one branch at a time, with tests run on the merged result
- get a codebase ready for agents: one-command checks, offline tests, a screenshot command and a `CLAUDE.md` they can follow

## How the line works

```mermaid
flowchart LR
  T([Ticket: ready]) --> S[Spec<br/>spec-writer]
  S --> B[Build<br/>builder in its own worktree]
  B --> I[Inspect<br/>evaluator]
  I -- "FAIL, rounds left" --> B
  I -- PASS --> A[Approve<br/>approver]
  A -- MERGE --> Q[Merge queue<br/>one branch at a time]
  Q -- conflict --> B
  Q --> M([Merged to main])
  A -- ESCALATE --> H([Needs human])
  I -- "FAIL, out of rounds" --> H
  H -- "/skill:factory-approve" --> Q
```

The `/skill:factory-run` skill is the line supervisor. It runs in your pi
session, picks tickets with the CLI, spawns each station as a subagent, passes
it exactly what it needs and records the result. It never writes product
code. Spec, build, inspect and approve run in parallel across tickets.
Merging is the one step that runs strictly one at a time.

| Station | Agent | Where it runs | What it hands on |
| --- | --- | --- | --- |
| Spec | [`factory-spec-writer`](pi-factory/agents/factory-spec-writer.md) | main checkout | A spec with 3 to 6 acceptance criteria, each saying how it will be checked |
| Build | [`factory-builder`](pi-factory/agents/factory-builder.md) | its own worktree | A commit on its branch and a fixed-format report |
| Inspect | [`factory-evaluator`](pi-factory/agents/factory-evaluator.md) | the builder's worktree | A PASS or FAIL verdict as JSON, with evidence and numbered fixes |
| Approve | [`factory-approver`](pi-factory/agents/factory-approver.md) | main checkout | MERGE or ESCALATE, with a one-sentence reason |
| Merge | `factory merge` (the CLI) | none | main checkout | A merge commit, or exit code 3 (conflict) or 4 (checks fail) |
| Supervise | [`/skill:factory-run`](pi-factory/skills/factory-run/SKILL.md) | your session | your session | The board and a one-line result per ticket |

### One ticket, start to finish

Here is what each station produces for ticket T-002, "Search papers by title
or author".

**1. The ticket** is a Markdown file with frontmatter. You write it, run
`/skill:factory-add`, or label a GitHub issue.

```markdown
---
id: T-002
title: Search papers by title or author
status: ready
type: feature
priority: 2
depends_on: []
source: seed
---

## Request

Add a search box above the list that filters papers as you type, matching the
title or the authors, case-insensitive.
```

**2. The spec writer** reads the ticket, `CLAUDE.md` and the code it touches,
then writes `factory/specs/T-002.md` from a fixed template: goal, acceptance
criteria, out of scope, files likely to change, and "Needs human: yes/no".
Each criterion names its check:

```markdown
## Acceptance criteria
1. Typing "attention" in the search box leaves only papers whose title or authors contain it, ignoring case (check: e2e test)
2. The paper count in the header shows the number of matching papers (check: e2e test)
3. The search box sits above the list and has a visible label (check: screenshot)
```

If the ticket is ambiguous in a way that changes what gets built, the spec
writer says "Needs human: yes" and the ticket stops there.

**3. The builder** gets its own worktree with `factory worktree add T-002`,
installs dependencies, makes the smallest change that meets every criterion,
adds the tests the spec asks for, runs the check and e2e commands from
`factory/config.json`, and commits. It ends with a report the supervisor can
parse:

```
TICKET: T-002
WORKTREE: /path/to/repo/.pi/worktrees/t-002-r1
BRANCH: worktree-t-002-r1
CHANGED: public/js/views/list.js, public/js/state.js, public/css/components.css, e2e/search.spec.ts
TESTS: e2e/search.spec.ts (3 tests) | check: pass | e2e: pass
NOTES: none
```

**4. The evaluator** ignores that report. It reads the spec and the diff,
reruns both test commands in the builder's worktree, saves a screenshot to
`factory/evidence/T-002/after.png` and looks at it. A criterion only counts as
met if a test actually exercises it or the screenshot shows it.

```json
{
  "ticket": "T-002",
  "verdict": "FAIL",
  "checks": { "check": "pass", "e2e": "pass" },
  "criteria": [
    { "n": 1, "met": true, "evidence": "e2e/search.spec.ts types 'ATTENTION' and asserts 3 rows" },
    { "n": 2, "met": false, "evidence": "no test reads the header count after filtering" },
    { "n": 3, "met": true, "evidence": "after.png shows a labeled search box above the list" }
  ],
  "feedback": "1. Add an e2e assertion that the header paper count matches the filtered rows."
}
```

A FAIL sends the ticket back to a fresh worktree, whose builder merges the
previous branch and gets the feedback. After `maxRounds` builds (2 by default)
the ticket goes to a person instead of looping.

**5. The approver** runs `factory escalation-check <branch>`. If any hard rule
fires, the answer is ESCALATE and the approver can't override it. Otherwise it
reads the diff and escalates only if the change does something the spec didn't
ask for, or touches stored data, security or anything hard to undo. It's told
not to escalate over style or taste.

**6. The merge queue** merges approved branches into `main` one at a time with
`--no-ff --no-commit`, runs the check command on the result, and commits only
if it passes. If another ticket merged first and the branches conflict, the
ticket goes back for one more build on top of the new `main`.

Every step above is appended to `factory/runs/T-002.json`, so the full history
of a ticket is in one file.

## Where the quality comes from

No single check catches everything, so the line checks in layers. Each layer is
cheaper and earlier than the one after it.

| Layer | When it runs | What it catches | Where |
| --- | --- | --- | --- |
| Edit check | After every `write` or `edit` by any agent | Whatever the `editChecks` in `factory/config.json` catch. Here: type errors in `.ts` files and syntax errors in `.js` files. A failing check turns the tool result into an error for the editing agent. | [`hooks/index.ts`](pi-factory/hooks/index.ts) (`tool_result`) |
| Stop cord | When a builder tries to finish | Uncommitted work, or the `check` command failing. The gate sends its reason back to the builder up to `gate.maxBlocks` times, then lets it stop with a failing report so the line escalates instead of looping. | [`hooks/index.ts`](pi-factory/hooks/index.ts) (`agent_before_settle`) |
| Inspection | After every build | Criteria without real evidence, broken layout, removed features, weakened tests, unrelated changes | [`factory-evaluator.md`](pi-factory/agents/factory-evaluator.md) |
| Hard rules | Before approval | Changes to `alwaysEscalate` paths, deleted files, diffs over `maxDiffLines`, edited migrations, new migrations matching the destructive pattern | `escalation-check` in [`cli.ts`](pi-factory/scripts/cli.ts) |
| Judgment | Before approval | Scope creep, data or security risk | [`factory-approver.md`](pi-factory/agents/factory-approver.md) |
| Merge queue | At merge | Two good branches that break each other | `merge` in [`cli.ts`](pi-factory/scripts/cli.ts) |

Two more things matter as much as the agents:

- **`CLAUDE.md` is the rulebook.** pi reads it too, and every station agent
  reads it in its own worktree. It tells them where styles go, how to name
  test ids, how migrations work and what "done" means in this repo. When the
  line keeps making the same mistake, the fix is usually a sentence in
  `CLAUDE.md` or an agent file.
- **Tests are the contract.** The evaluator can only pass what it can check. A
  codebase with weak tests gets a factory that merges weak code.

## Agents decide, the CLI records

The factory has two halves. The agents make judgment calls: what the spec
says, how to build it, whether it passes. Everything that should behave the
same on every run lives in [`cli.ts`](pi-factory/scripts/cli.ts), a
dependency-free TypeScript script. The command that runs it is recorded in
`factory/config.json` under `cli`, so stations and humans use the same one:
`npm run factory -- <command>` for you, `node pi-factory/scripts/cli.ts <command>`
for an agent.

| Command | What it does |
| --- | --- |
| `preflight` | Checks the main checkout is on the default branch, clean outside `factory/`, has dependencies installed, and can find the station agents |
| `board` | Prints every ticket grouped by status |
| `next [n]` | Picks up to `n` ready tickets whose dependencies have merged, by priority |
| `show <id>` | Prints a ticket with its spec and run record |
| `set <id> <status> [note]` | Moves a ticket and logs the change |
| `add --title ... [--body ...]` | Files a new ticket with the next id |
| `log <id> <stage> [json]` | Appends an event to `factory/runs/<id>.json` |
| `escalation-check <branch>` | Applies the hard rules and prints `mustEscalate` with reasons |
| `worktree add <id>` | Creates an isolated checkout under `.pi/worktrees/` with a marker file for the stop cord |
| `worktree list` / `worktree remove <id>` | Lists or cleans up the line's worktrees |
| `merge <id> <branch>` | The merge queue: merge, run checks on the result, commit or abort |
| `install` | Links the four station agents from the package into `.pi/agents/` |
| `commit-ledger [message]` | Commits changes under `factory/` |
| `report` | Yield numbers: merged, merged on the first build, sent to a human, minutes per ticket |

Only the factory skills write to the ledger, and only through this CLI, so
parallel agents never fight over status files.

## Get started

### Requirements

- [pi](https://pi.dev), logged in to a provider
- Node 22.18 or newer. The app and the factory CLI run TypeScript directly through Node's type stripping. Run `node -v` to check.
- git and `jq` (the listener uses `jq`)
- For the GitHub trigger only: [`gh`](https://cli.github.com/), logged in

### Install and check the starting point

```bash
git clone <this repository> ai-software-factory-pi
cd ai-software-factory-pi
npm ci
npx playwright install chromium   # or set PW_CHANNEL=chrome to use your installed Chrome
npm run check                     # type check + unit tests
npm run e2e                       # Playwright tests
```

The line needs a green starting point. If these fail on a clean clone, fix
that before running the factory, because every builder starts from this
state.

Install the factory package itself:

```bash
pi install ./pi-factory           # personal scope: every pi process gets the skills and the hooks
```

Personal scope is what makes the quality hooks run inside the headless
subagents that build in worktrees. The repository also declares the package in
`.pi/settings.json` (project scope), which is enough for the skills in your
own session.

Look at the app if you like:

```bash
npm start     # http://localhost:3000
```

### Run the line

Open pi in the repository:

```
> /skill:factory-board      # see the tickets and their status
> /skill:factory-run 1      # spec, build, inspect, approve and merge one ticket
```

The line runs from your main checkout, so it must be on `main` with no
uncommitted changes outside `factory/`. `/skill:factory-run` checks this
first and stops if it isn't.

Start with one ticket and watch each station's output. When you're happy with
how it behaves, run several in parallel:

```
> /skill:factory-run 3      # up to maxParallel tickets at once
> /skill:factory-board      # what merged, and what is waiting for you
```

Then look at what the line left behind:

```bash
npm run factory -- report          # yield, rework and escalation numbers
npm run factory -- show T-002      # one ticket's spec and full run record
git log --oneline                  # merge commits from the queue
ls factory/evidence/T-002/         # the evaluator's screenshot
ls .pi/worktrees/                  # worktrees still on the line
```

## Running the factory

| In pi | What happens |
| --- | --- |
| `/skill:factory-run` | Runs up to `maxParallel` ready tickets through the whole line |
| `/skill:factory-run 2` | Same, with at most 2 tickets |
| `/skill:factory-run T-006` | Runs that one ticket |
| `/skill:factory-board` | Board plus report |
| `/skill:factory-approve T-006` | You reviewed an escalated ticket and accept it. It goes to the merge queue. |
| `/skill:factory-reject T-007 "use the system preference only, no toggle"` | Rejects the ticket and adds a line to [`factory/kaizen.md`](factory/kaizen.md) |
| `/skill:factory-add "Export the list as CSV"` | Files a new ticket |
| `/skill:factory-init` | Sets the factory up in a repository, or re-checks an existing setup |

Skill arguments arrive after the command, like `/skill:factory-run 3`.

### Reviewing escalated tickets

A ticket marked `needs-human` comes with a reason in its run record, for
example `touches protected path package.json` or `failed inspection 2 times`.
Read the branch diff and the evidence screenshot, then run
`/skill:factory-approve <id>` or `/skill:factory-reject <id> <reason>`.
Rejection reasons are worth writing carefully, because they become
improvements to the factory.

### Improving the factory (kaizen)

[`factory/kaizen.md`](factory/kaizen.md) is the backlog for the factory
itself, separate from the product backlog. Every rejection, repeated evaluator
failure or escalation that shouldn't have happened is a reason to add a line.
You fix most of them in `CLAUDE.md` or `factory/config.json`, which live in
your repository. When the fix belongs in the factory itself, change the
package: `pi-factory/` here, a fork of it in your own project.

### Triggering the factory from GitHub issues

With the repo on GitHub, start the listener on your machine, from the root of
the repository:

```bash
# the package is installed, so its script is what runs the line headlessly
pi-factory/scripts/listen-issues.sh           # polls every 60 seconds
pi-factory/scripts/listen-issues.sh --once    # one pass, then exit
```

Add the `factory` label to an issue. Within a minute the listener files it as
a ticket, runs `pi --mode json "/skill:factory-run <id>"` headlessly and
comments the result on the issue. It runs on your plan, and only while your
machine is on.

## The workpiece: Paper Tracker

Paper Tracker is a personal inbox for AI papers. It has library views with
live counts, tag filters, a status menu with optimistic updates, a detail
page, an in-app PDF reader, light and dark themes, loading, empty and error
states, and a mobile drawer. It ships with 40 seed papers.

| | |
| --- | --- |
| Server | Node 22.18+, `node:http`, `node:sqlite`, no framework |
| Client | Plain HTML, CSS and ES modules in `public/`, no build step, no runtime dependencies |
| Data | SQLite, schema from numbered files in `migrations/` |
| LLM | `src/llm.ts`, an OpenRouter client with offline fixtures for tests |
| Tests | `node:test` unit tests in `test/`, Playwright specs in `e2e/` |

| Command | What it does |
| --- | --- |
| `npm start` | Runs the app on http://localhost:3000 and loads `.env` if present |
| `npm run check` | Type check and unit tests |
| `npm run e2e` | Playwright tests, offline |
| `npm run screenshot -- --out shot.png [--path '/#/paper/1706.03762'] [--width 390] [--theme dark]` | Renders the app to an image |
| `npm run factory -- <command>` | The factory CLI, from `pi-factory/bin/factory` |

The app is small on purpose, but it's built the way a codebase needs to be
built before agents can work on it unattended:

- **One command per kind of check.** `npm run check` and `npm run e2e` are all
  a builder or evaluator needs to know.
- **Tests never touch the network.** LLM calls answer from saved fixtures in
  `test/fixtures/llm/`. The reader tests answer arXiv requests with
  `page.route`. A test that depends on the internet fails for reasons no
  builder can fix.
- **A screenshot command.** The evaluator looks at the app the way a person
  would, which catches broken layouts that tests miss.
- **Stable test hooks.** Every control has an accessible name and a `data-testid`.
- **Migrations that a rule can judge.** The schema only changes through new
  numbered SQL files. A simple rule then merges additive migrations
  automatically and sends anything destructive to a person.
- **Written conventions.** [`CLAUDE.md`](CLAUDE.md) says where styles go, how
  views are built, and what every change needs. pi reads it along with every
  station agent.

## Bring the factory to your own codebase

The factory ships as a pi package. The package holds the parts that are the
same in every repository: the four agents, the skills, the hooks extension and
the CLI. Your repository holds the parts that are yours: `factory/config.json`,
the tickets, specs and run records, `CLAUDE.md`, and the station agents in
`.pi/agents/`.

### 1. Get the repo ready

The factory is only as good as the checks it runs. Before installing, make
sure your repo has:

- [ ] a **setup** command that installs dependencies in a fresh checkout (every worktree is one)
- [ ] a **check** command that type checks or lints and runs unit tests, in under a minute or so
- [ ] an **e2e** command for integration or browser tests, or plan to use `true`
- [ ] a **screenshot** command that renders the app to a file, or plan to use `true` if there's no UI
- [ ] tests that pass offline and give the same result every run
- [ ] a `CLAUDE.md` with your stack, commands, layout and conventions (`/skill:factory-init` offers to write a first one)
- [ ] a clean, green default branch

You also need Node 22.18 or newer and `jq` on your machine, whatever your
project's language, because the CLI and the listener use them.

### 2. Install the package and the agents

From the root of your repository, with the `pi-factory` package available
locally (a clone of this repository, or a directory you copied it into):

```bash
pi install /path/to/pi-factory        # personal scope, recommended
node /path/to/pi-factory/scripts/cli.ts install
```

The second command links the four station agents into `.pi/agents/`. Commit
`.pi/`, so a fresh clone finds the stations.

### 3. Run `/skill:factory-init`

Open pi in your repository and run `/skill:factory-init`. It:

- finds your setup, check, e2e and screenshot commands, runs each one, and stops if the starting point isn't green
- picks a fast per-file check for your languages (`tsc`, `ruff`, `gofmt`, `cargo check` and so on) for the edit hook
- proposes `alwaysEscalate` paths and migration rules from your actual tree
- shows you everything it will write and asks once before writing
- writes `factory/config.json`, the `factory/` folders and `kaizen.md`, adds
  the `cli` key, merges worktree and gate settings into `.gitignore`, and
  links the station agents
- asks for three to five starter tickets, offers to commit the setup, and runs preflight

### 4. Decide what a person must see

This is the most important decision when you adapt the factory. Put in
`alwaysEscalate` every path where a wrong merge is expensive: auth, billing,
infrastructure, CI config, dependency manifests, and the factory's own files
(`.pi/`, `.agents/` and `factory/`) so the factory can't change its own rules.
Set `maxDiffLines` low enough that large changes get a human look.

Don't escalate everything. A factory that sends every ticket to you is just a
slower way to write code yourself.

### 5. Write tickets the line can finish

Good tickets are small, describe behavior a user can see, and say what done
looks like.

| Works well | Goes badly |
| --- | --- |
| "Add a search box above the list that filters papers by title or author as you type, case-insensitive." | "Improve search." |
| "Add tests for PATCH /api/papers/:id covering an unknown id (404), a non-JSON body (400) and a missing status (400)." | "Add more tests." |
| One feature per ticket, with `depends_on` for ordering | Five features in one ticket |

Keep design and taste work out of the factory. The evaluator judges against
the spec, so "make it look nicer" will pass anything.

### 6. Start small

Run `/skill:factory-run 1` on a small, well-specified ticket. Read every
station's output. Then raise the number. Use `/skill:factory-board` to track
how many tickets merge on the first build and how many need you. When those
numbers get worse, look at the kaizen backlog.

## Settings you can change

`factory/config.json`. The second column shows this repo's values.

| Key | This repo | What it controls |
| --- | --- | --- |
| `defaultBranch` | `main` | The branch tickets build from and merge into |
| `maxParallel` | `3` | Tickets per `/skill:factory-run` |
| `maxRounds` | `2` | Builds per ticket before it goes to a person |
| `stations` | `{}` | Optional per-station models, for example `{"builder": "sonnet", "evaluator": "opus:high"}`. Empty means every station runs on the session's model. |
| `cli` | `node pi-factory/scripts/cli.ts` | How agents invoke the factory CLI from the repository root |
| `worktrees.dir` | `.pi/worktrees/` | Where isolated builder checkouts live (must be gitignored) |
| `gate.maxBlocks` | `3` | How many times the stop cord sends a builder back before it gives up |
| `commands.setup` | `npm ci ...` | Installs dependencies in a new worktree |
| `commands.check` | `npm run check` | Run by the stop cord and the merge queue |
| `commands.e2e` | `npm run e2e` | Run by builders and the evaluator |
| `commands.screenshot` | `npm run screenshot -- --out {out}` | Evaluator evidence. `{out}` is replaced with the file path. `true` means no UI, and visual criteria need a test instead. |
| `editChecks` | `*.ts`: `tsc`, `*.js` and `*.mjs`: `node --check` | Per-file checks run after every edit, keyed by glob. `{file}` is replaced with the edited path. Keep them fast. |
| `migrations.path` | `migrations/` | Where schema migrations live. Leave `migrations` out if your project has none. |
| `migrations.destructive` | `\b(DROP\|RENAME\|DELETE)\b` | A regular expression. A new migration that matches it goes to a person. |
| `alwaysEscalate` | `.pi/`, `.agents/`, `pi-factory/`, `factory/`, `package.json`, `package-lock.json` | Path prefixes that always go to a person |
| `maxDiffLines` | `400` | Diffs larger than this go to a person |

Station tool lists live in `pi-factory/agents/*.md` (and in `.pi/agents/`,
which `factory install` links to them). Models are optional per station under
`stations` in `factory/config.json`; change them there and run `factory
install` again only if you changed an agent file.

## Differences from the Claude Code version

Same line, different harness. What changed and why:

| | Claude Code version | This version |
| --- | --- | --- |
| Command syntax | `/factory:run 3` | `/skill:factory-run 3` (pi skill names are hyphenated) |
| Stations | subagents in `.claude/agents` with `isolation: worktree` | agent definitions in `.pi/agents`; isolation is a worktree the CLI creates, because pi agent files describe the prompt, not the checkout |
| Hooks | shell scripts on `PostToolUse` / `SubagentStop` | one TypeScript extension on `tool_result` / `agent_before_settle`, the events pi exposes |
| Stop cord state | `$worktree/.factory/gate-blocks` | `.factory-worktree.json` at the worktree root, gitignored |
| Worktrees | `.claude/worktrees/` | `.pi/worktrees/` |
| Cost accounting | run JSON from `claude -p` | dropped (child usage is visible in the subagent result; the report still counts rounds, fails and minutes) |
| Plugin loading | `claude --plugin-dir`, `claude plugin install` | `pi install ./pi-factory`, and `.pi/settings.json` in the repo |

One thing to know about pi's project trust: a worktree under `.pi/worktrees/`
is a new project path. If you installed the package in personal scope, pi
loads it there without asking — that is why personal scope is the
recommendation. With project scope only, the stop cord and edit check will not
run inside builders until the worktree path is trusted.

## Troubleshooting

**`factory: factory/config.json not found`** — run `/skill:factory-init`.
**`Unknown agent: "factory-builder"`** — the station agents are missing from
`.pi/agents/`; run `npm run factory -- install`.
**A builder finished without the stop cord firing** — the hooks are not loaded
in the worktree's pi process. Check the install scope (`pi list`); personal
scope covers headless subagents, project scope needs a trusted worktree path.
**`add .pi/worktrees/ to .gitignore`** — `/skill:factory-init` lists it; add
it by hand if you prefer.
**Headless runs from the issue listener do nothing** — the listener runs
`pi -a` to trust the repository for the run; make sure the package is installed
and the repository is on the default branch with a clean tree.

## Repo map

```
pi-factory/                the factory as a pi package
  agents/factory-*.md      the four stations
  skills/factory-*/SKILL.md  run, board, approve, reject, add, init
  hooks/index.ts           edit check + stop cord (pi extension)
  scripts/cli.ts           the deterministic half of the factory
  scripts/listen-issues.sh GitHub issue intake
  bin/factory              CLI shim
src/ server.ts db.ts llm.ts  the app's server, database and LLM client
public/                    the client: html, css and ES modules, no build step
migrations/NNN-*.sql       the schema, applied in order
factory/                   tickets, specs, run records, evidence, kaizen
.pi/agents/                the station agents, linked from pi-factory/agents/
test/                      node:test unit tests, offline
e2e/                       Playwright specs, one per area
```
