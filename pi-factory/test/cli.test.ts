// The CLI as an installed package: the parts publishing depends on.
// `version` must work outside a repository, `install` must be re-runnable
// after an npm update replaces the package directory, and `preflight` must
// name a stale agent link instead of passing.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(PACKAGE_DIR, "scripts", "cli.ts");
const PACKAGE = JSON.parse(readFileSync(join(PACKAGE_DIR, "package.json"), "utf8")) as { name: string; version: string };

function factory(cwd: string, ...args: string[]): string {
  return run(cwd, ...args).stdout;
}

// Preflight exits non-zero on problems and prints them as JSON on stdout, so
// tests that expect a failure read the status instead of catching.
function run(cwd: string, ...args: string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, ["--no-warnings=ExperimentalWarning", CLI, ...args], {
    cwd,
    encoding: "utf8",
  });
  return { status: result.status ?? 1, stdout: result.stdout.trimEnd(), stderr: result.stderr.trimEnd() };
}

function repo(): string {
  const root = mkdtempSync(join(tmpdir(), "factory-cli-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  writeFileSync(join(root, ".gitignore"), ".pi/worktrees/\n.factory/\n.factory-worktree.json\n");
  mkdirSync(join(root, "factory"), { recursive: true });
  writeFileSync(
    join(root, "factory", "config.json"),
    JSON.stringify({
      defaultBranch: "main",
      maxParallel: 1,
      maxRounds: 1,
      cli: `node ${CLI}`,
      worktrees: { dir: ".pi/worktrees/" },
      commands: { setup: "true", check: "true", e2e: "true", screenshot: "true" },
      alwaysEscalate: ["factory/"],
      maxDiffLines: 400,
    }),
  );
  git("add", ".");
  git("commit", "-q", "-m", "init");
  return root;
}

test("version works outside a repository and matches package.json", () => {
  const empty = mkdtempSync(join(tmpdir(), "factory-version-"));
  try {
    assert.equal(factory(empty, "version"), `${PACKAGE.name}@${PACKAGE.version}`);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

test("install links the station agents and can be run again", () => {
  const root = repo();
  try {
    const first = JSON.parse(factory(root, "install")) as { agents: number; cli: string; version: string };
    assert.equal(first.agents, readdirSync(join(PACKAGE_DIR, "agents")).filter((f) => f.endsWith(".md")).length);
    assert.equal(first.version, `${PACKAGE.name}@${PACKAGE.version}`);
    assert.match(first.cli, /(dist\/cli\.js|scripts\/cli\.ts)$/);
    for (const file of readdirSync(join(PACKAGE_DIR, "agents"))) {
      assert.equal(readFileSync(join(root, ".pi", "agents", file), "utf8"), readFileSync(join(PACKAGE_DIR, "agents", file), "utf8"));
    }
    // Running it again is a no-op, not an error.
    assert.equal((JSON.parse(factory(root, "install")) as { agents: number }).agents, first.agents);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("install repairs a link left dangling by a package update", () => {
  const root = repo();
  try {
    factory(root, "install");
    const link = join(root, ".pi", "agents", "factory-builder.md");
    unlinkSync(link);
    symlinkSync("/nonexistent/old/node_modules/@xds2000/pi-factory/agents/factory-builder.md", link);
    factory(root, "install");
    assert.equal(readFileSync(link, "utf8"), readFileSync(join(PACKAGE_DIR, "agents", "factory-builder.md"), "utf8"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("preflight reports missing station agents and passes once they are linked", () => {
  const root = repo();
  try {
    const blocked = run(root, "preflight");
    assert.equal(blocked.status, 1);
    assert.match(blocked.stdout, /station agents missing/);
    factory(root, "install");
    execFileSync("git", ["add", ".pi/agents"], { cwd: root, stdio: "pipe" });
    execFileSync("git", ["commit", "-q", "-m", "agents"], { cwd: root, stdio: "pipe" });
    const result = JSON.parse(factory(root, "preflight")) as { ok: boolean };
    assert.equal(result.ok, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
