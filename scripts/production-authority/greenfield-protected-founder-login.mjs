// PAP-1017 · Production Preflight. Only the separately approved candidate
// Founder-login issue can open the existing single-D1 native session.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeExecutionReadTransport, observeBootstrapPerimeter } from "./greenfield-protected-bootstrap.mjs";
import { parseExactMigrationTree } from "./greenfield-hosted-clean-target.mjs";

const repo = "vmtct/pino-core";
const repoId = 1332939115;
const founderId = 56582243;
const workflow = ".github/workflows/core-greenfield-candidate-founder-login.yml";
export const issueTitle = "[GPT] Core greenfield candidate Founder login";

const center = Object.freeze({
  id: "01a24af6-57f8-7589-98fb-5197c33f3506",
  sourceSha: "c10e8daf9380d930ae768f7406b82d75546b47be",
  planSha256: "ce6244a8fbf000b7b710e94b426422709b357ac662d4f8af7ad7744b441f64a5",
  runId: 47639254509,
  artifactId: 15983941571,
  digest: "9a462df3bf1a9a1e4e21f7b989a9ffc16740c115f305f8eb7571cb62ed2f3f1f",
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
const receiptFile = "greenfield-candidate-founder-login.json";
const noRelease = { releaseAuthorized: false, reopenAuthorized: false, rollbackAuthorized: false };

function requireEvidence(value, reason) {
  if (!value) throw Error(reason);
}

function hash(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function buildFounderLoginRequest(coreSha) {
  requireEvidence(typeof coreSha === "string" && /^[a-f0-9]{40}$/.test(coreSha), "FOUNDER_CORE_SHA_INVALID");
  const plan = { kind: "PINO_GREENFIELD_CANDIDATE_FOUNDER_LOGIN_V1", coreSha, center, target, predecessor };
  const planSha256 = hash(JSON.stringify(plan));
  const body = [
    "CONFIRM: BOOTSTRAP_GREENFIELD_CANDIDATE_FOUNDER_ONLY",
    "CORE_SHA: " + coreSha,
    "CANDIDATE_DB: " + target.candidateDb,
    "CENTER_ID: " + center.id,
    "CENTER_BOOTSTRAP_RUN_ID: " + center.runId,
    "CENTER_BOOTSTRAP_ARTIFACT_ID: " + center.artifactId,
    "FOUNDER_LOGIN_PLAN_SHA256: " + planSha256,
  ].join("\n");
  return { body, plan, planSha256 };
}

export function verifyFounderLoginIssue({ event, issue, coreSha, checkoutSha, currentMain, clean }) {
  const request = buildFounderLoginRequest(coreSha);
  requireEvidence(clean && checkoutSha === coreSha && currentMain === coreSha, "FOUNDER_MAIN_DRIFT");
  requireEvidence(event?.action === "opened" && event.repository?.id === repoId &&
    event.sender?.id === founderId && event.issue?.user?.id === founderId &&
    Number.isSafeInteger(event.issue?.number) && event.issue.number > 0 &&
    issue?.number === event.issue.number && issue.state === "open" && issue.user?.id === founderId &&
    !issue.pull_request && !event.issue.pull_request &&
    issue.title === issueTitle && issue.title === event.issue.title &&
    issue.body === request.body && event.issue.body === request.body, "FOUNDER_REQUEST_HOLD");
  return request;
}

export function verifyCenterBootstrapEvidence(run, artifact, archive) {
  requireEvidence(run?.id === center.runId && run.workflow_id === 440337824 &&
    run.path === ".github/workflows/core-greenfield-production-release.yml" &&
    run.repository?.id === repoId && run.head_repository?.id === repoId &&
    run.head_branch === "main" && run.head_sha === center.sourceSha && run.event === "issues" &&
    run.actor?.id === founderId && run.run_attempt === 1 &&
    run.status === "completed" && run.conclusion === "success", "FOUNDER_CENTER_RUN_DRIFT");
  requireEvidence(artifact?.id === center.artifactId &&
    artifact.name === "greenfield-candidate-bootstrap-" + center.runId + "-1" &&
    artifact.workflow_run?.id === center.runId && artifact.workflow_run?.repository_id === repoId &&
    artifact.workflow_run?.head_repository_id === repoId && artifact.workflow_run?.head_sha === center.sourceSha &&
    artifact.workflow_run?.head_branch === "main" && artifact.expired === false &&
    Buffer.isBuffer(archive) && artifact.size_in_bytes === archive.length &&
    artifact.digest === "sha256:" + center.digest && hash(archive) === center.digest,
    "FOUNDER_CENTER_ARCHIVE_DRIFT");
}

function githubReader(token) {
  requireEvidence(typeof token === "string" && token.length > 0, "FOUNDER_GITHUB_TOKEN_REQUIRED");
  const base = "https://api.github.com/repos/" + repo + "/";
  const get = path => fetch(base + path, {
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" },
    redirect: "manual", signal: AbortSignal.timeout(30000),
  });
  return {
    async api(path) {
      const response = await get(path);
      requireEvidence(response.ok, "FOUNDER_GITHUB_READ_FAILED");
      return response.json();
    },
    async archive(path) {
      const response = await get(path);
      requireEvidence(response.status === 302, "FOUNDER_ARCHIVE_REDIRECT_REQUIRED");
      const url = new URL(response.headers.get("location") ?? "");
      requireEvidence(url.protocol === "https:" && !url.username && !url.password &&
        (url.hostname.endsWith(".blob.core.windows.net") || url.hostname.endsWith(".githubusercontent.com")),
        "FOUNDER_ARCHIVE_HOST_INVALID");
      const bytes = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000) });
      requireEvidence(bytes.ok, "FOUNDER_ARCHIVE_DOWNLOAD_FAILED");
      return Buffer.from(await bytes.arrayBuffer());
    },
  };
}

