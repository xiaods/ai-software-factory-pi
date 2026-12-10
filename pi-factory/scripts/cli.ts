// The factory's deterministic half. Agents decide; this script records,
// selects, isolates and merges, so those steps behave the same on every run.
//
//   factory <command> [args]        (on PATH while the pi package is enabled)
//   node pi-factory/scripts/cli.ts <command>   (from a checkout)
//   node <plugin>/dist/cli.js <command>        (from an npm install)
//   npx --yes @xds2000/pi-factory@1 <command>
//
// Commands
//   version                         print this package's name and version
//   preflight                       check the main checkout is ready to run the line
//   board                           show every ticket grouped by status
//   next [n]                        JSON list of up to n tickets ready to start
//   show <id>                       print a ticket, its spec, and its run record
//   set <id> <status> [note]        move a ticket to a new status
//   add --title <t> [--body <b>] [--body-file <f>] [--source <s>] [--type <t>]
//   log <id> <stage> [json]         append an event to the ticket's run record
//   escalation-check <branch>       hard rules the approver must respect (JSON)
//   worktree add <id> [--branch <b>]  create an isolated checkout for one ticket
//   worktree list                   every worktree the line has created
//   worktree remove <id|path>       delete a worktree and its branch
//   merge <id> <branch>             merge one approved branch (the merge queue)
//   install                         link this plugin's agents into .pi/agents/
//   commit-ledger [message]         commit changes under factory/
//   report                          yield, rework and escalation numbers
//
// Every command is safe to run from any checkout of the repository: it finds
// the git root itself. Ledger commands (set, log, add) write to the
// factory/ directory of the main checkout, so run them from there.
import { execFileSync, execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, symlinkSync, rmSync, lstatSync, unlinkSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { homedir } from "node:os";

const PLUGIN_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN = JSON.parse(readFileSync(join(PLUGIN_DIR, "package.json"), "utf8")) as { name: string; version: string };

const STATUSES = [
  "ready",
  "specced",
  "building",
  "reviewing",
  "approved",
  "needs-human",
  "merged",
  "rejected",
] as const;
type Status = (typeof STATUSES)[number];
const TERMINAL: Status[] = ["merged", "rejected"];

interface Config {
  defaultBranch: string;
  maxParallel: number;
  maxRounds: number;
  cli?: string;
  worktrees?: { dir?: string };
  gate?: { maxBlocks?: number };
  commands: { setup: string; check: string; e2e: string; screenshot: string };
  alwaysEscalate: string[];
  maxDiffLines: number;
  migrations?: { path: string; destructive: string };
}

interface Ticket {
  id: string;
  title: string;
  status: Status;
  type: string;
  priority: number;
  depends_on: string[];
  source: string;
  body: string;
  file: string;
}

interface RunEvent {
  at: string;
  stage: string;
  [key: string]: unknown;
}

interface RunRecord {
  ticket: string;
  title: string;
  startedAt: string;
  finishedAt?: string;
  outcome?: string;
  events: RunEvent[];
}

interface WorktreeMarker {
  repoRoot: string;
  ticket: string;
  branch: string;
  worktree: string;
  role: "builder";
  gateBlocks?: number;
  createdAt: string;
}

// ---------- root and config (lazy so tests can import this module) ----------

function gitRoot(cwd: string): string {
  return execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" }).trim();
}

function readConfig(root: string): Config {
  const path = join(root, "factory", "config.json");
  if (!existsSync(path)) throw new Error(`${path} not found. Run /skill:factory-init in this repository first.`);
  return JSON.parse(readFileSync(path, "utf8")) as Config;
}

function worktreesDir(root: string, config: Config): string {
  return join(root, config.worktrees?.dir ?? ".pi/worktrees/");
}

function gateMaxBlocks(config: Config): number {
  return config.gate?.maxBlocks ?? 3;
}

// ---------- tickets ----------

export function parseTicketBody(raw: string, file: string): Ticket {
  const match = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) throw new Error(`${file} has no frontmatter`);
  const fields: Record<string, string> = {};
  for (const line of match[1].split("\n")) {
    const kv = line.match(/^(\w+):\s*(.*)$/);
    if (kv) fields[kv[1]] = kv[2].trim();
  }
  const deps = (fields.depends_on ?? "[]").replace(/[[\]]/g, "").split(",").map((s) => s.trim()).filter(Boolean);
  return {
    id: fields.id,
    title: fields.title,
    status: (fields.status ?? "ready") as Status,
    type: fields.type ?? "feature",
    priority: Number(fields.priority ?? 5),
    depends_on: deps,
    source: fields.source ?? "manual",
    body: match[2].trim(),
    file,
  };
}

