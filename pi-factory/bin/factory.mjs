#!/usr/bin/env node
// The npm bin shim: `factory <command>` once this package is installed from
// npm (globally, as a dependency, or through npx). It only locates the CLI
// next to itself and runs it with this Node binary, so the command behaves
// the same whether the package came from a checkout or from
// ~/.pi/agent/npm/node_modules/@xds2000/pi-factory.
//
// The published package carries dist/cli.js, because Node refuses to strip
// types from a .ts file under node_modules. In a checkout that has not been
// built yet, the TypeScript source runs directly instead.
//
// The bash shim in bin/factory is what the repository itself uses
// (`npm run factory -- <command>`); both end up in the same place.
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const built = join(root, "dist", "cli.js");
const source = join(root, "scripts", "cli.ts");
const cli = existsSync(built) ? built : source;
const result = spawnSync(process.execPath, ["--no-warnings=ExperimentalWarning", cli, ...process.argv.slice(2)], {
  stdio: "inherit",
});
if (result.error) {
  console.error(`factory: cannot run ${cli}: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
