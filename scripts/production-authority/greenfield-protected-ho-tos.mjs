// PAP-1017 · Production Preflight. Only the separately approved candidate
// Core HO and TOS rehearsal issue can open the existing single-D1 native session.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeExecutionReadTransport, observeBootstrapPerimeter } from "./greenfield-protected-bootstrap.mjs";
import { parseExactMigrationTree } from "./greenfield-hosted-clean-target.mjs";

const repo = "vmtct/pino-core";
const repoId = 1332939115;
const founderId = 56582243;
const workflow = ".github/workflows/core-greenfield-candidate-ho-tos.yml";
export const issueTitle = "[GPT] Core greenfield candidate HO TOS rehearsal";

const staffBoReceipt = Object.freeze({
  id: "01a24af6-57f8-7589-98fb-5197c33f3506",
  sourceSha: "a6df028f7c143d936669cc51ccdddad61268f29c",
  planSha256: "ad038e653303997ba202795191af982546de17c06b1461a468dc82e011c90a27",
  runId: 47665261194,
  artifactId: 15994736944,
  digest: "ea6bc1aee0adbcb70e2e3f569802a3cc3e9aabe4ec881d921729bd199b01b482",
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
const receiptFile = "greenfield-candidate-ho-tos.json";
const noRelease = { releaseAuthorized: false, reopenAuthorized: false, rollbackAuthorized: false };

function requireEvidence(value, reason) {
  if (!value) throw Error(reason);
}

function hash(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function buildHoTosRequest(coreSha) {
  requireEvidence(typeof coreSha === "string" && /^[a-f0-9]{40}$/.test(coreSha), "HO_TOS_CORE_SHA_INVALID");
  const plan = {
    kind: "PINO_GREENFIELD_CANDIDATE_HO_TOS_REHEARSAL_V1", coreSha, staffBoReceipt, target, predecessor,
    fixturePolicy: "RETAIN_INACTIVE_SYNTHETIC_FIXTURES_AND_AUDIT",
  };
  const planSha256 = hash(JSON.stringify(plan));
  const body = [
    "CONFIRM: REHEARSE_GREENFIELD_CANDIDATE_HO_TOS_ONLY",
    "CORE_SHA: " + coreSha,
    "CANDIDATE_DB: " + target.candidateDb,
    "CENTER_ID: " + staffBoReceipt.id,
    "STAFF_BO_REHEARSAL_RUN_ID: " + staffBoReceipt.runId,
    "STAFF_BO_REHEARSAL_ARTIFACT_ID: " + staffBoReceipt.artifactId,
    "FIXTURE_POLICY: " + plan.fixturePolicy,
    "HO_TOS_PLAN_SHA256: " + planSha256,
  ].join("\n");
  return { body, plan, planSha256 };
}

export function verifyHoTosIssue({ event, issue, coreSha, checkoutSha, currentMain, clean }) {
  const request = buildHoTosRequest(coreSha);
  requireEvidence(clean && checkoutSha === coreSha && currentMain === coreSha, "HO_TOS_MAIN_DRIFT");
  requireEvidence(event?.action === "opened" && event.repository?.id === repoId &&
    event.sender?.id === founderId && event.issue?.user?.id === founderId &&
    Number.isSafeInteger(event.issue?.number) && event.issue.number > 0 &&
    issue?.number === event.issue.number && issue.state === "open" && issue.user?.id === founderId &&
    !issue.pull_request && !event.issue.pull_request &&
    issue.title === issueTitle && issue.title === event.issue.title &&
    issue.body === request.body && event.issue.body === request.body, "HO_TOS_REQUEST_HOLD");
  return request;
}

export function verifyStaffBoRehearsalEvidence(run, artifact, archive) {
  requireEvidence(run?.id === staffBoReceipt.runId && run.workflow_id === 443078320 &&
    run.path === ".github/workflows/core-greenfield-candidate-staff-bo.yml" &&
    run.repository?.id === repoId && run.head_repository?.id === repoId &&
    run.head_branch === "main" && run.head_sha === staffBoReceipt.sourceSha && run.event === "issues" &&
    run.actor?.id === founderId && run.run_attempt === 1 &&
    run.status === "completed" && run.conclusion === "success", "HO_TOS_STAFF_BO_RUN_DRIFT");
  requireEvidence(artifact?.id === staffBoReceipt.artifactId &&
    artifact.name === "greenfield-candidate-staff-bo-" + staffBoReceipt.runId + "-1" &&
    artifact.workflow_run?.id === staffBoReceipt.runId && artifact.workflow_run?.repository_id === repoId &&
    artifact.workflow_run?.head_repository_id === repoId && artifact.workflow_run?.head_sha === staffBoReceipt.sourceSha &&
    artifact.workflow_run?.head_branch === "main" && artifact.expired === false &&
    Buffer.isBuffer(archive) && artifact.size_in_bytes === archive.length &&
    artifact.digest === "sha256:" + staffBoReceipt.digest && hash(archive) === staffBoReceipt.digest,
    "HO_TOS_STAFF_BO_ARCHIVE_DRIFT");
}

function githubReader(token) {
  requireEvidence(typeof token === "string" && token.length > 0, "HO_TOS_GITHUB_TOKEN_REQUIRED");
  const base = "https://api.github.com/repos/" + repo + "/";
  const get = path => fetch(base + path, {
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" },
    redirect: "manual", signal: AbortSignal.timeout(30000),
  });
  return {
    async api(path) {
      const response = await get(path);
      requireEvidence(response.ok, "HO_TOS_GITHUB_READ_FAILED");
      return response.json();
    },
    async archive(path) {
      const response = await get(path);
      requireEvidence(response.status === 302, "HO_TOS_ARCHIVE_REDIRECT_REQUIRED");
      const url = new URL(response.headers.get("location") ?? "");
      requireEvidence(url.protocol === "https:" && !url.username && !url.password &&
        (url.hostname.endsWith(".blob.core.windows.net") || url.hostname.endsWith(".githubusercontent.com")),
        "HO_TOS_ARCHIVE_HOST_INVALID");
      const bytes = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000) });
      requireEvidence(bytes.ok, "HO_TOS_ARCHIVE_DOWNLOAD_FAILED");
      return Buffer.from(await bytes.arrayBuffer());
    },
  };
}

