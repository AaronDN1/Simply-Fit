// Polls the public GitHub Actions API for a green "CI" run on the given commit (default: local HEAD).
import { execFileSync } from "node:child_process";
import process from "node:process";

const repo = process.env.GITHUB_REPOSITORY ?? "AaronDN1/Simply-Fit";
const sha =
  process.argv[2]?.trim() ||
  execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const timeoutMs = Number(process.env.CI_POLL_TIMEOUT_MS ?? 45 * 60_000);
const intervalMs = Number(process.env.CI_POLL_INTERVAL_MS ?? 30_000);
const api = `https://api.github.com/repos/${repo}/actions/runs?head_sha=${sha}&per_page=10`;

const started = Date.now();

async function latestCiRun() {
  const res = await fetch(api, { headers: { accept: "application/vnd.github+json", "user-agent": "simply-fit-release-poll" } });
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  const body = (await res.json()) as { workflow_runs?: { name?: string; status?: string; conclusion?: string | null; html_url?: string }[] };
  return (body.workflow_runs ?? []).find((run) => run.name === "CI");
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

console.log(`Waiting for CI on ${repo} @ ${sha.slice(0, 7)} (timeout ${Math.round(timeoutMs / 60_000)}m)`);

while (Date.now() - started < timeoutMs) {
  const run = await latestCiRun();
  if (!run) {
    console.log("No CI run yet — push may still be propagating.");
  } else if (run.status !== "completed") {
    console.log(`CI ${run.status}… ${run.html_url ?? ""}`);
  } else if (run.conclusion === "success") {
    console.log(`CI succeeded: ${run.html_url ?? ""}`);
    process.exit(0);
  } else {
    console.error(`CI finished with ${run.conclusion}: ${run.html_url ?? ""}`);
    process.exit(1);
  }
  await sleep(intervalMs);
}

console.error("Timed out waiting for CI success.");
process.exit(1);