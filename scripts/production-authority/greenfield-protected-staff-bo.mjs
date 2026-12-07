// PAP-1017 · Production Preflight. Only the separately approved candidate
// Staff and BO rehearsal issue can open the existing single-D1 native session.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeExecutionReadTransport, observeBootstrapPerimeter } from "./greenfield-protected-bootstrap.mjs";
import { parseExactMigrationTree } from "./greenfield-hosted-clean-target.mjs";

const repo = "vmtct/pino-core";
const repoId = 1332939115;
const founderId = 56582243;
const workflow = ".github/workflows/core-greenfield-candidate-staff-bo.yml";
export const issueTitle = "[GPT] Core greenfield candidate Staff BO rehearsal";

const founderReceipt = Object.freeze({
  id: "01a24af6-57f8-7589-98fb-5197c33f3506",
  sourceSha: "f87b94cf6f77f0221120ee42cc09bbd5f2e22ac8",
  planSha256: "fe3fab0ab6c46f865ebffc1741a891b2dacd6bfdbeaed7c616a88266c2c988a3",
  runId: 47652207838,
  artifactId: 15989286585,
  digest: "0af4c9e7e0e9119e38d2c265a0ebb4497ba959bd8ebe630f5e7becccc1f8ab47",
});
const target = Object.freeze({
  candidateDb: "b7c0f18c-afc2-4f2c-beed-949838d9bbfd",
  oldDb: "2f26900d-ffa0-40aa-9d4e-01b72eb4bd71",
  media: "pino-media",
  memberMedia: "pino-member-media-cutover-pap1017",
  staffDocuments: "pino-staff-documents-cutover-pap1017",
});
const predecessor = Object.freeze({
  version: "10cb0a14-141d-4e8d-b746-aa4a637dfb50",
  deployment: "5bca3792-6c27-469c-b150-ee5473b30f33",
});
const configPath = fileURLToPath(new URL("../../ops/wrangler.greenfield-clean-candidate.json", import.meta.url));
const receiptFile = "greenfield-candidate-staff-bo.json";
const noRelease = { releaseAuthorized: false, reopenAuthorized: false, rollbackAuthorized: false };

function requireEvidence(value, reason) {
  if (!value) throw Error(reason);
}

