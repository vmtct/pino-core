// PAP-1017 · Production Preflight. Only the separately approved candidate
// private media rehearsal issue can open native candidate R2 bindings.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeExecutionReadTransport, observeBootstrapPerimeter } from "./greenfield-protected-bootstrap.mjs";

const repo = "vmtct/pino-core";
const repoId = 1332939115;
const founderId = 56582243;
const workflow = ".github/workflows/core-greenfield-candidate-private-media.yml";
export const issueTitle = "[GPT] Core greenfield candidate private media rehearsal";

const hoTosReceipt = Object.freeze({
  id: "01a24af6-57f8-7589-98fb-5197c33f3506",
  sourceSha: "a143d1d79b59855988e082aac915b5ba88a018eb",
  planSha256: "08d2acbfffdff9d3780e9d54fa56990fbb3f085942f4f169095030ffbffe6fae",
  runId: 47675660602,
  artifactId: 15999041962,
  digest: "7506e16ff2bceae5159b2f7dad58a428362ce3f6427e43e6b1387403222a72fe",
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
const configPath = fileURLToPath(new URL("../../ops/wrangler.greenfield-candidate-media.json", import.meta.url));
const receiptFile = "greenfield-candidate-private-media.json";
const noRelease = { releaseAuthorized: false, reopenAuthorized: false, rollbackAuthorized: false };

function requireEvidence(value, reason) {
  if (!value) throw Error(reason);
}

function hash(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function buildPrivateMediaRequest(coreSha) {
  requireEvidence(typeof coreSha === "string" && /^[a-f0-9]{40}$/.test(coreSha), "PRIVATE_MEDIA_CORE_SHA_INVALID");
  const plan = {
    kind: "PINO_GREENFIELD_CANDIDATE_PRIVATE_MEDIA_REHEARSAL_V1", coreSha, hoTosReceipt, target, predecessor,
    fixturePolicy: "REMOVE_ONLY_OWNED_SYNTHETIC_OBJECTS",
  };
  const planSha256 = hash(JSON.stringify(plan));
  const body = [
    "CONFIRM: REHEARSE_GREENFIELD_CANDIDATE_PRIVATE_MEDIA_ONLY",
    "CORE_SHA: " + coreSha,
    "MEMBER_MEDIA_BUCKET: " + target.memberMedia,
    "STAFF_DOCUMENTS_BUCKET: " + target.staffDocuments,
    "HO_TOS_REHEARSAL_RUN_ID: " + hoTosReceipt.runId,
    "HO_TOS_REHEARSAL_ARTIFACT_ID: " + hoTosReceipt.artifactId,
    "FIXTURE_POLICY: " + plan.fixturePolicy,
    "PRIVATE_MEDIA_PLAN_SHA256: " + planSha256,
  ].join("\n");
  return { body, plan, planSha256 };
}

export function verifyPrivateMediaIssue({ event, issue, coreSha, checkoutSha, currentMain, clean }) {
  const request = buildPrivateMediaRequest(coreSha);
  requireEvidence(clean && checkoutSha === coreSha && currentMain === coreSha, "PRIVATE_MEDIA_MAIN_DRIFT");
  requireEvidence(event?.action === "opened" && event.repository?.id === repoId &&
    event.sender?.id === founderId && event.issue?.user?.id === founderId &&
    Number.isSafeInteger(event.issue?.number) && event.issue.number > 0 &&
    issue?.number === event.issue.number && issue.state === "open" && issue.user?.id === founderId &&
    !issue.pull_request && !event.issue.pull_request &&
    issue.title === issueTitle && issue.title === event.issue.title &&
    issue.body === request.body && event.issue.body === request.body, "PRIVATE_MEDIA_REQUEST_HOLD");
  return request;
}

export function verifyHoTosRehearsalEvidence(run, artifact, archive) {
  requireEvidence(run?.id === hoTosReceipt.runId && run.workflow_id === 443161380 &&
    run.path === ".github/workflows/core-greenfield-candidate-ho-tos.yml" &&
    run.repository?.id === repoId && run.head_repository?.id === repoId &&
    run.head_branch === "main" && run.head_sha === hoTosReceipt.sourceSha && run.event === "issues" &&
    run.actor?.id === founderId && run.run_attempt === 1 &&
    run.status === "completed" && run.conclusion === "success", "PRIVATE_MEDIA_HO_TOS_RUN_DRIFT");
  requireEvidence(artifact?.id === hoTosReceipt.artifactId &&
    artifact.name === "greenfield-candidate-ho-tos-" + hoTosReceipt.runId + "-1" &&
    artifact.workflow_run?.id === hoTosReceipt.runId && artifact.workflow_run?.repository_id === repoId &&
    artifact.workflow_run?.head_repository_id === repoId && artifact.workflow_run?.head_sha === hoTosReceipt.sourceSha &&
    artifact.workflow_run?.head_branch === "main" && artifact.expired === false &&
    Buffer.isBuffer(archive) && artifact.size_in_bytes === archive.length &&
    artifact.digest === "sha256:" + hoTosReceipt.digest && hash(archive) === hoTosReceipt.digest,
    "PRIVATE_MEDIA_HO_TOS_ARCHIVE_DRIFT");
}

function githubReader(token) {
  requireEvidence(typeof token === "string" && token.length > 0, "PRIVATE_MEDIA_GITHUB_TOKEN_REQUIRED");
  const base = "https://api.github.com/repos/" + repo + "/";
  const get = path => fetch(base + path, {
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" },
    redirect: "manual", signal: AbortSignal.timeout(30000),
  });
  return {
    async api(path) {
      const response = await get(path);
      requireEvidence(response.ok, "PRIVATE_MEDIA_GITHUB_READ_FAILED");
      return response.json();
    },
    async archive(path) {
      const response = await get(path);
      requireEvidence(response.status === 302, "PRIVATE_MEDIA_ARCHIVE_REDIRECT_REQUIRED");
      const url = new URL(response.headers.get("location") ?? "");
      requireEvidence(url.protocol === "https:" && !url.username && !url.password &&
        (url.hostname.endsWith(".blob.core.windows.net") || url.hostname.endsWith(".githubusercontent.com")),
        "PRIVATE_MEDIA_ARCHIVE_HOST_INVALID");
      const bytes = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000) });
      requireEvidence(bytes.ok, "PRIVATE_MEDIA_ARCHIVE_DOWNLOAD_FAILED");
      return Buffer.from(await bytes.arrayBuffer());
    },
  };
}

