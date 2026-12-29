import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";

// Every site has its own route types, so each is checked alone. All run at once.
const root = path.resolve(import.meta.dirname, "..");
const tsc = path.join(root, "node_modules/@typescript/native/bin/tsc");
const sites = readdirSync(path.join(root, "apps")).map((name) => path.join(root, "apps", name));

function run(cwd: string, command: string, args: string[]) {
  return new Promise<boolean>((resolve) => {
    const child = spawn(command, args, { cwd, stdio: "inherit" });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });
}

const check = (cwd: string) => run(cwd, "node", [tsc, "--noEmit", "--incremental", "false"]);
const results = await Promise.all([
  check(root),
  ...sites.map(async (site) => (await run(site, "next", ["typegen"])) && check(site)),
]);
process.exit(results.every(Boolean) ? 0 : 1);