function hash(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function buildStaffBoRequest(coreSha) {
  requireEvidence(typeof coreSha === "string" && /^[a-f0-9]{40}$/.test(coreSha), "STAFF_BO_CORE_SHA_INVALID");
  const plan = {
    kind: "PINO_GREENFIELD_CANDIDATE_STAFF_BO_REHEARSAL_V1", coreSha, founderReceipt, target, predecessor,
    fixturePolicy: "RETAIN_INACTIVE_SYNTHETIC_FIXTURES_AND_AUDIT",
  };
  const planSha256 = hash(JSON.stringify(plan));
  const body = [
    "CONFIRM: REHEARSE_GREENFIELD_CANDIDATE_STAFF_BO_ONLY",
    "CORE_SHA: " + coreSha,
    "CANDIDATE_DB: " + target.candidateDb,
    "CENTER_ID: " + founderReceipt.id,
    "FOUNDER_LOGIN_RUN_ID: " + founderReceipt.runId,
    "FOUNDER_LOGIN_ARTIFACT_ID: " + founderReceipt.artifactId,
    "FIXTURE_POLICY: " + plan.fixturePolicy,
    "STAFF_BO_PLAN_SHA256: " + planSha256,
  ].join("\n");
  return { body, plan, planSha256 };
}

export function verifyStaffBoIssue({ event, issue, coreSha, checkoutSha, currentMain, clean }) {
  const request = buildStaffBoRequest(coreSha);
  requireEvidence(clean && checkoutSha === coreSha && currentMain === coreSha, "STAFF_BO_MAIN_DRIFT");
  requireEvidence(event?.action === "opened" && event.repository?.id === repoId &&
    event.sender?.id === founderId && event.issue?.user?.id === founderId &&
    Number.isSafeInteger(event.issue?.number) && event.issue.number > 0 &&
    issue?.number === event.issue.number && issue.state === "open" && issue.user?.id === founderId &&
    !issue.pull_request && !event.issue.pull_request &&
    issue.title === issueTitle && issue.title === event.issue.title &&
    issue.body === request.body && event.issue.body === request.body, "STAFF_BO_REQUEST_HOLD");
  return request;
}

export function verifyFounderLoginEvidence(run, artifact, archive) {
  requireEvidence(run?.id === founderReceipt.runId && run.workflow_id === 442967930 &&
    run.path === ".github/workflows/core-greenfield-candidate-founder-login.yml" &&
    run.repository?.id === repoId && run.head_repository?.id === repoId &&
    run.head_branch === "main" && run.head_sha === founderReceipt.sourceSha && run.event === "issues" &&
    run.actor?.id === founderId && run.run_attempt === 1 &&
    run.status === "completed" && run.conclusion === "success", "STAFF_BO_FOUNDER_RUN_DRIFT");
  requireEvidence(artifact?.id === founderReceipt.artifactId &&
    artifact.name === "greenfield-candidate-founder-login-" + founderReceipt.runId + "-1" &&
    artifact.workflow_run?.id === founderReceipt.runId && artifact.workflow_run?.repository_id === repoId &&
    artifact.workflow_run?.head_repository_id === repoId && artifact.workflow_run?.head_sha === founderReceipt.sourceSha &&
    artifact.workflow_run?.head_branch === "main" && artifact.expired === false &&
    Buffer.isBuffer(archive) && artifact.size_in_bytes === archive.length &&
    artifact.digest === "sha256:" + founderReceipt.digest && hash(archive) === founderReceipt.digest,
    "STAFF_BO_FOUNDER_ARCHIVE_DRIFT");
}

export function githubReader(token) {
  requireEvidence(typeof token === "string" && token.length > 0, "STAFF_BO_GITHUB_TOKEN_REQUIRED");
  const base = "https://api.github.com/repos/" + repo + "/";
  const get = path => fetch(base + path, {
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" },
    redirect: "manual", signal: AbortSignal.timeout(30000),
  });
  return {
    async api(path) {
      const response = await get(path);
      requireEvidence(response.ok, "STAFF_BO_GITHUB_READ_FAILED");
      return response.json();
    },
    async archive(path) {
      const response = await get(path);
      requireEvidence(response.status === 302, "STAFF_BO_ARCHIVE_REDIRECT_REQUIRED");
      const url = new URL(response.headers.get("location") ?? "");
      requireEvidence(url.protocol === "https:" && !url.username && !url.password &&
        (url.hostname.endsWith(".blob.core.windows.net") || url.hostname.endsWith(".githubusercontent.com")),
        "STAFF_BO_ARCHIVE_HOST_INVALID");
      const bytes = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000) });
      requireEvidence(bytes.ok, "STAFF_BO_ARCHIVE_DOWNLOAD_FAILED");
      return Buffer.from(await bytes.arrayBuffer());
    },
  };
}

export function requireProtectedStaffBoContext(env) {
  requireEvidence(env.GITHUB_ACTIONS === "true" && env.GITHUB_REPOSITORY === repo &&
    env.GITHUB_REPOSITORY_ID === String(repoId) && env.GITHUB_ACTOR_ID === String(founderId) &&
    env.GITHUB_EVENT_NAME === "issues" && env.GITHUB_REF === "refs/heads/main" &&
    env.GITHUB_WORKFLOW_REF === repo + "/" + workflow + "@refs/heads/main" &&
    env.GITHUB_JOB === "candidate-staff-bo" && env.GITHUB_RUN_ATTEMPT === "1" &&
    typeof env.GITHUB_WORKSPACE === "string" && resolve(process.cwd()) === resolve(env.GITHUB_WORKSPACE) &&
    typeof env.RUNNER_TEMP === "string" && isAbsolute(env.RUNNER_TEMP) &&
    process.argv.length === 2, "STAFF_BO_PROTECTED_CONTEXT_REQUIRED");
}

