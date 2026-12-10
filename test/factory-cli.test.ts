import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The CLI dispatches on import; this env var makes it importable for the
// pure-function tests below. Subprocess runs clear it again.
process.env.FACTORY_CLI = "test";
const { parseTicketBody } = await import("../pi-factory/scripts/cli.ts");
const { wildcardMatch } = await import("../pi-factory/hooks/index.ts");

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CLI = join(ROOT, "pi-factory", "scripts", "cli.ts");

/** Runs the CLI as a subprocess, like a station agent would. */
function factory(args: string[], cwd: string): string {
  return execFileSync(process.execPath, ["--no-warnings=ExperimentalWarning", CLI, ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, FACTORY_CLI: "" },
  });
}

/** A throwaway repository with a factory config and four tickets. */
function tmpRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "factory-"));
  const run = (args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "ignore" });
  run(["init", "-q", "-b", "main"]);
  run(["config", "user.email", "factory@test"]);
  run(["config", "user.name", "factory test"]);
  mkdirSync(join(dir, "factory", "tickets"), { recursive: true });
  writeFileSync(
    join(dir, ".gitignore"),
    [".pi/worktrees/", ".factory/", ".factory-worktree.json", "factory/evidence/*", "!factory/evidence/.gitkeep"].join("\n"),
  );
  writeFileSync(
    join(dir, "factory", "config.json"),
    JSON.stringify(
      {
        defaultBranch: "main",
        maxParallel: 3,
        maxRounds: 2,
        worktrees: { dir: ".pi/worktrees/" },
        gate: { maxBlocks: 3 },
        commands: { setup: "true", check: "true", e2e: "true", screenshot: "true" },
        editChecks: {},
        alwaysEscalate: [".pi/", "factory/"],
        maxDiffLines: 400,
      },
      null,
      2,
    ),
  );
  const ticket = (id: string, title: string, status: string, priority: number, dependsOn: string[] = []) =>
    writeFileSync(
      join(dir, "factory", "tickets", `${id}.md`),
      `---\nid: ${id}\ntitle: ${title}\nstatus: ${status}\ntype: feature\npriority: ${priority}\ndepends_on: [${dependsOn.join(", ")}]\nsource: seed\n---\n\n## Request\n\n${title}.\n`,
    );
  ticket("T-001", "First", "ready", 3);
  ticket("T-002", "Second", "ready", 1);
  ticket("T-003", "Third", "ready", 2, ["T-009"]);
  ticket("T-004", "Done already", "merged", 3);
  run(["add", "-A"]);
  run(["commit", "-qm", "seed"]);
  return realpathSync(dir);
}

