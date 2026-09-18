#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const RESET_REPOSITORY = "vmtct/pino-core";
export const RESET_WORKFLOW_PATH = ".github/workflows/pre-ga-production-reset.yml";

function canonicalRunEnvelope(run, sha, repository = RESET_REPOSITORY) {
  const title = String(run?.display_title ?? "");
  return run?.repository?.full_name === repository
    && run?.head_sha === sha
    && run?.event === "issues"
    && run?.path === RESET_WORKFLOW_PATH
    && new RegExp("^PRE_GA production reset #[1-9][0-9]* @ " + sha + "$").test(title);
}

function successfulAttemptOne(run, sha, repository = RESET_REPOSITORY) {
  return canonicalRunEnvelope(run, sha, repository)
    && run?.actor?.login === "vmtct"
    && run?.triggering_actor?.login === "vmtct"
    && run?.run_attempt === 1
    && run?.status === "completed"
    && run?.conclusion === "success";
}

function orderingKey(run) {
  const id = String(run?.id ?? "");
  const createdAt = run?.created_at;
  if (!/^[1-9][0-9]*$/.test(id)) throw new Error("RESET_AUTHORITY_RUN_ID_INVALID");
  if (typeof createdAt !== "string"
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(createdAt)
    || Number.isNaN(Date.parse(createdAt))) {
    throw new Error("RESET_AUTHORITY_CREATED_AT_INVALID:" + id);
  }
  return { id, idBigInt: BigInt(id), createdAt };
}

export async function selectLatestSuccessfulResetAuthority({
  pages,
  sha,
  repository = RESET_REPOSITORY,
  loadAttemptOne,
}) {
  const runs = pages.flatMap((page) => page?.workflow_runs ?? [])
    .filter((run) => canonicalRunEnvelope(run, sha, repository))
    .map((run) => ({ run, key: orderingKey(run) }))
    .sort((a, b) => {
      const byCreated = a.key.createdAt.localeCompare(b.key.createdAt);
      if (byCreated !== 0) return byCreated;
      if (a.key.idBigInt < b.key.idBigInt) return -1;
      if (a.key.idBigInt > b.key.idBigInt) return 1;
      return 0;
    })
    .reverse();

  for (const { key } of runs) {
    const attemptOne = await loadAttemptOne(key.id);
    if (String(attemptOne?.id ?? "") !== key.id) {
      throw new Error("RESET_AUTHORITY_ATTEMPT_ID_MISMATCH:" + key.id);
    }
    if (successfulAttemptOne(attemptOne, sha, repository)) return key.id;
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
