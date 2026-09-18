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

function canonicalRunId(value) {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error("RESET_AUTHORITY_RUN_ID_INVALID");
    return String(value);
  }
  if (typeof value === "string" && /^[1-9][0-9]*$/.test(value)) return value;
  throw new Error("RESET_AUTHORITY_RUN_ID_INVALID");
}

function canonicalCreatedAt(value, id) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)) {
    throw new Error("RESET_AUTHORITY_CREATED_AT_INVALID:" + id);
  }
  const epochMs = Date.parse(value);
  const roundTrip = Number.isFinite(epochMs)
    ? new Date(epochMs).toISOString().replace(".000Z", "Z")
    : "";
  if (roundTrip !== value) throw new Error("RESET_AUTHORITY_CREATED_AT_INVALID:" + id);
  return epochMs;
}

function orderingKey(run) {
  const id = canonicalRunId(run?.id);
  const createdAtMs = canonicalCreatedAt(run?.created_at, id);
  return { id, idBigInt: BigInt(id), createdAtMs };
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
      const byCreated = a.key.createdAtMs - b.key.createdAtMs;
      if (byCreated !== 0) return byCreated;
      if (a.key.idBigInt < b.key.idBigInt) return -1;
      if (a.key.idBigInt > b.key.idBigInt) return 1;
      return 0;
    })
    .reverse();

  for (const { key } of runs) {
    const attemptOne = await loadAttemptOne(key.id);
    let attemptId;
    try {
      attemptId = canonicalRunId(attemptOne?.id);
    } catch {
      throw new Error("RESET_AUTHORITY_ATTEMPT_ID_MISMATCH:" + key.id);
    }
    if (attemptId !== key.id) throw new Error("RESET_AUTHORITY_ATTEMPT_ID_MISMATCH:" + key.id);
    if (successfulAttemptOne(attemptOne, sha, repository)) return key.id;
  }
  return null;
}

export function parseGitHubJsonPreservingIds(raw) {
  const preserved = String(raw).replace(/("id"\s*:\s*)([1-9][0-9]*)(?=\s*[,}])/g, '$1"$2"');
  return JSON.parse(preserved);
}

function ghJson(args) {
  const result = spawnSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) {
    const detail = String(result.stderr || result.stdout || "").trim();
    throw new Error("GH_API_FAILED:" + (detail || result.status));
  }
  return parseGitHubJsonPreservingIds(result.stdout);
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