export function requireProtectedFounderContext(env) {
  requireEvidence(env.GITHUB_ACTIONS === "true" && env.GITHUB_REPOSITORY === repo &&
    env.GITHUB_REPOSITORY_ID === String(repoId) && env.GITHUB_ACTOR_ID === String(founderId) &&
    env.GITHUB_EVENT_NAME === "issues" && env.GITHUB_REF === "refs/heads/main" &&
    env.GITHUB_WORKFLOW_REF === repo + "/" + workflow + "@refs/heads/main" &&
    env.GITHUB_JOB === "candidate-founder-login" && env.GITHUB_RUN_ATTEMPT === "1" &&
    typeof env.GITHUB_WORKSPACE === "string" && resolve(process.cwd()) === resolve(env.GITHUB_WORKSPACE) &&
    typeof env.RUNNER_TEMP === "string" && isAbsolute(env.RUNNER_TEMP) &&
    process.argv.length === 2, "FOUNDER_PROTECTED_CONTEXT_REQUIRED");
}

async function main(env) {
  requireProtectedFounderContext(env);

  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  const checkoutSha = readFileSync(join(env.RUNNER_TEMP, "greenfield-founder-checkout-sha.txt"), "utf8").trim();
  const clean = readFileSync(join(env.RUNNER_TEMP, "greenfield-founder-checkout-status.txt"), "utf8").length === 0;
  const { api, archive } = githubReader(env.GH_TOKEN);
  const checkRequest = async () => {
    requireEvidence(Number.isSafeInteger(event?.issue?.number) && event.issue.number > 0, "FOUNDER_ISSUE_NUMBER_INVALID");
    return verifyFounderLoginIssue({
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
    run.actor?.id === founderId && run.run_attempt === 1 && run.status === "in_progress", "FOUNDER_RUN_DRIFT");
  const latestCi = (await api("actions/workflows/333442995/runs?branch=main&event=push&per_page=1&head_sha=" + plan.coreSha))
    ?.workflow_runs?.[0];
  requireEvidence(latestCi?.workflow_id === 333442995 && latestCi.head_sha === plan.coreSha &&
    latestCi.head_branch === "main" && latestCi.event === "push" && latestCi.repository?.id === repoId &&
    latestCi.status === "completed" && latestCi.conclusion === "success", "FOUNDER_MAIN_CI_REQUIRED");

  const artifactPath = "actions/artifacts/" + center.artifactId;
  const [centerRun, centerArtifact, centerArchive] = await Promise.all([
    api("actions/runs/" + center.runId), api(artifactPath), archive(artifactPath + "/zip"),
  ]);
  verifyCenterBootstrapEvidence(centerRun, centerArtifact, centerArchive);
  const migrations = parseExactMigrationTree(
    readFileSync(join(env.RUNNER_TEMP, "greenfield-founder-migrations.txt"), "utf8")
      .split(/\r?\n/).filter(path => /^migrations\/\d{4}_[A-Za-z0-9_]+\.sql$/.test(path)).join("\n"),
    readdirSync("migrations"),
  );
  const request = makeExecutionReadTransport(env.CLOUDFLARE_API_TOKEN, null);
  const versionBindings = new Map();
  const recheckAdmission = async () => {
    await observeBootstrapPerimeter({ request, plan, versionBindings });
    requireEvidence((await checkRequest()).planSha256 === planSha256, "FOUNDER_REQUEST_DRIFT");
  };
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const { executeCandidateFounderLogin } = await import("../../ops/greenfield-candidate-founder-session.ts");
  const result = await executeCandidateFounderLogin({
    config, migrations, centerId: center.id, recheckAdmission,
    founder: { email: env.FOUNDER_EMAIL, password: env.FOUNDER_PASSWORD, pepper: env.STAFF_PASSWORD_PEPPER },
    open: async () => {
      const { getPlatformProxy } = await import("wrangler");
      return getPlatformProxy({ configPath, remoteBindings: true, persist: false });
    },
  });
  return { coreSha: plan.coreSha, planSha256, centerBootstrapRunId: center.runId, candidateDb: target.candidateDb, ...result };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let report;
  try {
    report = await main(process.env);
  } catch (error) {
    const message = error?.message;
    report = {
      status: "HOLD",
      reason: typeof message === "string" && /^FOUNDER_[A-Z0-9_]+$/.test(message) ? message : "FOUNDER_PROTECTED_EXECUTION_FAILED",
      ...noRelease,
    };
  }
  const output = JSON.stringify(report) + "\n";
  if (process.env.GITHUB_JOB === "candidate-founder-login" && isAbsolute(process.env.RUNNER_TEMP ?? "")) {
    writeFileSync(join(process.env.RUNNER_TEMP, receiptFile), output, { mode: 0o600 });
  }
  process.stdout.write(output);
  if (report.status === "HOLD") process.exitCode = 1;
}