function writeTicket(t: Ticket): void {
  const front = [
    "---",
    `id: ${t.id}`,
    `title: ${t.title}`,
    `status: ${t.status}`,
    `type: ${t.type}`,
    `priority: ${t.priority}`,
    `depends_on: [${t.depends_on.join(", ")}]`,
    `source: ${t.source}`,
    "---",
    "",
  ].join("\n");
  writeFileSync(t.file, `${front}${t.body}\n`);
}

function allTickets(root: string): Ticket[] {
  const dir = join(root, "factory", "tickets");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => parseTicketBody(readFileSync(join(dir, f), "utf8"), join(dir, f)))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function getTicket(root: string, id: string): Ticket {
  const t = allTickets(root).find((x) => x.id === id);
  if (!t) fail(`unknown ticket ${id}`);
  return t;
}

// ---------- run records ----------

function runPath(root: string, id: string): string {
  return join(root, "factory", "runs", `${id}.json`);
}

function readRun(root: string, t: Ticket): RunRecord {
  const p = runPath(root, t.id);
  if (existsSync(p)) return JSON.parse(readFileSync(p, "utf8")) as RunRecord;
  return { ticket: t.id, title: t.title, startedAt: now(), events: [] };
}

function appendEvent(root: string, t: Ticket, stage: string, data: Record<string, unknown> = {}): void {
  mkdirSync(join(root, "factory", "runs"), { recursive: true });
  const run = readRun(root, t);
  run.events.push({ at: now(), stage, ...data });
  if (TERMINAL.includes(t.status) || stage === "needs-human") {
    run.outcome = t.status === "merged" || t.status === "rejected" ? t.status : "needs-human";
    run.finishedAt = now();
  }
  writeFileSync(runPath(root, t.id), `${JSON.stringify(run, null, 2)}\n`);
}

// ---------- git helpers ----------

function git(root: string, args: string[], opts: { allowFail?: boolean } = {}): { ok: boolean; out: string } {
  try {
    const out = execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { ok: true, out: out.trimEnd() };
  } catch (err) {
    if (!opts.allowFail) throw err;
    const e = err as { stdout?: string; stderr?: string };
    return { ok: false, out: `${e.stdout ?? ""}${e.stderr ?? ""}`.trim() };
  }
}

function dirtyOutsideFactory(root: string): string[] {
  const lines = git(root, ["status", "--porcelain"]).out.split("\n").filter(Boolean);
  return lines.map((l) => l.slice(3)).filter((p) => !p.startsWith("factory/"));
}

function commitLedger(root: string, message: string): boolean {
  git(root, ["add", "factory"]);
  const staged = git(root, ["diff", "--cached", "--quiet"], { allowFail: true });
  if (staged.ok) return false;
  git(root, ["commit", "-m", message, "--no-verify"]);
  return true;
}

// ---------- commands ----------

function preflight(root: string, config: Config): void {
  const problems: string[] = [];
  const branch = git(root, ["branch", "--show-current"]).out;
  if (branch !== config.defaultBranch) problems.push(`main checkout is on '${branch}', expected '${config.defaultBranch}'`);
  const dirty = dirtyOutsideFactory(root);
  if (dirty.length) problems.push(`uncommitted changes outside factory/: ${dirty.join(", ")}`);
  if (existsSync(join(root, "package.json")) && !existsSync(join(root, "node_modules")))
    problems.push(`dependencies missing, run: ${config.commands.setup}`);
  const ignore = existsSync(join(root, ".gitignore")) ? readFileSync(join(root, ".gitignore"), "utf8") : "";
  const worktreeDir = relative(root, worktreesDir(root, config));
  if (!ignore.includes(worktreeDir)) problems.push(`add ${worktreeDir}/ to .gitignore`);
  const agentsDir = join(root, ".pi", "agents");
  const staleAgents = stationAgents().filter((f) => !existsSync(join(agentsDir, f)));
  if (staleAgents.length)
    problems.push(`station agents missing or dangling in .pi/agents (${staleAgents.join(", ")}), run: ${cliCommand(root)} install`);
  if (problems.length) {
    console.log(JSON.stringify({ ok: false, problems }, null, 2));
    process.exit(1);
  }
  console.log(
    JSON.stringify({ ok: true, branch, maxParallel: config.maxParallel, maxRounds: config.maxRounds }, null, 2),
  );
}