export function requireProtectedPrivateMediaContext(env) {
  requireEvidence(env.GITHUB_ACTIONS === "true" && env.GITHUB_REPOSITORY === repo &&
    env.GITHUB_REPOSITORY_ID === String(repoId) && env.GITHUB_ACTOR_ID === String(founderId) &&
    env.GITHUB_EVENT_NAME === "issues" && env.GITHUB_REF === "refs/heads/main" &&
    env.GITHUB_WORKFLOW_REF === repo + "/" + workflow + "@refs/heads/main" &&
    env.GITHUB_JOB === "candidate-private-media" && env.GITHUB_RUN_ATTEMPT === "1" &&
    typeof env.GITHUB_WORKSPACE === "string" && resolve(process.cwd()) === resolve(env.GITHUB_WORKSPACE) &&
    typeof env.RUNNER_TEMP === "string" && isAbsolute(env.RUNNER_TEMP) &&
    process.argv.length === 2, "PRIVATE_MEDIA_PROTECTED_CONTEXT_REQUIRED");
}

export async function verifyPrivateMediaPerimeter(request) {
  const root = "/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/r2/buckets/";
  for (const bucket of [target.memberMedia, target.staffDocuments]) {
    const base = root + bucket + "/domains/";
    const custom = await request({ method: "GET", path: base + "custom" });
    const managed = await request({ method: "GET", path: base + "managed" });
    requireEvidence(custom?.success === true && Array.isArray(custom.result?.domains) &&
      custom.result.domains.length === 0 && managed?.success === true && managed.result?.enabled === false,
      "PRIVATE_MEDIA_PUBLIC_ROUTE_UNPROVEN");
  }
}