export function requireProtectedHoTosContext(env) {
  requireEvidence(env.GITHUB_ACTIONS === "true" && env.GITHUB_REPOSITORY === repo &&
    env.GITHUB_REPOSITORY_ID === String(repoId) && env.GITHUB_ACTOR_ID === String(founderId) &&
    env.GITHUB_EVENT_NAME === "issues" && env.GITHUB_REF === "refs/heads/main" &&
    env.GITHUB_WORKFLOW_REF === repo + "/" + workflow + "@refs/heads/main" &&
    env.GITHUB_JOB === "candidate-ho-tos" && env.GITHUB_RUN_ATTEMPT === "1" &&
    typeof env.GITHUB_WORKSPACE === "string" && resolve(process.cwd()) === resolve(env.GITHUB_WORKSPACE) &&
    typeof env.RUNNER_TEMP === "string" && isAbsolute(env.RUNNER_TEMP) &&
    process.argv.length === 2, "HO_TOS_PROTECTED_CONTEXT_REQUIRED");
}

async function main(env) {
  requireProtectedHoTosContext(env);

  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  const checkoutSha = readFileSync(join(env.RUNNER_TEMP, "greenfield-ho-tos-checkout-sha.txt"), "utf8").trim();
  const clean = readFileSync(join(env.RUNNER_TEMP, "greenfield-ho-tos-checkout-status.txt"), "utf8").length === 0;
  const { api, archive } = githubReader(env.GH_TOKEN);
  const checkRequest = async () => {
    requireEvidence(Number.isSafeInteger(event?.issue?.number) && event.issue.number > 0, "HO_TOS_ISSUE_NUMBER_INVALID");
    return verifyHoTosIssue({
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
    run.actor?.id === founderId && run.run_attempt === 1 && run.status === "in_progress", "HO_TOS_RUN_DRIFT");
  const latestCi = (await api("actions/workflows/333442995/runs?branch=main&event=push&per_page=1&head_sha=" + plan.coreSha))
    ?.workflow_runs?.[0];
  requireEvidence(latestCi?.workflow_id === 333442995 && latestCi.head_sha === plan.coreSha &&
    latestCi.head_branch === "main" && latestCi.event === "push" && latestCi.repository?.id === repoId &&
    latestCi.status === "completed" && latestCi.conclusion === "success", "HO_TOS_MAIN_CI_REQUIRED");

  const latestStaging = (await api("actions/workflows/376009184/runs?branch=main&event=workflow_run&per_page=1&head_sha=" + plan.coreSha))
    ?.workflow_runs?.[0];
  requireEvidence(latestStaging?.workflow_id === 376009184 && latestStaging.head_sha === plan.coreSha &&
    latestStaging.head_branch === "main" && latestStaging.event === "workflow_run" &&
    latestStaging.repository?.id === repoId && latestStaging.status === "completed" &&
    latestStaging.conclusion === "success", "HO_TOS_GUARDED_STAGING_REQUIRED");

  const artifactPath = "actions/artifacts/" + staffBoReceipt.artifactId;
  const [staffBoRun, staffBoArtifact, staffBoArchive] = await Promise.all([
    api("actions/runs/" + staffBoReceipt.runId), api(artifactPath), archive(artifactPath + "/zip"),
  ]);
  verifyStaffBoRehearsalEvidence(staffBoRun, staffBoArtifact, staffBoArchive);
  const migrations = parseExactMigrationTree(
    readFileSync(join(env.RUNNER_TEMP, "greenfield-ho-tos-migrations.txt"), "utf8")
      .split(/\r?\n/).filter(path => /^migrations\/\d{4}_[A-Za-z0-9_]+\.sql$/.test(path)).join("\n"),
    readdirSync("migrations"),
  );
  const request = makeExecutionReadTransport(env.CLOUDFLARE_API_TOKEN, null);
  const versionBindings = new Map();
  const recheckAdmission = async () => {
    await observeBootstrapPerimeter({ request, plan, versionBindings });
    requireEvidence((await checkRequest()).planSha256 === planSha256, "HO_TOS_REQUEST_DRIFT");
  };
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const { executeCandidateHoTosRehearsal } = await import("../../ops/greenfield-candidate-ho-tos-rehearsal.ts");
  const result = await executeCandidateHoTosRehearsal({
    config, migrations, centerId: staffBoReceipt.id, recheckAdmission,
    founder: {
      email: env.FOUNDER_EMAIL, password: env.FOUNDER_PASSWORD, pepper: env.STAFF_PASSWORD_PEPPER,
      registrationKey: env.STAFF_REGISTRATION_PII_KEY,
    },
    open: async () => {
      const { getPlatformProxy } = await import("wrangler");
      return getPlatformProxy({ configPath, remoteBindings: true, persist: false });
    },
  });
  return { coreSha: plan.coreSha, planSha256, staffBoRehearsalRunId: staffBoReceipt.runId, candidateDb: target.candidateDb, ...result };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let report;
  try {
    report = await main(process.env);
  } catch (error) {
    const message = error?.message;
    report = {
      status: "HOLD",
      reason: typeof message === "string" && /^HO_TOS_[A-Z0-9_]+$/.test(message) ? message : "HO_TOS_PROTECTED_EXECUTION_FAILED",
      ...noRelease,
    };
  }
  const output = JSON.stringify(report) + "\n";
  if (process.env.GITHUB_JOB === "candidate-ho-tos" && isAbsolute(process.env.RUNNER_TEMP ?? "")) {
    writeFileSync(join(process.env.RUNNER_TEMP, receiptFile), output, { mode: 0o600 });
  }
  process.stdout.write(output);
  if (report.status === "HOLD") process.exitCode = 1;
}