function board(root: string): void {
  const tickets = allTickets(root);
  for (const status of STATUSES) {
    const group = tickets.filter((t) => t.status === status);
    if (!group.length) continue;
    console.log(`\n${status.toUpperCase()} (${group.length})`);
    for (const t of group) console.log(`  ${t.id}  ${t.title}`);
  }
  console.log("");
}

function next(root: string, n: number): void {
  const tickets = allTickets(root);
  const merged = new Set(tickets.filter((t) => t.status === "merged").map((t) => t.id));
  const ready = tickets
    .filter((t) => t.status === "ready" && t.depends_on.every((d) => merged.has(d)))
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
    .slice(0, n)
    .map(({ id, title, type, priority, file }) => ({ id, title, type, priority, file: file.replace(`${root}/`, "") }));
  console.log(JSON.stringify(ready, null, 2));
}

function show(root: string, id: string): void {
  const t = getTicket(root, id);
  console.log(readFileSync(t.file, "utf8"));
  const spec = join(root, "factory", "specs", `${id}.md`);
  if (existsSync(spec)) console.log(`\n----- spec -----\n${readFileSync(spec, "utf8")}`);
  if (existsSync(runPath(root, id))) console.log(`\n----- run -----\n${readFileSync(runPath(root, id), "utf8")}`);
}

function setStatus(root: string, id: string, status: string, note?: string): void {
  if (!(STATUSES as readonly string[]).includes(status)) fail(`status must be one of ${STATUSES.join(", ")}`);
  const t = getTicket(root, id);
  const from = t.status;
  t.status = status as Status;
  writeTicket(t);
  appendEvent(root, t, status === "needs-human" ? "needs-human" : "status", { from, to: status, ...(note ? { note } : {}) });
  console.log(`${id}: ${from} -> ${status}`);
}

function add(root: string, argv: string[]): void {
  const { values } = parseArgs({
    args: argv,
    options: {
      title: { type: "string" },
      body: { type: "string" },
      "body-file": { type: "string" },
      source: { type: "string", default: "manual" },
      type: { type: "string", default: "feature" },
      priority: { type: "string", default: "3" },
    },
  });
  if (!values.title) fail("add needs --title");
  const ids = allTickets(root).map((t) => Number(t.id.replace("T-", ""))).filter(Number.isFinite);
  const id = `T-${String((ids.length ? Math.max(...ids) : 0) + 1).padStart(3, "0")}`;
  const body = values["body-file"] ? readFileSync(values["body-file"], "utf8") : (values.body ?? "");
  const ticket: Ticket = {
    id,
    title: values.title.replace(/\n/g, " "),
    status: "ready",
    type: values.type!,
    priority: Number(values.priority),
    depends_on: [],
    source: values.source!,
    body: `## Request\n\n${body.trim() || values.title}`,
    file: join(root, "factory", "tickets", `${id}.md`),
  };
  writeTicket(ticket);
  console.log(id);
}

function log(root: string, id: string, stage: string, json?: string): void {
  const data = json ? (JSON.parse(json) as Record<string, unknown>) : {};
  appendEvent(root, getTicket(root, id), stage, data);
  console.log(`${id}: logged ${stage}`);
}

