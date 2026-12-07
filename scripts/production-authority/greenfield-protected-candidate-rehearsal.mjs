// PAP-1017 · Production Preflight. Protected workflow execution and receipt.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { makeExecutionReadTransport, observeBootstrapPerimeter } from "./greenfield-protected-bootstrap.mjs";
import { githubReader, verifyFounderLoginEvidence } from "./greenfield-protected-staff-bo.mjs";
import { verifyPrivateMediaPerimeter } from "./greenfield-protected-private-media.mjs";
import { reviewGreenfieldPostBootstrapSnapshot } from "./greenfield-post-bootstrap-snapshot-review.mjs";
import { parseExactMigrationTree } from "./greenfield-hosted-clean-target.mjs";
import { verifyCandidateRehearsalIssue, verifyCandidateRehearsalRun, founderId, repo, repoId, workflowPath }
  from "./greenfield-candidate-rehearsal-admission.mjs";

import { verifyCandidateSourceStatus } from "./greenfield-candidate-rehearsal-source.mjs";

function requireEvidence(value, reason) {
  if (!value) throw Error(reason);
}
const noRelease = { releaseAuthorized: false, reopenAuthorized: false, rollbackAuthorized: false };
const receiptName = "greenfield-protected-candidate-rehearsal.json";
const git = (args, cwd = process.cwd()) => execFileSync("git", args, { cwd, encoding: "utf8" });

export function requireProtectedCandidateRehearsalContext(env) {
  requireEvidence(env.GITHUB_ACTIONS === "true" && env.GITHUB_REPOSITORY === repo &&
    env.GITHUB_REPOSITORY_ID === String(repoId) && env.GITHUB_ACTOR_ID === String(founderId) &&
    env.GITHUB_EVENT_NAME === "issues" && env.GITHUB_REF === "refs/heads/main" &&
    env.GITHUB_WORKFLOW_REF === repo + "/" + workflowPath + "@refs/heads/main" &&
    env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA &&
    env.GITHUB_JOB === "protected-candidate-rehearsal" && env.GITHUB_RUN_ATTEMPT === "1" &&
    typeof env.GITHUB_WORKSPACE === "string" && resolve(env.GITHUB_WORKSPACE) === resolve(process.cwd()) &&
    typeof env.RUNNER_TEMP === "string" && isAbsolute(env.RUNNER_TEMP) && process.argv.length === 2,
  "CANDIDATE_REHEARSAL_PROTECTED_CONTEXT_REQUIRED");
}

