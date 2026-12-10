// The factory's quality hooks for pi, replacing the shell hooks of the
// Claude Code version:
//
//   tool_result (write|edit) -> the per-file checks under `editChecks` in
//     factory/config.json, run on the file as written. A failing check turns
//     the tool result into an error for the agent that made the edit, so
//     mistakes are caught at the station instead of three stages later.
//
//   agent_before_settle      -> the stop cord. A builder cannot finish while
//     it has uncommitted work or a failing check command. Blocking appends the
//     reason as the builder's next instruction. After `gate.maxBlocks`
//     attempts (3 by default) the gate gives up and lets it stop, so the line
//     escalates instead of looping.
//
// Both hooks are inert unless the working directory belongs to a factory:
// they look for factory/config.json in the checkout that the file or session
// lives in. Install the package once (`pi install ./pi-factory`) and every pi
// process gets them, including the headless subagents the line spawns.
//
// This module imports nothing from pi on purpose: it runs inside the pi
// process and is also type checked by the repository's own `npm run check`.
// The shapes below are the parts of the extension and event APIs this file
// uses; pi supplies the real objects at runtime.

interface ExtensionApi {
  on(event: "tool_result", handler: (event: ToolResultEvent, ctx: ExtensionContext) => Promise<ToolResultPatch | void>): void;
  on(event: "agent_before_settle", handler: (event: BeforeSettleEvent, ctx: ExtensionContext) => Promise<BeforeSettleResult | void>): void;
}

interface ExtensionContext {
  /** The session's working directory. */
  cwd: string;
}

interface ToolResultEvent {
  toolName: string;
  toolCallId: string;
  input: { path?: string; [key: string]: unknown };
  isError?: boolean;
}

interface ToolResultPatch {
  content?: { type: "text"; text: string }[];
  isError?: boolean;
}

interface BeforeSettleEvent {
  entries: SessionEntry[];
}

interface SessionEntry {
  type: string;
  customType?: string;
  content?: string;
  display?: boolean;
}

interface BeforeSettleResult {
  entries: SessionEntry[];
  continue: boolean;
}

interface FactoryConfig {
  gate?: { maxBlocks?: number };
  commands?: { check?: string };
  editChecks?: Record<string, string>;
}

interface WorktreeMarker {
  repoRoot: string;
  ticket: string;
  branch: string;
  worktree: string;
  role: "builder";
  gateBlocks?: number;
}

const MARKER_FILE = ".factory-worktree.json";
const MAX_OUTPUT_LINES = 30;

export default function (pi: ExtensionApi): void {
  pi.on("tool_result", async (event, _ctx) => {
    try {
      return await checkEdit(event);
    } catch (err) {
      console.error(`factory edit check failed: ${(err as Error).message ?? err}`);
    }
  });

  pi.on("agent_before_settle", async (event, ctx) => {
    try {
      return await stopCord(event, ctx);
    } catch (err) {
      console.error(`factory stop cord failed: ${(err as Error).message ?? err}`);
    }
  });
}

// ----------------------------- edit check -----------------------------

async function checkEdit(event: ToolResultEvent): Promise<ToolResultPatch | void> {
  if (event.toolName !== "write" && event.toolName !== "edit") return;
  if (event.isError) return;
  const file = event.input.path;
  if (!file || !existsSync(file)) return;

  const root = findFactoryRoot(dirname(file));
  if (!root) return;
  const config = readConfig(root);
  if (!config.editChecks) return;

  const rel = relative(root, file);
  for (const [pattern, cmdTemplate] of Object.entries(config.editChecks)) {
    if (!wildcardMatch(pattern, rel)) continue;
    const cmd = cmdTemplate.replaceAll("{file}", rel);
    const { code, out } = run(cmd, root);
    if (code !== 0) {
      const tail = out.split("\n").slice(0, MAX_OUTPUT_LINES).join("\n").trim();
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `Edit check failed after editing ${rel} (${pattern}: ${cmd}):\n${tail}\nFix the file before you continue.`,
          },
        ],
      };
    }
  }
}

// ----------------------------- stop cord -----------------------------

async function stopCord(event: BeforeSettleEvent, ctx: ExtensionContext): Promise<BeforeSettleResult | void> {
  const marker = findMarker(ctx.cwd);
  if (!marker || marker.role !== "builder") return;

  const config = readConfig(marker.repoRoot);
  const maxBlocks = config.gate?.maxBlocks ?? 3;
  const blocks = marker.gateBlocks ?? 0;
  if (blocks >= maxBlocks) {
    // Let it stop: the report will say the checks failed, and the line escalates.
    writeMarker({ ...marker, gateBlocks: 0 });
    return;
  }

  const problems: string[] = [];
  const dirty = run(`git status --porcelain -- . ':!.factory' ':!${MARKER_FILE}'`, marker.worktree).out.trim();
  if (dirty) problems.push("You have uncommitted changes. Commit your work before finishing.");

  const checkCmd = config.commands?.check ?? "true";
  const check = run(checkCmd, marker.worktree);
  if (check.code !== 0) {
    problems.push(`'${checkCmd}' is failing. Last lines:\n${tailLines(check.out, 25)}`);
  }
  if (!problems.length) {
    writeMarker({ ...marker, gateBlocks: 0 });
    return;
  }

  writeMarker({ ...marker, gateBlocks: blocks + 1 });
  const feedback =
    `Not done yet (gate attempt ${blocks + 1} of ${maxBlocks}). ${problems.join("\n")}\n` +
    `Fix this, commit, then finish with the required report.`;
  return {
    entries: [
      ...event.entries,
      { type: "custom_message", customType: "factory-gate", content: feedback, display: true },
    ],
    continue: true,
  };
}

// ----------------------------- helpers -----------------------------

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

/** Finds the nearest ancestor directory containing `factory/config.json`. */
function findFactoryRoot(from: string): string | undefined {
  let dir = resolve(from);
  while (true) {
    if (existsSync(join(dir, "factory", "config.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** Finds the worktree marker for a session, walking up from its cwd. */
function findMarker(cwd: string): WorktreeMarker | undefined {
  let dir = resolve(cwd);
  while (true) {
    const markerFile = join(dir, MARKER_FILE);
    if (existsSync(markerFile)) {
      try {
        return JSON.parse(readFileSync(markerFile, "utf8")) as WorktreeMarker;
      } catch {
        return undefined;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function readConfig(root: string): FactoryConfig {
  return JSON.parse(readFileSync(join(root, "factory", "config.json"), "utf8")) as FactoryConfig;
}

function writeMarker(marker: WorktreeMarker): void {
  writeFileSync(join(marker.worktree, MARKER_FILE), `${JSON.stringify(marker, null, 2)}\n`);
}

/**
 * Matches `editChecks` globs against a path relative to the repository root.
 * `*` matches anything, including `/`, like the shell hook this replaces.
 */
export function wildcardMatch(pattern: string, path: string): boolean {
  const re = new RegExp(`^${pattern.split("*").map(escapeRegExp).join(".*")}$`);
  return re.test(path);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function run(command: string, cwd: string): { code: number; out: string } {
  const spawned = spawnSync("bash", ["-c", command], { cwd, encoding: "utf8" });
  return { code: spawned.status ?? 1, out: `${spawned.stdout ?? ""}${spawned.stderr ?? ""}` };
}

function tailLines(text: string, n: number): string {
  return text.split("\n").filter(Boolean).slice(-n).join("\n").trim();
}