function escalationCheck(root: string, config: Config, branch: string): void {
  const base = config.defaultBranch;
  const files = git(root, ["diff", "--name-status", `${base}...${branch}`, "--"]).out.split("\n").filter(Boolean);
  const numstat = git(root, ["diff", "--numstat", `${base}...${branch}`, "--"]).out.split("\n").filter(Boolean);
  const lines = numstat.reduce((sum, row) => {
    const [a, d] = row.split("\t");
    return sum + (Number(a) || 0) + (Number(d) || 0);
  }, 0);
  const reasons: string[] = [];
  for (const row of files) {
    const [kind, path] = row.split("\t");
    if (kind.startsWith("D")) reasons.push(`deletes ${path}`);
    const hit = config.alwaysEscalate.find((p) => path === p || path.startsWith(p));
    if (hit) reasons.push(`touches protected path ${path}`);
    if (config.migrations && path.startsWith(config.migrations.path)) reasons.push(...migrationRisks(root, config, kind, path, branch));
  }
  if (lines > config.maxDiffLines) reasons.push(`diff is ${lines} lines (limit ${config.maxDiffLines})`);
  console.log(JSON.stringify({ branch, files: files.length, diffLines: lines, mustEscalate: reasons.length > 0, reasons }, null, 2));
}

// A new migration that only adds things can merge without a human. Editing a
// migration that already exists, or one that matches the config's
// `migrations.destructive` pattern, cannot.
function migrationRisks(root: string, config: Config, kind: string, path: string, branch: string): string[] {
  if (!kind.startsWith("A")) return [`edits existing migration ${path}`];
  const sql = git(root, ["show", `${branch}:${path}`]).out;
  const hit = sql.match(new RegExp(config.migrations!.destructive, "i"));
  const word = hit?.[1] ?? hit?.[0];
  return word ? [`migration ${path} contains ${word.toUpperCase()}`] : [];
}

// ---------- worktrees ----------
//
// Each builder gets its own checkout under .pi/worktrees/, so several tickets
// can be built at once on one machine without the stations stepping on each
// other. The marker file tells the factory hooks (the stop cord) which ticket
// this checkout belongs to. It is gitignored, and the cord's "uncommitted
// work" check ignores it.

function markerPath(worktree: string): string {
  return join(worktree, ".factory-worktree.json");
}

function readMarker(worktree: string): WorktreeMarker | undefined {
  const p = markerPath(worktree);
  if (!existsSync(p)) return undefined;
  return JSON.parse(readFileSync(p, "utf8")) as WorktreeMarker;
}

function writeMarker(marker: WorktreeMarker): void {
  writeFileSync(markerPath(marker.worktree), `${JSON.stringify(marker, null, 2)}\n`);
}

function worktreeAdd(root: string, config: Config, id: string, branch?: string): void {
  const t = getTicket(root, id);
  const dir = worktreesDir(root, config);
  const slug = id.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  mkdirSync(dir, { recursive: true });
  const round = readdirSync(dir).filter((f) => f.startsWith(`${slug}-r`)).length + 1;
  const name = `${slug}-r${round}`;
  const path = join(dir, name);
  const branchName = branch ?? `worktree-${name}`;
  const attempt = git(root, ["worktree", "add", "-b", branchName, path, config.defaultBranch], { allowFail: true });
  if (!attempt.ok) fail(`could not create worktree ${path}: ${attempt.out.split("\n").slice(-3).join(" ")}`);
  writeMarker({ repoRoot: root, ticket: t.id, branch: branchName, worktree: path, role: "builder", gateBlocks: 0, createdAt: now() });
  console.log(JSON.stringify({ id: t.id, worktree: path, branch: branchName, round }));
}

function worktreeList(root: string, config: Config): void {
  const dir = worktreesDir(root, config);
  if (!existsSync(dir)) return console.log("[]");
  const rows = readdirSync(dir)
    .map((name) => readMarker(join(dir, name)))
    .filter((m): m is WorktreeMarker => Boolean(m))
    .map(({ ticket, branch, worktree, gateBlocks }) => ({ ticket, branch, worktree, gateBlocks: gateBlocks ?? 0 }));
  console.log(JSON.stringify(rows, null, 2));
}

function worktreeRemove(root: string, config: Config, what: string): void {
  const dir = worktreesDir(root, config);
  let marker: WorktreeMarker | undefined;
  if (existsSync(what) || what.startsWith("/")) marker = readMarker(what);
  else if (/^T-\d+$/.test(what)) {
    const slug = what.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const names = existsSync(dir) ? readdirSync(dir).filter((f) => f.startsWith(`${slug}-r`)).sort().reverse() : [];
    for (const name of names) {
      const m = readMarker(join(dir, name));
      if (m) { marker = m; break; }
    }
  }
  if (!marker) fail(`no worktree found for ${what}`);
  git(root, ["worktree", "remove", "--force", marker.worktree], { allowFail: true });
  git(root, ["branch", "-D", marker.branch], { allowFail: true });
  console.log(JSON.stringify({ removed: marker.worktree, branch: marker.branch }));
}

