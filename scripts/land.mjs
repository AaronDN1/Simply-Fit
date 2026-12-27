// Local release land: verify, push main, wait for GitHub CI. Run from a terminal (not blocked like agent push).
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const git = "git";

function run(cmd, args, inherit = false) {
  const result = spawnSync(cmd, args, {
    cwd: root,
    stdio: inherit ? "inherit" : "pipe",
    shell: process.platform === "win32",
    encoding: inherit ? undefined : "utf8",
  });
  if (result.status !== 0) {
    process.stderr.write(result.stderr ?? `${cmd} ${args.join(" ")} failed\n`);
    process.exit(result.status ?? 1);
  }
  return result.stdout;
}

console.log("Step 1/3: npm run verify:land");
run(npm, ["run", "verify:land"], true);

const ahead = execFileSync(git, ["rev-list", "--count", "origin/main..HEAD"], {
  cwd: root,
  encoding: "utf8",
  shell: process.platform === "win32",
}).trim();
if (ahead === "0") {
  console.log("main is even with origin/main — skipping push.");
} else {
  console.log(`Step 2/3: git push origin main (${ahead} commit(s) ahead)`);
  run(git, ["push", "-u", "origin", "main"], true);
}

console.log("Step 3/3: npm run poll:ci");
run(npm, ["run", "poll:ci"], true);