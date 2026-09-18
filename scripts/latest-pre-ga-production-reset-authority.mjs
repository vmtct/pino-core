#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const RESET_REPOSITORY = "vmtct/pino-core";
export const RESET_WORKFLOW_PATH = ".github/workflows/pre-ga-production-reset.yml";

function canonicalIdentity(run, sha, repository = RESET_REPOSITORY) {
  return run?.repository?.full_name === repository
    && run?.head_sha === sha
    && run?.event === "issues"
    && run?.actor?.login === "vmtct"
    && run?.triggering_actor?.login === "vmtct"
    && run?.path === RESET_WORKFLOW_PATH
    && String(run?.display_title ?? "").startsWith("PRE_GA production reset #")
    && String(run?.display_title ?? "").endsWith(" @ " + sha);
}

function successfulAttemptOne(run, sha, repository = RESET_REPOSITORY) {
  return canonicalIdentity(run, sha, repository)
    && run?.run_attempt === 1
    && run?.status === "completed"
    && run?.conclusion === "success";
}

export async function selectLatestSuccessfulResetAuthority({
  pages,
  sha,
  repository = RESET_REPOSITORY,
  loadAttemptOne,
}) {
  const runs = pages.flatMap((page) => page?.workflow_runs ?? [])
    .filter((run) => canonicalIdentity(run, sha, repository))
    .sort((a, b) => {
      const byCreated = String(a?.created_at ?? "").localeCompare(String(b?.created_at ?? ""));
      if (byCreated !== 0) return byCreated;
      return Number(a?.id ?? 0) - Number(b?.id ?? 0);
    })
    .reverse();

  for (const run of runs) {
    const attemptOne = await loadAttemptOne(run.id);
    if (successfulAttemptOne(attemptOne, sha, repository)) return String(run.id);
  }
  return null;
}

function ghJson(args) {
  const result = spawnSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) {
    const detail = String(result.stderr || result.stdout || "").trim();
    throw new Error("GH_API_FAILED:" + (detail || result.status));
  }
  return JSON.parse(result.stdout);
}

async function main() {
  const sha = String(process.argv[2] ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("RESET_AUTHORITY_SHA_INVALID");
  const repository = process.argv[3] || RESET_REPOSITORY;
  const pages = ghJson([
    "api", "--paginate", "--slurp",
    "/repos/" + repository + "/actions/workflows/pre-ga-production-reset.yml/runs?event=issues&per_page=100",
  ]);
  const selected = await selectLatestSuccessfulResetAuthority({
    pages,
    sha,
    repository,
    loadAttemptOne: async (runId) => ghJson(["api", "/repos/" + repository + "/actions/runs/" + runId + "/attempts/1"]),
  });
  if (!selected) throw new Error("NO_SUCCESSFUL_CANONICAL_PRE_GA_RESET");
  process.stdout.write(selected + "\n");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(String(error?.message ?? error));
    process.exit(1);
  });
}