function stationAgents(): string[] {
  const source = join(PLUGIN_DIR, "agents");
  return existsSync(source) ? readdirSync(source).filter((f) => f.endsWith(".md")) : [];
}

// How to reach this copy of the CLI from a repository root. Inside a checkout
// that is the relative path to the TypeScript source, which is what a
// committed factory/config.json wants. From an npm install it is the absolute
// path to dist/cli.js under ~/.pi/agent/npm/node_modules/, which stays the
// same across versions and is what Node can run: it will not strip types from
// a .ts file inside node_modules.
function cliCommand(root: string): string {
  const built = join(PLUGIN_DIR, "dist", "cli.js");
  const path = existsSync(built) ? built : join(PLUGIN_DIR, "scripts", "cli.ts");
  // pi installs npm packages under ~/.pi/agent/npm/node_modules/<name>/, so
  // writing that as ~/... keeps a committed factory/config.json valid for
  // every machine that installs the same package version.
  let home = homedir();
  try {
    home = realpathSync(home);
  } catch {
    // keep the un-resolved path; the comparison below simply won't match
  }
  if (path.startsWith(`${join(home, ".pi", "agent", "npm")}/`)) return `node ~${path.slice(home.length)}`;
  const rel = relative(root, path);
  return `node ${rel.startsWith("..") ? path : rel}`;
}

// ---------- install ----------
//
// pi discovers station agents in .pi/agents/, but a pi package cannot ship
// files there, so this command links the plugin's agent definitions into the
// repository. Symlinks keep a plugin update flowing; fall back to a copy when
// the filesystem does not support them. It is safe to run after every package
// update: a link that no longer resolves (npm replaced the package directory)
// is removed and made again.

