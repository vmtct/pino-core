import fs from "node:fs";
import { pathToFileURL } from "node:url";

export const STAGING_INITIAL_CENTER_AUTH = Object.freeze({
  repository: "vmtct/pino-core",
  actor: "vmtct",
  title: "[GPT] Staging initial Center bootstrap",
  token: "CONFIRM: BOOTSTRAP_STAGING_INITIAL_CENTER",
});

export class StagingInitialCenterAuthorizationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "StagingInitialCenterAuthorizationError";
    this.code = code;
  }
}

export function validateStagingInitialCenterAuthorization(evidence) {
  const reject = (code, message) => { throw new StagingInitialCenterAuthorizationError(code, message); };
  if (!evidence || typeof evidence !== "object") reject("EVIDENCE_INVALID", "Authorization evidence is missing");
  if (evidence.repository !== STAGING_INITIAL_CENTER_AUTH.repository) reject("REPOSITORY_UNAUTHORIZED", "Repository identity is not authorized");
  if (evidence.eventAction !== "opened") reject("EVENT_NOT_NEWLY_OPENED", "Authorization must come from a newly opened issue event");
  if (evidence.eventActor !== STAGING_INITIAL_CENTER_AUTH.actor) reject("ACTOR_UNAUTHORIZED", "Initiating actor is not authorized");

  const issue = evidence.issue;
  if (!issue || typeof issue !== "object") reject("ISSUE_UNRESOLVED", "Founder authorization issue is missing");
  if (issue?.user?.login !== STAGING_INITIAL_CENTER_AUTH.actor) reject("ISSUE_CREATOR_UNAUTHORIZED", "Issue creator is not authorized");
  if (issue.title !== STAGING_INITIAL_CENTER_AUTH.title) reject("TITLE_UNAUTHORIZED", "Issue title is not authorized");
  if (issue.state !== "open") reject("ISSUE_NOT_OPEN", "Authorization issue is not open");

  const body = typeof issue.body === "string" ? issue.body : "";
  const lines = body.split(/\r?\n/);
  const shaDeclarations = lines.filter((line) => /^CORE_SHA:/.test(line));
  if (shaDeclarations.length !== 1) reject("CORE_SHA_CARDINALITY", "Issue body must contain exactly one CORE_SHA declaration");
  const shaMatch = shaDeclarations[0].match(/^CORE_SHA:\s*([0-9a-fA-F]{40})\s*$/);
  if (!shaMatch) reject("CORE_SHA_INVALID", "CORE_SHA must contain exactly 40 hexadecimal characters");
  const coreSha = shaMatch[1].toLowerCase();

  const confirmDeclarations = lines.filter((line) => /^CONFIRM:/.test(line));
  if (confirmDeclarations.length !== 1) reject("CONFIRM_CARDINALITY", "Issue body must contain exactly one CONFIRM declaration");
  if (!/^CONFIRM:\s*BOOTSTRAP_STAGING_INITIAL_CENTER\s*$/.test(confirmDeclarations[0])) reject("CONFIRM_TOKEN_INVALID", "Wrong staging Center bootstrap confirmation token");

  const mainSha = String(evidence.mainSha ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(mainSha)) reject("MAIN_SHA_INVALID", "Current main SHA is invalid");
  if (coreSha !== mainSha) reject("CORE_SHA_STALE", "Requested SHA is not current main");

  const pullRequests = Array.isArray(evidence.mergedPullRequests) ? evidence.mergedPullRequests : [];
  const merged = pullRequests.some((pr) => pr?.merged_at != null && pr?.base?.ref === "main" && String(pr?.merge_commit_sha ?? "").toLowerCase() === coreSha);
  if (!merged) reject("MERGED_PR_PROVENANCE_MISSING", "Current main is not proven as a merged PR into main");

  const runs = Array.isArray(evidence?.ci?.workflow_runs) ? evidence.ci.workflow_runs : [];
  const ciPass = runs.some((run) => String(run?.head_sha ?? "").toLowerCase() === coreSha
    && run?.head_branch === "main"
    && run?.event === "push"
    && run?.status === "completed"
    && run?.conclusion === "success");
  if (!ciPass) reject("EXACT_MAIN_CI_MISSING", "No successful exact-main push CI exists for requested SHA");

  return { status: "AUTHORIZED", coreSha };
}

async function main() {
  const input = fs.readFileSync(0, "utf8");
  let evidence;
  try { evidence = JSON.parse(input); } catch { throw new StagingInitialCenterAuthorizationError("EVIDENCE_JSON_INVALID", "Authorization evidence is not valid JSON"); }
  const result = validateStagingInitialCenterAuthorization(evidence);
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    const code = error instanceof StagingInitialCenterAuthorizationError ? error.code : "AUTHORIZATION_GATE_FAILED";
    process.stderr.write(`STAGING_INITIAL_CENTER_BOOTSTRAP_AUTH_REJECTED:${code}\n`);
    process.exitCode = 1;
  });
}