test("parseTicketBody reads frontmatter, body and defaults", () => {
  const t = parseTicketBody(
    "---\nid: T-002\ntitle: Search papers\nstatus: ready\ntype: feature\npriority: 2\ndepends_on: [T-004]\nsource: seed\n---\n\n## Request\n\nSearch.\n",
    "T-002.md",
  );
  assert.equal(t.id, "T-002");
  assert.equal(t.title, "Search papers");
  assert.equal(t.priority, 2);
  assert.deepEqual(t.depends_on, ["T-004"]);
  assert.match(t.body, /## Request/);
});

test("parseTicketBody falls back to defaults", () => {
  const t = parseTicketBody("---\nid: T-005\n---\nbody", "T-005.md");
  assert.equal(t.status, "ready");
  assert.equal(t.type, "feature");
  assert.equal(t.priority, 5);
  assert.deepEqual(t.depends_on, []);
  assert.equal(t.source, "manual");
});

test("wildcardMatch lets '*' cross directories, like editChecks expect", () => {
  assert.ok(wildcardMatch("*.ts", "src/server.ts"));
  assert.ok(wildcardMatch("*.ts", "a/b/c.ts"));
  assert.ok(!wildcardMatch("*.ts", "src/server.js"));
  assert.ok(wildcardMatch("*.js", "public/js/main.js"));
  assert.ok(wildcardMatch("migrations/*.sql", "migrations/001-init.sql"));
  assert.ok(wildcardMatch("migrations/*.sql", "migrations/sub/001-init.sql"));
  assert.ok(!wildcardMatch("src/*", "public/index.html"));
});

test("the CLI boards tickets and picks ready ones by priority", () => {
  const dir = tmpRepo();
  try {
    assert.match(factory(["board"], dir), /T-001/);
    const next = JSON.parse(factory(["next", "2"], dir));
    assert.deepEqual(
      next.map((t: { id: string }) => t.id),
      ["T-002", "T-001"],
    );
    // T-003 depends on T-009, which never merged, so it is never picked.
    const all = JSON.parse(factory(["next", "9"], dir));
    assert.ok(!all.some((t: { id: string }) => t.id === "T-003"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the CLI sets a status and logs it to the run record", () => {
  const dir = tmpRepo();
  try {
    factory(["set", "T-001", "building"], dir);
    factory(["log", "T-001", "build", JSON.stringify({ round: 1, branch: "worktree-t-001-r1" })], dir);
    const run = JSON.parse(readFileSync(join(dir, "factory", "runs", "T-001.json"), "utf8"));
    assert.equal(run.ticket, "T-001");
    assert.deepEqual(
      run.events.map((e: { stage: string }) => e.stage),
      ["status", "build"],
    );
    const ticket = readFileSync(join(dir, "factory", "tickets", "T-001.md"), "utf8");
    assert.match(ticket, /^status: building$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("worktree add creates an isolated checkout the line can build in", () => {
  const dir = tmpRepo();
  try {
    const added = JSON.parse(factory(["worktree", "add", "T-001"], dir));
    assert.equal(added.branch, "worktree-t-001-r1");
    assert.ok(added.worktree.endsWith(join(".pi", "worktrees", "t-001-r1")));
    assert.ok(existsSync(join(added.worktree, "factory", "config.json")));
    // The marker tells the stop cord which ticket this checkout belongs to.
    const marker = JSON.parse(readFileSync(join(added.worktree, ".factory-worktree.json"), "utf8"));
    assert.equal(marker.ticket, "T-001");
    assert.equal(marker.role, "builder");
    assert.equal(marker.repoRoot, dir);

    assert.equal(JSON.parse(factory(["worktree", "list"], dir)).length, 1);

    const removed = JSON.parse(factory(["worktree", "remove", "T-001"], dir));
    assert.ok(removed.removed.endsWith(join(".pi", "worktrees", "t-001-r1")));
    assert.ok(!existsSync(added.worktree));
    assert.deepEqual(JSON.parse(factory(["worktree", "list"], dir)), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("escalation-check flags protected paths and deletions", () => {
  const dir = tmpRepo();
  try {
    const run = (args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "ignore" });
    run(["checkout", "-q", "-b", "worktree-t-001-r1"]);
    mkdirSync(join(dir, ".pi"), { recursive: true });
    writeFileSync(join(dir, ".pi", "settings.json"), "{}\n");
    rmSync(join(dir, "factory", "tickets", "T-003.md"));
    run(["add", "-A"]);
    run(["commit", "-qm", "change"]);
    const check = JSON.parse(factory(["escalation-check", "worktree-t-001-r1"], dir));
    assert.equal(check.mustEscalate, true);
    assert.ok(check.reasons.some((r: string) => r.includes("protected path")));
    assert.ok(check.reasons.some((r: string) => r.includes("deletes")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("merge turns an approved branch into a merged ticket", () => {
  const dir = tmpRepo();
  try {
    const added = JSON.parse(factory(["worktree", "add", "T-001"], dir));
    writeFileSync(join(added.worktree, "notes.txt"), "built by the line\n");
    execFileSync("git", ["add", "-A"], { cwd: added.worktree, stdio: "ignore" });
    execFileSync(
      "git",
      ["commit", "-qm", "T-001: First"],
      { cwd: added.worktree, stdio: "ignore", env: { ...process.env, GIT_COMMITTER_EMAIL: "factory@test", GIT_COMMITTER_NAME: "factory test" } },
    );
    const result = JSON.parse(factory(["merge", "T-001", added.branch], dir));
    assert.equal(result.result, "merged");
    const ticket = readFileSync(join(dir, "factory", "tickets", "T-001.md"), "utf8");
    assert.match(ticket, /^status: merged$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("install links the station agents into .pi/agents", () => {
  const dir = tmpRepo();
  try {
    mkdirSync(join(dir, ".pi"), { recursive: true });
    assert.equal(JSON.parse(factory(["install"], dir)).agents, 4);
    for (const name of ["factory-spec-writer", "factory-builder", "factory-evaluator", "factory-approver"]) {
      const linked = join(dir, ".pi", "agents", `${name}.md`);
      assert.ok(existsSync(linked), `${name} should be linked`);
      assert.equal(readFileSync(linked, "utf8"), readFileSync(join(ROOT, "pi-factory", "agents", `${name}.md`), "utf8"));
    }
    // Running it twice keeps the same four links.
    assert.equal(JSON.parse(factory(["install"], dir)).agents, 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