function install(root: string): void {
  const target = join(root, ".pi", "agents");
  const source = join(PLUGIN_DIR, "agents");
  const agents = stationAgents();
  if (!agents.length) fail(`no agents/ directory in ${PLUGIN_DIR}`);
  mkdirSync(target, { recursive: true });
  let linked = 0;
  for (const file of agents) {
    const to = join(target, file);
    const from = join(source, file);
    if (existsSync(to)) {
      if (readFileSync(to, "utf8") === readFileSync(from, "utf8")) linked++;
      continue;
    }
    // A dangling symlink from an older install: drop it, then link again.
    if (lstatSync(to, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(to);
    try {
      symlinkSync(relative(dirname(to), from), to);
    } catch {
      writeFileSync(to, readFileSync(from, "utf8"));
    }
    linked++;
  }
  console.log(JSON.stringify({ agents: linked, dir: target, plugin: PLUGIN_DIR, cli: cliCommand(root), version: `${PLUGIN.name}@${PLUGIN.version}` }, null, 2));
}

function merge(root: string, config: Config, id: string, branch: string): void {
  const t = getTicket(root, id);
  const current = git(root, ["branch", "--show-current"]).out;
  if (current !== config.defaultBranch) fail(`merge must run on ${config.defaultBranch}, not ${current}`);
  commitLedger(root, `factory: ledger before merging ${id}`);
  const dirty = dirtyOutsideFactory(root);
  if (dirty.length) fail(`main checkout has uncommitted changes: ${dirty.join(", ")}`);

  const attempt = git(root, ["merge", "--no-ff", "--no-commit", branch], { allowFail: true });
  if (!attempt.ok) {
    git(root, ["merge", "--abort"], { allowFail: true });
    appendEvent(root, t, "merge", { result: "conflict", branch });
    commitLedger(root, `factory: ${id} merge conflict`);
    console.log(JSON.stringify({ id, result: "conflict", detail: attempt.out.split("\n").slice(-5) }));
    process.exit(3);
  }

  try {
    execSync(config.commands.check, { cwd: root, stdio: "pipe" });
  } catch (err) {
    git(root, ["merge", "--abort"], { allowFail: true });
    const out = String((err as { stdout?: Buffer }).stdout ?? "").split("\n").slice(-15).join("\n");
    appendEvent(root, t, "merge", { result: "checks-failed", branch });
    commitLedger(root, `factory: ${id} failed checks after merge`);
    console.log(JSON.stringify({ id, result: "checks-failed", detail: out }));
    process.exit(4);
  }

  git(root, ["commit", "--no-verify", "-m", `factory: merge ${id} ${t.title}`]);
  t.status = "merged";
  writeTicket(t);
  appendEvent(root, t, "merge", { result: "merged", branch, commit: git(root, ["rev-parse", "--short", "HEAD"]).out });
  commitLedger(root, `factory: ${id} merged`);
  console.log(JSON.stringify({ id, result: "merged", branch }));
}

function report(root: string): void {
  const runsDir = join(root, "factory", "runs");
  if (!existsSync(runsDir)) return console.log("no runs yet");
  const runs = readdirSync(runsDir)
    .filter((f) => /^T-\d+\.json$/.test(f))
    .map((f) => JSON.parse(readFileSync(join(runsDir, f), "utf8")) as RunRecord);
  if (!runs.length) return console.log("no runs yet");

  const rows = runs.map((r) => {
    const rounds = r.events.filter((e) => e.stage === "build").length;
    const fails = r.events.filter((e) => e.stage === "evaluate" && e.verdict === "FAIL").length;
    const minutes = r.finishedAt ? (Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 60000 : undefined;
    return { ticket: r.ticket, outcome: r.outcome ?? "in progress", rounds, evaluatorFails: fails, minutes };
  });

  console.table(
    rows.map((r) => ({
      ticket: r.ticket,
      outcome: r.outcome,
      rounds: r.rounds,
      "eval fails": r.evaluatorFails,
      minutes: r.minutes?.toFixed(1) ?? "",
    })),
  );

  const done = rows.filter((r) => r.outcome !== "in progress");
  const merged = done.filter((r) => r.outcome === "merged");
  const firstTime = merged.filter((r) => r.rounds <= 1);
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "n/a");
  console.log(`finished: ${done.length}`);
  console.log(`merged: ${merged.length} (${pct(merged.length, done.length)})`);
  console.log(`merged on the first build: ${firstTime.length} (${pct(firstTime.length, merged.length)})`);
  console.log(`sent to a human: ${done.filter((r) => r.outcome === "needs-human").length}`);
}

// ---------- utils ----------

function now(): string {
  return new Date().toISOString();
}

function fail(message: string): never {
  console.error(`factory: ${message}`);
  process.exit(1);
}

// ---------- dispatch ----------

function main(): void {
  const [command, ...rest] = process.argv.slice(2);
  // `version` answers before the repository is inspected, so it also works
  // outside a checkout: it tells you which installed copy of the plugin runs.
  if (command === "version" || command === "--version" || command === "-v") return console.log(`${PLUGIN.name}@${PLUGIN.version}`);
  const root = gitRoot(process.cwd());
  const config = readConfig(root);
  switch (command) {
    case "preflight":
      return preflight(root, config);
    case "board":
      return board(root);
    case "next":
      return next(root, Number(rest[0] ?? config.maxParallel));
    case "show":
      return show(root, rest[0]);
    case "set":
      return setStatus(root, rest[0], rest[1], rest.slice(2).join(" ") || undefined);
    case "add":
      return add(root, rest);
    case "log":
      return log(root, rest[0], rest[1], rest[2]);
    case "escalation-check":
      return escalationCheck(root, config, rest[0]);
    case "worktree":
      if (rest[0] === "add") return worktreeAdd(root, config, rest[1], rest[2] === "--branch" ? rest[3] : undefined);
      if (rest[0] === "list") return worktreeList(root, config);
      if (rest[0] === "remove") return worktreeRemove(root, config, rest[1]);
      return fail(`worktree needs add, list or remove, not '${rest[0]}'`);
    case "install":
      return install(root);
    case "merge":
      return merge(root, config, rest[0], rest[1]);
    case "commit-ledger":
      return console.log(commitLedger(root, rest.join(" ") || "factory: update ledger") ? "committed" : "nothing to commit");
    case "report":
      return report(root);
    default:
      console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(0, 24).join("\n"));
      process.exit(command ? 1 : 0);
  }
}

if (process.env.FACTORY_CLI !== "test") main();