async function main(env) {
  requireProtectedStaffBoContext(env);

  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  const checkoutSha = readFileSync(join(env.RUNNER_TEMP, "greenfield-staff-bo-checkout-sha.txt"), "utf8").trim();
  const clean = readFileSync(join(env.RUNNER_TEMP, "greenfield-staff-bo-checkout-status.txt"), "utf8").length === 0;
  const { api, archive } = githubReader(env.GH_TOKEN);
  const checkRequest = async () => {
    requireEvidence(Number.isSafeInteger(event?.issue?.number) && event.issue.number > 0, "STAFF_BO_ISSUE_NUMBER_INVALID");
    return verifyStaffBoIssue({
      event, issue: await api("issues/" + event.issue.number), coreSha: env.GITHUB_SHA,
      checkoutSha, currentMain: (await api("git/ref/heads/main"))?.object?.sha, clean,
    });
  };
  const { plan, planSha256 } = await checkRequest();
  const id = Number(env.GITHUB_RUN_ID);
  const run = await api("actions/runs/" + id);
  requireEvidence(Number.isSafeInteger(id) && id > 0 && run?.id === id &&
    run.path === workflow && run.head_sha === plan.coreSha && run.head_branch === "main" &&
    run.event === "issues" && run.repository?.id === repoId && run.head_repository?.id === repoId &&
    run.actor?.id === founderId && run.run_attempt === 1 && run.status === "in_progress", "STAFF_BO_RUN_DRIFT");
  const latestCi = (await api("actions/workflows/333442995/runs?branch=main&event=push&per_page=1&head_sha=" + plan.coreSha))
    ?.workflow_runs?.[0];
  requireEvidence(latestCi?.workflow_id === 333442995 && latestCi.head_sha === plan.coreSha &&
    latestCi.head_branch === "main" && latestCi.event === "push" && latestCi.repository?.id === repoId &&
    latestCi.status === "completed" && latestCi.conclusion === "success", "STAFF_BO_MAIN_CI_REQUIRED");

  const artifactPath = "actions/artifacts/" + founderReceipt.artifactId;
  const [founderRun, founderArtifact, founderArchive] = await Promise.all([
    api("actions/runs/" + founderReceipt.runId), api(artifactPath), archive(artifactPath + "/zip"),
  ]);
  verifyFounderLoginEvidence(founderRun, founderArtifact, founderArchive);
  const migrations = parseExactMigrationTree(
    readFileSync(join(env.RUNNER_TEMP, "greenfield-staff-bo-migrations.txt"), "utf8")
      .split(/\r?\n/).filter(path => /^migrations\/\d{4}_[A-Za-z0-9_]+\.sql$/.test(path)).join("\n"),
    readdirSync("migrations"),
  );
  const request = makeExecutionReadTransport(env.CLOUDFLARE_API_TOKEN, null);
  const versionBindings = new Map();
  const recheckAdmission = async () => {
    await observeBootstrapPerimeter({ request, plan, versionBindings });
    requireEvidence((await checkRequest()).planSha256 === planSha256, "STAFF_BO_REQUEST_DRIFT");
  };
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const { executeCandidateStaffBoRehearsal } = await import("../../ops/greenfield-candidate-staff-bo-rehearsal.ts");
  const result = await executeCandidateStaffBoRehearsal({
    config, migrations, centerId: founderReceipt.id, recheckAdmission,
    founder: {
      email: env.FOUNDER_EMAIL, password: env.FOUNDER_PASSWORD, pepper: env.STAFF_PASSWORD_PEPPER,
      registrationKey: env.STAFF_REGISTRATION_PII_KEY,
    },
    open: async () => {
      const { getPlatformProxy } = await import("wrangler");
      return getPlatformProxy({ configPath, remoteBindings: true, persist: false });
    },
  });
  return { coreSha: plan.coreSha, planSha256, founderLoginRunId: founderReceipt.runId, candidateDb: target.candidateDb, ...result };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let report;
  try {
    report = await main(process.env);
  } catch (error) {
    const message = error?.message;
    report = {
      status: "HOLD",
      reason: typeof message === "string" && /^STAFF_BO_[A-Z0-9_]+$/.test(message) ? message : "STAFF_BO_PROTECTED_EXECUTION_FAILED",
      ...noRelease,
    };
  }
  const output = JSON.stringify(report) + "\n";
  if (process.env.GITHUB_JOB === "candidate-staff-bo" && isAbsolute(process.env.RUNNER_TEMP ?? "")) {
    writeFileSync(join(process.env.RUNNER_TEMP, receiptFile), output, { mode: 0o600 });
  }
  process.stdout.write(output);
  if (report.status === "HOLD") process.exitCode = 1;
}