async function run(env) {
  requireProtectedCandidateRehearsalContext(env);
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  const issueNumber = event.issue?.number;
  requireEvidence(Number.isSafeInteger(issueNumber) && issueNumber > 0, "CANDIDATE_REHEARSAL_ISSUE_INVALID");
  const { api, archive } = githubReader(env.GH_TOKEN);
  const checkIssue = async () => verifyCandidateRehearsalIssue({
    event, issue: await api("issues/" + issueNumber), coreSha: env.GITHUB_SHA,
    checkoutSha: git(["rev-parse", "HEAD"]).trim(), currentMain: (await api("git/ref/heads/main")).object?.sha,
    clean: git(["status", "--porcelain"]).length === 0,
  });
  const { plan, planSha256 } = await checkIssue();
  const runId = Number(env.GITHUB_RUN_ID);
  verifyCandidateRehearsalRun({ run: await api("actions/runs/" + runId), runId, coreSha: plan.coreSha });
  for (const [workflowId, eventName] of [[333442995, "push"], [376009184, "workflow_run"]]) {
    const path = "actions/workflows/" + workflowId + "/runs?branch=main&event=" + eventName +
      "&per_page=1&head_sha=" + plan.coreSha;
    const latest = (await api(path)).workflow_runs?.[0];
    requireEvidence(latest?.workflow_id === workflowId && latest.head_sha === plan.coreSha &&
      latest.head_branch === "main" && latest.event === eventName && latest.repository?.id === repoId &&
      latest.status === "completed" && latest.conclusion === "success", "CANDIDATE_REHEARSAL_CORE_PROVENANCE_HOLD");
  }

  const manifest = JSON.parse(readFileSync(join(env.RUNNER_TEMP, "candidate-rehearsal-bundles", "manifest.json"), "utf8"));
  const verifiedBundles = {};
  for (const label of ["core", "team", "evaluator"]) {
    const dir = label === "core" ? process.cwd() : join(env.RUNNER_TEMP, "candidate-rehearsal-sources", label);
    const sha = plan[label + "Sha"];
    const lockDigest = createHash("sha256").update(readFileSync(join(dir, "package-lock.json"))).digest("hex");
    const status = git(["status", "--porcelain=v1", "--untracked-files=all", "--ignore-submodules=none"], dir);
    const generatedAssetSha256 = verifyCandidateSourceStatus(dir, status, label === "team");
    requireEvidence(manifest[label]?.sha === sha && manifest[label]?.lockSha256 === lockDigest && git(["rev-parse", "HEAD"], dir).trim() === sha &&
      manifest[label]?.generatedAssetSha256 === generatedAssetSha256, "CANDIDATE_REHEARSAL_BUNDLE_SOURCE_DRIFT");
    verifiedBundles[label] = {
      path: join(env.RUNNER_TEMP, "candidate-rehearsal-bundles", label + ".mjs"), sha256: manifest[label].sha256,
    };
  }
  const migrations = parseExactMigrationTree(
    git(["ls-tree", "-r", "--name-only", plan.coreSha, "--", "migrations"]).trim().split(/\r?\n/)
      .filter(path => /^migrations\/\d{4}_[A-Za-z0-9_]+\.sql$/.test(path)).join("\n"),
    readdirSync("migrations"),
  );

  const founderArchive = "actions/artifacts/" + plan.founderReceipt.artifactId;
  const snapshotArchive = "actions/artifacts/" + plan.snapshot.artifactId;
  const snapshotApiPaths = [
    "actions/workflows/core-greenfield-clean-cutover-preflight.yml",
    "actions/runs/" + plan.snapshot.runId,
    "actions/runs/" + plan.snapshot.runId + "/attempts/1/jobs?per_page=100",
    "actions/runs/" + plan.snapshot.runId + "/artifacts?per_page=100",
    snapshotArchive,
  ];
  const [founderRun, founderArtifact, founderZip, snapshotZip, snapshotReads] = await Promise.all([
    api("actions/runs/" + plan.founderReceipt.runId), api(founderArchive), archive(founderArchive + "/zip"),
    archive(snapshotArchive + "/zip"), Promise.all(snapshotApiPaths.map(async path => [path, await api(path)])),
  ]);
  verifyFounderLoginEvidence(founderRun, founderArtifact, founderZip);
  const snapshotMetadata = new Map(snapshotReads);
  const snapshot = reviewGreenfieldPostBootstrapSnapshot({
    pin: { ...plan.snapshot, migrationNames: migrations }, api: path => snapshotMetadata.get(path), archive: snapshotZip,
  });
  requireEvidence(snapshot.status === "REVIEW_POST_BOOTSTRAP_SNAPSHOT_ONLY", "CANDIDATE_REHEARSAL_SNAPSHOT_HOLD");

  const request = makeExecutionReadTransport(env.CLOUDFLARE_API_TOKEN, null);
  const versionBindings = new Map();
  const recheckAdmission = async () => {
    requireEvidence((await checkIssue()).planSha256 === planSha256, "CANDIDATE_REHEARSAL_REQUEST_DRIFT");
    await observeBootstrapPerimeter({ request, plan, versionBindings });
    await verifyPrivateMediaPerimeter(request);
  };
  const { runCandidateRehearsalRuntime } = await import("./greenfield-candidate-rehearsal-runtime.mjs");
  const result = await runCandidateRehearsalRuntime({
    bundles: verifiedBundles, teamCheckout: join(env.RUNNER_TEMP, "candidate-rehearsal-sources", "team"),
    centerId: plan.founderReceipt.id, fixtureGeneration: plan.fixtureGeneration, migrations, recheckAdmission, apiToken: env.CLOUDFLARE_API_TOKEN,
    founder: { email: env.FOUNDER_EMAIL, password: env.FOUNDER_PASSWORD, pepper: env.STAFF_PASSWORD_PEPPER,
      registrationKey: env.STAFF_REGISTRATION_PII_KEY },
  });
  const evidence = { coreSha: plan.coreSha, planSha256, bundleDigests:
    Object.fromEntries(Object.entries(verifiedBundles).map(([name, bundle]) => [name, bundle.sha256])),
    baselineSnapshotRunId: plan.snapshot.runId };
  try {
    await recheckAdmission();
    return { ...result, ...evidence, ...noRelease, productionHold: true };
  } catch {
    return { ...result, ...evidence, ...noRelease, productionHold: true, status: "HOLD",
      reason: "CANDIDATE_REHEARSAL_FINAL_PERIMETER_HOLD" };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let receipt;
  try {
    receipt = await run(process.env);
  } catch (error) {
    const reason = /^CANDIDATE_REHEARSAL_[A-Z0-9_]+$/.test(error?.message ?? "")
      ? error.message : "CANDIDATE_REHEARSAL_EXECUTION_HOLD";
    receipt = { status: "HOLD", reason, productionHold: true, ...noRelease };
  }
  const output = JSON.stringify(receipt) + "\n";
  if (process.env.GITHUB_JOB === "protected-candidate-rehearsal" && isAbsolute(process.env.RUNNER_TEMP ?? "")) {
    writeFileSync(join(process.env.RUNNER_TEMP, receiptName), output, { mode: 0o600 });
  }
  process.stdout.write(output);
  if (receipt.status !== "CANDIDATE_PROTECTED_REHEARSAL_VERIFIED") process.exitCode = 1;
}