async function main(env) {
  requireProtectedPrivateMediaContext(env);

  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  const checkoutSha = readFileSync(join(env.RUNNER_TEMP, "greenfield-private-media-checkout-sha.txt"), "utf8").trim();
  const clean = readFileSync(join(env.RUNNER_TEMP, "greenfield-private-media-checkout-status.txt"), "utf8").length === 0;
  const { api, archive } = githubReader(env.GH_TOKEN);
  const checkRequest = async () => {
    requireEvidence(Number.isSafeInteger(event?.issue?.number) && event.issue.number > 0, "PRIVATE_MEDIA_ISSUE_NUMBER_INVALID");
    return verifyPrivateMediaIssue({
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
    run.actor?.id === founderId && run.run_attempt === 1 && run.status === "in_progress", "PRIVATE_MEDIA_RUN_DRIFT");
  const latestCi = (await api("actions/workflows/333442995/runs?branch=main&event=push&per_page=1&head_sha=" + plan.coreSha))
    ?.workflow_runs?.[0];
  requireEvidence(latestCi?.workflow_id === 333442995 && latestCi.head_sha === plan.coreSha &&
    latestCi.head_branch === "main" && latestCi.event === "push" && latestCi.repository?.id === repoId &&
    latestCi.status === "completed" && latestCi.conclusion === "success", "PRIVATE_MEDIA_MAIN_CI_REQUIRED");

  const latestStaging = (await api("actions/workflows/376009184/runs?branch=main&event=workflow_run&per_page=1&head_sha=" + plan.coreSha))
    ?.workflow_runs?.[0];
  requireEvidence(latestStaging?.workflow_id === 376009184 && latestStaging.head_sha === plan.coreSha &&
    latestStaging.head_branch === "main" && latestStaging.event === "workflow_run" &&
    latestStaging.repository?.id === repoId && latestStaging.status === "completed" &&
    latestStaging.conclusion === "success", "PRIVATE_MEDIA_GUARDED_STAGING_REQUIRED");

  const artifactPath = "actions/artifacts/" + hoTosReceipt.artifactId;
  const [hoTosRun, hoTosArtifact, hoTosArchive] = await Promise.all([
    api("actions/runs/" + hoTosReceipt.runId), api(artifactPath), archive(artifactPath + "/zip"),
  ]);
  verifyHoTosRehearsalEvidence(hoTosRun, hoTosArtifact, hoTosArchive);
  const request = makeExecutionReadTransport(env.CLOUDFLARE_API_TOKEN, null);
  const versionBindings = new Map();
  const recheckAdmission = async () => {
    await observeBootstrapPerimeter({ request, plan, versionBindings });
    await verifyPrivateMediaPerimeter(request);
    requireEvidence((await checkRequest()).planSha256 === planSha256, "PRIVATE_MEDIA_REQUEST_DRIFT");
  };
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const { executeCandidateMediaRehearsal } = await import("../../ops/greenfield-candidate-media-rehearsal.ts");
  const result = await executeCandidateMediaRehearsal({
    config, recheckAdmission,
    open: async () => {
      const { getPlatformProxy } = await import("wrangler");
      return getPlatformProxy({ configPath, remoteBindings: true, persist: false });
    },
  });
  return { coreSha: plan.coreSha, planSha256, hoTosRehearsalRunId: hoTosReceipt.runId, memberMediaBucket: target.memberMedia,
    staffDocumentsBucket: target.staffDocuments, ...result };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let report;
  try {
    report = await main(process.env);
  } catch (error) {
    const message = error?.message;
    report = {
      status: "HOLD",
      reason: typeof message === "string" && /^PRIVATE_MEDIA_[A-Z0-9_]+$/.test(message) ? message : "PRIVATE_MEDIA_PROTECTED_EXECUTION_FAILED",
      ...noRelease,
    };
  }
  const output = JSON.stringify(report) + "\n";
  if (process.env.GITHUB_JOB === "candidate-private-media" && isAbsolute(process.env.RUNNER_TEMP ?? "")) {
    writeFileSync(join(process.env.RUNNER_TEMP, receiptFile), output, { mode: 0o600 });
  }
  process.stdout.write(output);
  if (report.status === "HOLD") process.exitCode = 1;
}
