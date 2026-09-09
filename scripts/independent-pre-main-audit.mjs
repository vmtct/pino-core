import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AUDIT_RISKS,
  resultBlocksMerge,
  DURABLE_HOLD_STATUS_MARKER,
  buildAuditPrompt,
  buildDiscoveryAttestation,
  buildDurableHoldStatus,
  buildManualAuditContext,
  buildManualAuditPrompt,
  classifyCodexExecutionFailure,
  collectDurableGitHubHoldResults,
  collectGitHubManualAuditResults,
  inferAuditRisk,
  isCanonicalMainRef,
  mergeGitHubManualAuditResults,
  missingCanonicalAuthorityPaths,
  normalizePreMainEntrySnapshot,
  normalizeReviewerMode,
  parseAuditResult,
  parseGitHubRepoFullName,
  parseManualAuditResult,
  passKindsForRisk,
  selectExactHeadCiRun,
  summarizeCandidateAuthorIdentities,
  validateAuditExecutionAuthority,
  validateAuditStartSnapshot,
  validateManualReviewerBinding,
  validateOrchestratorTrust,
  validatePreMainEntrySnapshot,
} from "./lib/independent-pre-main-audit.mjs";
import { runCanonicalCodexReview } from "./lib/codex-reviewer-launcher.mjs";

const CANONICAL_CORE_REPO = "vmtct/pino-core";
const EVIDENCE_PROCESS_ENV = buildEvidenceProcessEnv(process.env);
const GITHUB_EVIDENCE_PROCESS_ENV = buildEvidenceProcessEnv(process.env, { githubAuth: true });
const CANONICAL_CODEX_VERSION = "0.152.1";
const CANONICAL_CODEX_MODEL = "gpt-5.6-sol";
const coreRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = parseArgs(process.argv.slice(2));
let reviewerMode;
try { reviewerMode = normalizeReviewerMode(args.reviewer, { manualAlias: Boolean(args.manual) }); } catch (error) { fail(error.message); }
const automatedReviewerAdapter = reviewerMode === "MANUAL" ? null : "CODEX";
const worktree = resolve(args.worktree ?? process.cwd());
let codexVersion = args.codexVersion ?? CANONICAL_CODEX_VERSION;
let codexModel = args.model ?? CANONICAL_CODEX_MODEL;
const timeoutMs = Number(args.timeoutMs ?? 1_800_000);
const prPollSeconds = Number(args.pollPrComments ?? 0);
if (!Number.isFinite(prPollSeconds) || prPollSeconds < 0 || prPollSeconds > 3600) fail("--poll-pr-comments must be between 0 and 3600 seconds");
const prCommentMode = Boolean(args.fromPrComments) || prPollSeconds > 0;

if (!existsSync(worktree)) fail(`Worktree does not exist: ${worktree}`);
if (!git(worktree, ["rev-parse", "--git-dir"], { optional: true })) fail(`Not a Git worktree: ${worktree}`);
if (git(worktree, ["status", "--porcelain"])) fail("PRE-MAIN audit requires a clean immutable candidate worktree");

const remoteUrl = git(worktree, ["remote", "get-url", "origin"], { optional: true });
const repoFullName = parseGitHubRepoFullName(remoteUrl);
const repoName = repoFullName?.split("/")[1] ?? "unknown";
const branch = git(worktree, ["branch", "--show-current"], { optional: true }) || "DETACHED";
const candidateSha = git(worktree, ["rev-parse", args.head ?? "HEAD"]);
const worktreeHead = git(worktree, ["rev-parse", "HEAD"]);
if (candidateSha !== worktreeHead) fail(`Candidate ${candidateSha} is not the checked-out immutable HEAD ${worktreeHead}`);

if (!args.offline && !isCanonicalMainRef(args.base)) fail("Online PRE-MAIN requires canonical target main ref origin/main; use --offline for historical diagnostics");
if (!args.offline && !args.noFetch) git(worktree, ["fetch", "origin", "main", "--quiet"]);
const mainSha = git(worktree, ["rev-parse", args.base ?? "origin/main"]);
const mergeBaseSha = git(worktree, ["merge-base", candidateSha, mainSha]);
const changedPaths = splitLines(git(worktree, ["diff", "--name-only", `${mergeBaseSha}..${candidateSha}`]));
if (changedPaths.length === 0) fail("Candidate has no changes relative to its merge-base");

const inferredRisk = inferAuditRisk(changedPaths);
const requestedRisk = args.risk?.toUpperCase() ?? null;
if (requestedRisk && !AUDIT_RISKS.includes(requestedRisk)) fail(`Unknown --risk ${args.risk}`);
const risk = maxRisk(inferredRisk, requestedRisk);
const passKinds = passKindsForRisk(risk);
const manualResults = parseManualResultSpecs(args.manualResults ?? [], passKinds);

const authoritativeRun = !args.offline && !args.allowUnpushed;
if (authoritativeRun && args.codexVersion && args.codexVersion !== CANONICAL_CODEX_VERSION) fail(`Authoritative PRE-MAIN pins Codex CLI ${CANONICAL_CODEX_VERSION}`);
if (authoritativeRun && args.model && args.model !== CANONICAL_CODEX_MODEL) fail(`Authoritative PRE-MAIN pins reviewer model ${CANONICAL_CODEX_MODEL}`);
if (authoritativeRun) { codexVersion = CANONICAL_CODEX_VERSION; codexModel = CANONICAL_CODEX_MODEL; }
const executionAuthorityFailures = validateAuditExecutionAuthority({ executionAuthority: args.executionAuthority ?? process.env.PINO_PRE_MAIN_EXECUTION_AUTHORITY });
if (executionAuthorityFailures.length) fail("PRE-MAIN does not accept caller-asserted merge authority; external Merge Tower ownership is enforced outside the audit runner, not a CLI credential");
const coreRemoteUrl = git(coreRoot, ["remote", "get-url", "origin"], { optional: true });
const coreRepoFullName = parseGitHubRepoFullName(coreRemoteUrl);
const coreRunnerHead = git(coreRoot, ["rev-parse", "HEAD"]);
const coreRunnerClean = !git(coreRoot, ["status", "--porcelain"]);
if (!args.offline && !args.noFetch) git(coreRoot, ["fetch", "origin", "main", "--quiet"]);
const authorityRef = args.authorityRef ?? "origin/main";
if (authoritativeRun && !isCanonicalMainRef(authorityRef)) fail("Authoritative PRE-MAIN requires canonical Core authority ref origin/main");
const authoritySha = git(coreRoot, ["rev-parse", authorityRef]);
const orchestratorTrustFailures = validateOrchestratorTrust({
  authoritative: authoritativeRun,
  expectedRepoFullName: CANONICAL_CORE_REPO,
  actualRepoFullName: coreRepoFullName,
  runnerHeadSha: coreRunnerHead,
  authoritySha,
  runnerClean: coreRunnerClean,
});
if (orchestratorTrustFailures.length) fail(`PRE-MAIN orchestrator trust root is not authoritative: ${orchestratorTrustFailures.join(", ")}`);
const registry = JSON.parse(git(coreRoot, ["show", `${authoritySha}:docs/features/feature-registry.json`]));
const controlPlanePolicy = JSON.parse(git(coreRoot, ["show", `${authoritySha}:.pino/control-plane-policy.json`]));
const feature = resolveFeature(registry.features ?? [], args.feature);
if (!feature) fail("Use --feature <Feature-Code|featureId> to select one canonical feature");
const canonicalCiWorkflowPath = controlPlanePolicy?.independentPreMainAudit?.exactHeadCiWorkflowByRepository?.[repoName] ?? null;
if (authoritativeRun && !canonicalCiWorkflowPath) fail(`No canonical exact-head CI workflow is configured for ${repoName}`);
if (authoritativeRun && changedPaths.includes(canonicalCiWorkflowPath)) fail("Candidate modifies the canonical CI workflow; exact-head CI must be bootstrapped externally rather than self-proven");

const authorityPaths = collectAuthorityPaths(feature);
const missingAuthorityPaths = missingCanonicalAuthorityPaths(authorityPaths, (path) =>
  git(coreRoot, ["cat-file", "-e", `${authoritySha}:${path}`], { optional: true }) !== null,
);
if (missingAuthorityPaths.length) fail(`Canonical authority is incomplete at ${authoritySha}: ${missingAuthorityPaths.join(", ")}`);
const projectCode = String(args.project ?? process.env.PINO_PROJECT_CODE ?? "").trim().toUpperCase();
if (!projectCode) fail("PRE-MAIN audit requires --project <Project-Code> so the exact PLT-ENTRY care/drift gate can be bound to the candidate");

const remoteMainStart = args.offline ? mainSha : lsRemote(worktree, "refs/heads/main");
const remoteHeadStart = branch === "DETACHED" || args.offline ? null : lsRemote(worktree, `refs/heads/${branch}`);
const authorityMainStart = args.offline ? authoritySha : lsRemote(coreRoot, "refs/heads/main");
const startSnapshotFailures = validateAuditStartSnapshot({
  offline: args.offline,
  allowUnpushed: args.allowUnpushed,
  baseRef: args.base,
  mainSha,
  remoteMainSha: remoteMainStart,
  branch,
  candidateSha,
  remoteHeadSha: remoteHeadStart,
  authorityRef,
  authoritySha,
  authorityMainSha: authorityMainStart,
});
if (startSnapshotFailures.length) fail(`PRE-MAIN start snapshot is not authoritative: ${startSnapshotFailures.join(", ")}`);
const prTransport = !args.offline && repoFullName && branch !== "DETACHED"
  ? resolvePullRequestTransport({ repoFullName, branch, candidateSha, mainSha })
  : null;
if (authoritativeRun && !prTransport) fail("Online PRE-MAIN requires an exact open GitHub PR targeting canonical main");
const ciEvidenceStart = authoritativeRun ? fetchExactHeadCiEvidence({ repoFullName, candidateSha, mainSha, prTransport, workflowPath: canonicalCiWorkflowPath }) : null;
if (authoritativeRun && !ciEvidenceStart?.ok) fail(`PRE-MAIN exact-head CI is not green: ${ciEvidenceStart?.reason ?? "EXACT_HEAD_CI_UNRESOLVED"}`);

const entryExpected = { featureCode: feature.featureCode, featureId: feature.featureId, repoName, candidateSha, mainSha, mergeBaseSha, projectCode, offline: Boolean(args.offline) };
const entryGateStart = runEntryGate({ featureCode: feature.featureCode, projectCode, worktree, offline: Boolean(args.offline) });
const entryStartFailures = validatePreMainEntrySnapshot(entryGateStart, entryExpected);
if (entryStartFailures.length) fail(`PRE-MAIN exact PLT-ENTRY gate is not clear: ${entryStartFailures.join(", ")}`);
const entrySnapshotStart = normalizePreMainEntrySnapshot(entryGateStart);
const entryFingerprint = fingerprint(entrySnapshotStart);
if (prCommentMode && !prTransport) fail("PR-comment audit ingestion requires an open GitHub PR whose head/base exactly match the current audit context");
let manualReviewerLogin = null;
if (prCommentMode) {
  try { manualReviewerLogin = validateManualReviewerBinding({ reviewerLogin: args.manualReviewer, prAuthorLogin: prTransport.prAuthorLogin, candidateAuthorLogins: prTransport.candidateAuthorLogins, unresolvedCandidateAuthorCount: prTransport.unresolvedCandidateAuthorCount }); }
  catch (error) { fail(error.message); }
}

const plan = {
  featureCode: feature.featureCode,
  featureId: feature.featureId,
  projectCode,
  repoName,
  worktree,
  branch,
  candidateSha,
  mainSha,
  mergeBaseSha,
  authoritySha,
  authorityRef,
  orchestratorTrust: {
    expectedRepoFullName: CANONICAL_CORE_REPO,
    actualRepoFullName: coreRepoFullName,
    runnerHeadSha: coreRunnerHead,
    runnerClean: coreRunnerClean,
    pinnedToAuthority: coreRunnerHead === authoritySha,
    authoritativeRun,
  },
  inferredRisk,
  requestedRisk,
  risk,
  passKinds,
  reviewerProtocol: { kind: "INDEPENDENT_PRE_MAIN", mode: reviewerMode, automatedAdapter: automatedReviewerAdapter },
  exactHeadCi: { start: ciEvidenceStart },
  manualMode: reviewerMode === "MANUAL",
  manualResultPasses: [...manualResults.keys()],
  prCommentMode,
  manualReviewerLogin,
  prTransport,
  changedPathCount: changedPaths.length,
  changedPaths,
  authorityPaths,
  entryGate: { fingerprint: entryFingerprint, snapshot: entrySnapshotStart },
  remoteHeadStart,
  remoteMainStart,
};

if (args.plan) {
  print(plan, args.json);
  process.exit(0);
}

const auditRoot = mkdtempSync(join(tmpdir(), "pino-pre-main-audit-"));
const discoveryRoundId = `pre-main-${candidateSha.slice(0, 12)}-${createHash("sha256").update(auditRoot).digest("hex").slice(0, 12)}`;
const candidateDir = join(auditRoot, "candidate");
const authorityDir = join(auditRoot, "authority");
const evidenceDir = join(auditRoot, "untrusted-evidence");
const reviewerDir = join(auditRoot, "reviewer");
mkdirSync(authorityDir, { recursive: true });
mkdirSync(evidenceDir, { recursive: true });
mkdirSync(reviewerDir, { recursive: true });

runGit(["clone", "--shared", "--no-checkout", worktree, candidateDir]);
git(candidateDir, ["checkout", "--detach", candidateSha, "--quiet"]);
git(candidateDir, ["reset", "--mixed", mergeBaseSha, "--quiet"]);
const addedPaths = splitLines(git(worktree, ["diff", "--name-only", "--diff-filter=A", `${mergeBaseSha}..${candidateSha}`]));
for (const batch of chunk(addedPaths, 80)) {
  if (batch.length) git(candidateDir, ["add", "-N", "--", ...batch]);
}
if (!workingTreeEqualsCommit(candidateDir, candidateSha)) fail("Synthetic audit worktree is not byte-equivalent to candidate before audit");

const sourcePatch = git(worktree, ["diff", "--binary", `${mergeBaseSha}..${candidateSha}`]);
const syntheticPatch = git(candidateDir, ["diff", "--binary"]);
const sourcePatchId = patchId(sourcePatch, candidateDir);
const syntheticPatchId = patchId(syntheticPatch, candidateDir);
if (!sourcePatchId || sourcePatchId !== syntheticPatchId) fail("Synthetic audit diff proof does not match candidate diff");
const syntheticStatusBefore = git(candidateDir, ["status", "--porcelain"]);

const mirroredAuthorityPaths = [];
for (const path of authorityPaths) {
  const destination = join(authorityDir, path);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, git(coreRoot, ["show", `${authoritySha}:${path}`]));
  mirroredAuthorityPaths.push(destination);
}

const untrustedEvidencePaths = [];
const sourceEvidencePaths = [];
for (const [index, rawPath] of (args.evidence ?? []).entries()) {
  const source = resolve(rawPath);
  sourceEvidencePaths.push(source);
  if (!existsSync(source) || !statSync(source).isFile()) fail(`Evidence file does not exist: ${source}`);
  const destination = join(evidenceDir, `${index + 1}-${basename(source)}`);
  copyFileSync(source, destination);
  untrustedEvidencePaths.push(destination);
}
const authorityHashesBefore = hashTree(authorityDir);
const evidenceHashesBefore = hashTree(evidenceDir);
const canonicalReviewerInstructions = join(authorityDir, "AGENTS.md");
if (!existsSync(canonicalReviewerInstructions)) fail("Canonical reviewer instructions are missing from the authority mirror");
const reviewerInstructionsPath = join(reviewerDir, "AGENTS.md");
copyFileSync(canonicalReviewerInstructions, reviewerInstructionsPath);
runGit(["init", "--quiet", reviewerDir]);
git(reviewerDir, ["add", "AGENTS.md"]);
git(reviewerDir, ["-c", "user.name=PINO PRE-MAIN Authority", "-c", "user.email=pre-main-audit@pino.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Pin canonical reviewer instructions"]);
const reviewerInstructionsBefore = readFileSync(reviewerInstructionsPath);
if (git(reviewerDir, ["status", "--porcelain"])) fail("Neutral reviewer workspace must start clean");

const passResults = [];
const logPaths = [];
let manualAudit = null;
const auditInput = (passKind) => ({
  repoName,
  featureCode: feature.featureCode,
  featureId: feature.featureId,
  candidateSha,
  mainSha,
  mergeBaseSha,
  authoritySha,
  entryFingerprint,
  risk,
  passKind,
  candidatePath: candidateDir,
  authorityPaths: mirroredAuthorityPaths,
  evidencePaths: untrustedEvidencePaths,
});
const manualAuditInput = (passKind) => ({
  repoName,
  featureCode: feature.featureCode,
  featureId: feature.featureId,
  candidateSha,
  mainSha,
  mergeBaseSha,
  authoritySha,
  sourcePatchId,
  entryFingerprint,
  risk,
  passKind,
  sourceWorktree: worktree,
  coreRoot,
  authorityPaths,
  evidencePaths: sourceEvidencePaths,
  prTransport,
  manualReviewerLogin,
});
const materializeManualHandoff = (reason) => {
  const promptPaths = [];
  for (const [index, passKind] of passKinds.entries()) {
    const promptPath = join(auditRoot, `manual-pass-${index + 1}-${passKind.toLowerCase()}.md`);
    writeFileSync(promptPath, buildManualAuditPrompt(manualAuditInput(passKind)));
    promptPaths.push({ passKind, promptPath });
  }
  return { required: true, reason, requiredPassKinds: passKinds, promptPaths, transport: prTransport ? { kind: "GITHUB_PR_COMMENT", ...prTransport } : { kind: "LOCAL_RESULT_FILE" } };
};
const expectedAuditContexts = passKinds.map((passKind) => buildManualAuditContext(manualAuditInput(passKind)));
const statusTransport = authoritativeRun && repoFullName ? { repoFullName, headSha: candidateSha } : null;
const statusCreatorLogin = statusTransport ? fetchAuthenticatedGitHubLogin() : null;
if (statusTransport) {
  const durable = collectDurableGitHubHoldResults(fetchCommitStatuses(statusTransport), expectedAuditContexts, { trustedCreatorLogin: statusCreatorLogin });
  const priorHold = passKinds.map((passKind) => durable.get(passKind)).find((result) => result && resultBlocksMerge(result));
  if (priorHold) {
    const logPath = join(auditRoot, `durable-result-${priorHold.passKind.toLowerCase()}-hold.log`);
    writeFileSync(logPath, githubManualResultEvidence(priorHold));
    logPaths.push(logPath);
    passResults.push({ ...priorHold, logPath });
  }
}

let githubManualResults = new Map();
if (prCommentMode && !passResults.some(resultBlocksMerge)) {
  const expectedContexts = expectedAuditContexts;
  githubManualResults = pollGitHubManualAuditResults({
    prTransport,
    expectedContexts,
    manualReviewerLogin,
    timeoutMs: prPollSeconds > 0 ? prPollSeconds * 1000 : 0,
  });
  const available = [...githubManualResults.values()];
  const hasHold = available.some(resultBlocksMerge);
  if (!hasHold && githubManualResults.size < passKinds.length) manualAudit = materializeManualHandoff("MANUAL_AUDIT_RESULTS_PENDING_ON_PR");
}

if (reviewerMode === "MANUAL" && manualResults.size === 0 && !prCommentMode) manualAudit = materializeManualHandoff("MANUAL_AUDIT_REQUESTED");

if (prCommentMode) {
  const hold = passKinds.map((passKind) => githubManualResults.get(passKind)).find((result) => result && resultBlocksMerge(result));
  if (hold) {
    const logPath = join(auditRoot, `manual-pr-result-${hold.passKind.toLowerCase()}-hold.log`);
    writeFileSync(logPath, githubManualResultEvidence(hold));
    logPaths.push(logPath);
    const { body, ...result } = hold;
    passResults.push({ ...result, logPath });
  }
}

for (const [index, passKind] of passKinds.entries()) {
  if (manualAudit || passResults.some(resultBlocksMerge)) break;
  const githubResult = githubManualResults.get(passKind);
  if (githubResult) {
    const logPath = join(auditRoot, `manual-pr-result-${index + 1}-${passKind.toLowerCase()}.log`);
    writeFileSync(logPath, githubManualResultEvidence(githubResult));
    logPaths.push(logPath);
    const { body, ...result } = githubResult;
    passResults.push({ ...result, logPath });
    if (resultBlocksMerge(result)) break;
    continue;
  }

  if (prCommentMode && !githubResult) {
    manualAudit = materializeManualHandoff("MANUAL_AUDIT_RESULTS_PENDING_ON_PR");
    break;
  }

  const manualResultPath = manualResults.get(passKind);
  if (manualResultPath) {
    const output = readFileSync(manualResultPath, "utf8");
    const expected = {
      repoName, featureCode: feature.featureCode, featureId: feature.featureId, candidateSha, mainSha, mergeBaseSha, authoritySha, risk, passKind, sourcePatchId, entryFingerprint,
    };
    const result = parseManualAuditResult(output, expected);
    const copiedResultPath = join(auditRoot, `manual-result-${index + 1}-${passKind.toLowerCase()}.log`);
    writeFileSync(copiedResultPath, output);
    logPaths.push(copiedResultPath);
    passResults.push({ passKind, reviewer: "MANUAL_EXTERNAL", ...result, logPath: copiedResultPath });
    if (resultBlocksMerge(result)) break;
    continue;
  }

  if (reviewerMode === "MANUAL") {
    manualAudit = materializeManualHandoff("MANUAL_AUDIT_REQUESTED");
    break;
  }

  const prompt = buildAuditPrompt(auditInput(passKind));
  const invocation = runCanonicalCodexReview({
    reviewerDir,
    candidateDir,
    authorityDir,
    evidenceDir,
    prompt,
    codexVersion,
    codexModel,
    timeoutMs,
    outputLastMessagePath: join(auditRoot, `pass-${index + 1}-${passKind.toLowerCase()}-final.txt`),
  });
  const logPath = join(auditRoot, `pass-${index + 1}-${passKind.toLowerCase()}.log`);
  writeFileSync(logPath, invocation.output);
  logPaths.push(logPath);
  if (invocation.status !== 0) {
    const failureKind = classifyCodexExecutionFailure(invocation.output);
    if (["CODEX_QUOTA_EXHAUSTED", "CODEX_AUTH_UNAVAILABLE", "CODEX_AUTOMATED_ADAPTER_UNSUPPORTED", "CODEX_AUTOMATED_ADAPTER_UNAVAILABLE"].includes(failureKind)) {
      manualAudit = materializeManualHandoff(failureKind);
      break;
    }
    fail(`Codex ${passKind} pass failed to execute; inspect ${logPath}`);
  }
  if (!invocation.reviewerOutput?.trim()) fail(`Codex ${passKind} pass produced no isolated final reviewer message; inspect ${logPath}`);
  const result = parseAuditResult(invocation.reviewerOutput, { candidateSha, mainSha, mergeBaseSha, passKind, risk });
  const recordedResult = { passKind, reviewer: "CODEX", ...result, logPath };
  passResults.push(recordedResult);
  if (resultBlocksMerge(result) && statusTransport) {
    const expected = expectedAuditContexts.find((context) => context.passKind === passKind);
    const statuses = persistDurableHoldAnchors({ prTransport: statusTransport, expectedContexts: [expected], holdResults: new Map([[passKind, recordedResult]]), statuses: fetchCommitStatuses(statusTransport) });
    if (!collectDurableGitHubHoldResults(statuses, [expected], { trustedCreatorLogin: statusCreatorLogin }).has(passKind)) fail(`Accepted ${passKind} HOLD was not durably anchored`);
  }
  if (resultBlocksMerge(result)) break;
}

const syntheticUntampered = workingTreeEqualsCommit(candidateDir, candidateSha);
const syntheticStatusAfter = git(candidateDir, ["status", "--porcelain"]);
const syntheticStatusStable = syntheticStatusAfter === syntheticStatusBefore;
const syntheticPatchAfter = git(candidateDir, ["diff", "--binary"]);
const syntheticPatchIdAfter = patchId(syntheticPatchAfter, candidateDir);
const syntheticPatchStable = syntheticPatchIdAfter === sourcePatchId;
const authorityUntampered = sameHashMaps(authorityHashesBefore, hashTree(authorityDir));
const evidenceUntampered = sameHashMaps(evidenceHashesBefore, hashTree(evidenceDir));
const reviewerInstructionsUntampered = readFileSync(reviewerInstructionsPath).equals(reviewerInstructionsBefore);
const reviewerWorkspaceCleanAfter = !git(reviewerDir, ["status", "--porcelain"]);
const targetHeadAfter = git(worktree, ["rev-parse", "HEAD"]);
const targetCleanAfter = !git(worktree, ["status", "--porcelain"]);
const remoteMainAfter = args.offline ? remoteMainStart : lsRemote(worktree, "refs/heads/main");
const remoteHeadAfter = branch === "DETACHED" || args.offline ? remoteHeadStart : lsRemote(worktree, `refs/heads/${branch}`);
const authorityMainAfter = args.offline ? authorityMainStart : lsRemote(coreRoot, "refs/heads/main");
const coreRunnerHeadAfter = git(coreRoot, ["rev-parse", "HEAD"]);
const coreRunnerCleanAfter = !git(coreRoot, ["status", "--porcelain"]);
const coreRepoFullNameAfter = parseGitHubRepoFullName(git(coreRoot, ["remote", "get-url", "origin"], { optional: true }));
const entryGateAfter = runEntryGate({ featureCode: feature.featureCode, projectCode, worktree, offline: Boolean(args.offline) });
const entryAfterFailures = validatePreMainEntrySnapshot(entryGateAfter, entryExpected);
const entrySnapshotAfter = normalizePreMainEntrySnapshot(entryGateAfter);
const entryFingerprintAfter = fingerprint(entrySnapshotAfter);
const prTransportAfter = authoritativeRun ? resolvePullRequestTransport({ repoFullName, branch, candidateSha, mainSha }) : prTransport;
const ciEvidenceAfter = authoritativeRun ? fetchExactHeadCiEvidence({ repoFullName, candidateSha, mainSha, prTransport: prTransportAfter, workflowPath: canonicalCiWorkflowPath }) : null;

const staleReasons = [];
if (manualResults.size > 0) staleReasons.push("UNAUTHENTICATED_MANUAL_RESULT_TRANSPORT");
for (const failure of entryAfterFailures) staleReasons.push(`ENTRY_GATE_INVALID_AFTER_AUDIT:${failure}`);
if (entryFingerprintAfter !== entryFingerprint) staleReasons.push("ENTRY_GATE_CHANGED_DURING_AUDIT");
if (!syntheticUntampered || !syntheticStatusStable || !syntheticPatchStable) staleReasons.push("AUDIT_WORKSPACE_MUTATED");
if (!authorityUntampered) staleReasons.push("AUTHORITY_MIRROR_MUTATED");
if (!evidenceUntampered) staleReasons.push("UNTRUSTED_EVIDENCE_MUTATED");
if (!reviewerInstructionsUntampered || !reviewerWorkspaceCleanAfter) staleReasons.push("REVIEWER_INSTRUCTION_WORKSPACE_MUTATED");
if (authoritativeRun && (coreRepoFullNameAfter !== CANONICAL_CORE_REPO || coreRunnerHeadAfter !== authoritySha || !coreRunnerCleanAfter)) staleReasons.push("CORE_AUDIT_RUNNER_TRUST_ROOT_CHANGED");
if (!targetCleanAfter || targetHeadAfter !== candidateSha) staleReasons.push("TARGET_WORKTREE_CHANGED");
if (!args.offline && remoteMainAfter !== remoteMainStart) staleReasons.push("TARGET_MAIN_MOVED_DURING_AUDIT");
if (!args.offline && remoteHeadAfter !== candidateSha) staleReasons.push("REMOTE_CANDIDATE_HEAD_MOVED_DURING_AUDIT");
if (authoritativeRun && (!prTransportAfter || prTransportAfter.prNumber !== prTransport?.prNumber)) staleReasons.push("PR_CONTEXT_MOVED_DURING_AUDIT");
if (!args.offline && isCanonicalMainRef(authorityRef) && authorityMainAfter !== authorityMainStart) staleReasons.push("CORE_AUTHORITY_MAIN_MOVED_DURING_AUDIT");
if (authoritativeRun && !ciEvidenceAfter?.ok) staleReasons.push(`EXACT_HEAD_CI_NOT_GREEN_AFTER_AUDIT:${ciEvidenceAfter?.reason ?? "UNRESOLVED"}`);

const auditHold = Boolean(manualAudit?.required) || passResults.some(resultBlocksMerge);
const auditContextTrusted = authoritativeRun
  && ciEvidenceStart?.ok === true
  && ciEvidenceAfter?.ok === true
  && manualResults.size === 0
  && coreRepoFullName === CANONICAL_CORE_REPO
  && coreRunnerClean
  && coreRunnerHead === authoritySha
  && remoteHeadStart === candidateSha
  && remoteMainStart === mainSha
  && authorityMainStart === authoritySha;
const verdict = !auditHold && staleReasons.length === 0 && auditContextTrusted ? "PASS" : "HOLD";
const mergeDisposition = verdict;
const auditState = manualAudit?.required ? "MANUAL_AUDIT_REQUIRED" : "COMPLETED";
const discoveryAttestation = buildDiscoveryAttestation({
  candidateSha,
  discoveryRoundId,
  requiredPassKinds: passKinds,
  passResults,
  auditState,
  auditContextTrusted,
  verdict,
});
const externalReportPath = args.report ? resolve(args.report) : null;
if (externalReportPath && reportOutputTargetsProtectedPath(externalReportPath, [worktree, coreRoot, auditRoot])) fail("--report must not target the candidate, canonical Core, or audit workspace");
const reportPath = join(auditRoot, "audit-report.json");
const report = {
  verdict,
  mergeDisposition,
  auditState,
  ...discoveryAttestation,
  auditContextTrusted,
  mergeAuthority: "NOT_GRANTED_BY_AUDIT",
  featureCode: feature.featureCode,
  featureId: feature.featureId,
  projectCode,
  repoName,
  branch,
  candidateSha,
  mainSha,
  mergeBaseSha,
  authoritySha,
  orchestratorTrust: {
    expectedRepoFullName: CANONICAL_CORE_REPO,
    actualRepoFullName: coreRepoFullName,
    actualRepoFullNameAfter: coreRepoFullNameAfter,
    runnerHeadSha: coreRunnerHead,
    runnerHeadShaAfter: coreRunnerHeadAfter,
    runnerClean: coreRunnerClean,
    runnerCleanAfter: coreRunnerCleanAfter,
    pinnedToAuthority: coreRunnerHead === authoritySha,
  },
  risk,
  inferredRisk,
  reviewerProtocol: { kind: "INDEPENDENT_PRE_MAIN", mode: reviewerMode, automatedAdapter: automatedReviewerAdapter },
  exactHeadCi: { start: ciEvidenceStart, after: ciEvidenceAfter },
  passResults,
  manualAudit,
  prTransport,
  entryGate: { projectCode, start: entrySnapshotStart, startFingerprint: entryFingerprint, after: entrySnapshotAfter, afterFingerprint: entryFingerprintAfter, afterFailures: entryAfterFailures },
  candidateProof: {
    workingTreeEqualsTarget: syntheticUntampered,
    sourcePatchId,
    syntheticPatchId,
    syntheticPatchIdAfter,
    syntheticPatchStable,
    syntheticStatusStable,
  },
  tamperProof: {
    authorityUntampered,
    evidenceUntampered,
    reviewerInstructionsUntampered,
    reviewerWorkspaceCleanAfter,
    targetCleanAfter,
    targetHeadAfter,
  },
  drift: {
    remoteMainStart,
    remoteMainAfter,
    remoteHeadStart,
    remoteHeadAfter,
    authorityMainStart,
    authorityMainAfter,
    staleReasons,
  },
  auditRoot,
  reportPath,
  logPaths,
};

const reportJson = `${JSON.stringify(report, null, 2)}\n`;
writeFileSync(reportPath, reportJson);
if (externalReportPath) {
  writeFileSync(externalReportPath, reportJson);
  if (git(worktree, ["status", "--porcelain"]) || git(coreRoot, ["status", "--porcelain"])) fail("--report mutated a protected source worktree");
}
print(report, args.json);
process.exit(manualAudit?.required ? 3 : verdict === "PASS" ? 0 : 2);

function reportOutputTargetsProtectedPath(outputPath, protectedRoots) {
  const targets = [resolve(outputPath)];
  const parent = dirname(resolve(outputPath));
  if (existsSync(parent)) targets.push(join(realpathSync(parent), basename(outputPath)));
  if (existsSync(outputPath)) targets.push(realpathSync(outputPath));
  return targets.some((target) => protectedRoots.some((root) => pathWithin(root, target)));
}

function pathWithin(root, target) {
  const rel = relative(resolve(root), resolve(target));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !/^\.\.[\/]/.test(rel));
}

function runEntryGate({ featureCode, projectCode, worktree, offline }) {
  const parts = [join(coreRoot, "scripts", "delivery-entry.mjs"), "--feature", featureCode, "--project", projectCode, "--worktree", worktree, "--json"];
  if (offline) parts.push("--offline");
  const result = spawnSync(process.execPath, parts, { encoding: "utf8", timeout: 120_000, maxBuffer: 16 * 1024 * 1024, env: EVIDENCE_PROCESS_ENV });
  if (result.error || result.status !== 0) fail(`Exact PLT-ENTRY execution failed: ${result.stderr || result.error?.message || "unknown error"}`);
  try { return JSON.parse(result.stdout); } catch (error) { fail(`Exact PLT-ENTRY output is not JSON: ${error.message}`); }
}

function fingerprint(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function collectAuthorityPaths(feature) {
  return [...new Set([
    feature.specPath,
    feature.handoffPath,
    ...(feature.supplementalPaths ?? []),
    ...(feature.foundationReviewEvidence ?? []),
    "docs/founder-delivery-entry-contract.md",
    "docs/platform-foundations.md",
    "AGENTS.md",
  ].filter(Boolean))];
}

function resolveFeature(features, explicit) {
  if (!explicit) return null;
  const normalized = explicit.toUpperCase();
  return features.find((feature) => feature.featureCode === normalized || feature.featureId === explicit) ?? null;
}

function workingTreeEqualsCommit(root, commit) {
  const result = spawnSync("git", ["-C", root, "diff", "--quiet", commit, "--", "."], { encoding: "utf8", env: EVIDENCE_PROCESS_ENV });
  return result.status === 0;
}

function patchId(patch, cwd) {
  if (!patch.trim()) return null;
  const result = spawnSync("git", ["patch-id", "--stable"], { cwd, input: patch, encoding: "utf8", env: EVIDENCE_PROCESS_ENV });
  if (result.status !== 0) fail(`git patch-id failed: ${result.stderr || "unknown error"}`);
  return result.stdout.trim().split(/\s+/)[0] ?? null;
}

function hashTree(root) {
  const result = new Map();
  for (const path of walkFiles(root)) {
    const relative = path.slice(root.length + 1).replaceAll("\\", "/");
    const hash = createHash("sha256").update(readFileSync(path)).digest("hex");
    result.set(relative, hash);
  }
  return result;
}

function walkFiles(root) {
  const result = [];
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if (statSync(path).isDirectory()) result.push(...walkFiles(path));
    else result.push(path);
  }
  return result;
}

function sameHashMaps(left, right) {
  if (left.size !== right.size) return false;
  for (const [key, value] of left) if (right.get(key) !== value) return false;
  return true;
}

function lsRemote(root, ref) {
  const output = git(root, ["ls-remote", "origin", ref], { optional: true });
  const sha = output?.split(/\s+/)[0] ?? null;
  return /^[0-9a-f]{40}$/.test(sha ?? "") ? sha : null;
}

function git(root, parts, { optional = false } = {}) {
  try {
    return execFileSync("git", ["-C", root, ...parts], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024, env: EVIDENCE_PROCESS_ENV }).trim();
  } catch (error) {
    if (optional) return null;
    const detail = error?.stderr?.toString()?.trim() || error.message;
    fail(`git ${parts.join(" ")} failed in ${root}: ${detail}`);
  }
}

function runGit(parts) {
  try {
    execFileSync("git", parts, { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024, env: EVIDENCE_PROCESS_ENV });
  } catch (error) {
    fail(`git ${parts.join(" ")} failed: ${error?.stderr?.toString()?.trim() || error.message}`);
  }
}

function splitLines(value) {
  return String(value || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function chunk(values, size) {
  const result = [];
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size));
  return result;
}

function maxRisk(inferred, requested) {
  if (!requested) return inferred;
  const rank = new Map(AUDIT_RISKS.map((value, index) => [value, index]));
  return rank.get(requested) > rank.get(inferred) ? requested : inferred;
}

function fetchExactHeadCiEvidence({ repoFullName, candidateSha, mainSha, prTransport, workflowPath }) {
  if (!repoFullName) return { ok: false, reason: "TARGET_REPOSITORY_UNRESOLVED", run: null };
  if (!prTransport?.prNumber || !workflowPath) return { ok: false, reason: "EXACT_HEAD_CI_PROVENANCE_UNRESOLVED", run: null };
  const workflowFile = basename(workflowPath);
  const workflowResult = spawnSync("gh", ["api", `repos/${repoFullName}/actions/workflows/${encodeURIComponent(workflowFile)}`], { encoding: "utf8", timeout: 60_000, maxBuffer: 8 * 1024 * 1024, env: GITHUB_EVIDENCE_PROCESS_ENV });
  if (workflowResult.error || workflowResult.status !== 0) return { ok: false, reason: "CANONICAL_CI_WORKFLOW_QUERY_FAILED", run: null };
  let workflow;
  try { workflow = JSON.parse(workflowResult.stdout); } catch { return { ok: false, reason: "CANONICAL_CI_WORKFLOW_RESPONSE_INVALID", run: null }; }
  if (!Number.isInteger(workflow?.id) || workflow.path !== workflowPath || workflow.state !== "active") return { ok: false, reason: "CANONICAL_CI_WORKFLOW_MISMATCH", run: null };
  const endpoint = `repos/${repoFullName}/actions/workflows/${workflow.id}/runs?head_sha=${encodeURIComponent(candidateSha)}&event=pull_request&per_page=100`;
  const result = spawnSync("gh", ["api", endpoint], { encoding: "utf8", timeout: 60_000, maxBuffer: 16 * 1024 * 1024, env: GITHUB_EVIDENCE_PROCESS_ENV });
  if (result.error || result.status !== 0) return { ok: false, reason: "EXACT_HEAD_CI_QUERY_FAILED", run: null };
  let payload;
  try { payload = JSON.parse(result.stdout); } catch { return { ok: false, reason: "EXACT_HEAD_CI_RESPONSE_INVALID", run: null }; }
  const selected = selectExactHeadCiRun(payload?.workflow_runs ?? [], { repoFullName, candidateSha, mainSha, prNumber: prTransport.prNumber, workflowId: workflow.id, workflowPath });
  return selected.ok ? { ok: true, reason: null, workflow: { id: workflow.id, path: workflow.path, name: workflow.name ?? null }, run: { id: selected.run.id, runNumber: selected.run.run_number, status: selected.run.status, conclusion: selected.run.conclusion, headSha: selected.run.head_sha, name: selected.run.name, path: selected.run.path, workflowId: selected.run.workflow_id, htmlUrl: selected.run.html_url ?? null } } : selected;
}

function resolvePullRequestTransport({ repoFullName, branch, candidateSha, mainSha }) {
  const result = spawnSync("gh", ["pr", "view", branch, "--repo", repoFullName, "--json", "number,url,state,headRefName,headRefOid,baseRefName,author,commits"], { encoding: "utf8", timeout: 30_000, maxBuffer: 8 * 1024 * 1024, env: GITHUB_EVIDENCE_PROCESS_ENV });
  if (result.error || result.status !== 0) return null;
  let pr;
  try { pr = JSON.parse(result.stdout); } catch { return null; }
  if (pr.state !== "OPEN" || pr.headRefName !== branch || pr.headRefOid !== candidateSha || pr.baseRefName !== "main" || !Number.isInteger(pr.number)) return null;
  const apiResult = spawnSync("gh", ["api", `repos/${repoFullName}/pulls/${pr.number}`], { encoding: "utf8", timeout: 30_000, maxBuffer: 8 * 1024 * 1024, env: GITHUB_EVIDENCE_PROCESS_ENV });
  if (apiResult.error || apiResult.status !== 0) return null;
  let apiPr;
  try { apiPr = JSON.parse(apiResult.stdout); } catch { return null; }
  if (apiPr?.state !== "open" || apiPr?.head?.sha !== candidateSha || apiPr?.head?.ref !== branch || apiPr?.base?.ref !== "main" || apiPr?.base?.sha !== mainSha) return null;
  const { candidateAuthorLogins, unresolvedCandidateAuthorCount } = summarizeCandidateAuthorIdentities(pr.commits ?? []);
  return { repoFullName, prNumber: pr.number, prUrl: pr.url, headSha: apiPr.head.sha, baseSha: apiPr.base.sha, prAuthorLogin: pr.author?.login ?? null, candidateAuthorLogins, unresolvedCandidateAuthorCount };
}

function githubManualResultEvidence(result) {
  if (typeof result?.body === "string" && result.body.trim()) return result.body;
  return `${DURABLE_HOLD_STATUS_MARKER}\n${JSON.stringify(result, null, 2)}\n`;
}

function fetchPullRequestComments(prTransport) {
  const endpoint = `repos/${prTransport.repoFullName}/issues/${prTransport.prNumber}/comments`;
  const result = spawnSync("gh", ["api", endpoint, "--paginate", "--slurp"], { encoding: "utf8", timeout: 60_000, maxBuffer: 32 * 1024 * 1024, env: GITHUB_EVIDENCE_PROCESS_ENV });
  if (result.error || result.status !== 0) fail(`Failed to fetch PR audit comments: ${result.stderr || result.error?.message || "unknown error"}`);
  try { return JSON.parse(result.stdout).flat(); } catch (error) { fail(`PR audit comments are not valid JSON: ${error.message}`); }
}

function fetchAuthenticatedGitHubLogin() {
  const result = spawnSync("gh", ["api", "user", "--jq", ".login"], { encoding: "utf8", timeout: 30_000, maxBuffer: 1024 * 1024, env: GITHUB_EVIDENCE_PROCESS_ENV });
  if (result.error || result.status !== 0) fail(`Failed to resolve authenticated GitHub status creator: ${result.stderr || result.error?.message || "unknown error"}`);
  const login = String(result.stdout || "").trim();
  if (!login) fail("Authenticated GitHub status creator login is empty");
  return login;
}

function fetchCommitStatuses(prTransport) {
  const endpoint = `repos/${prTransport.repoFullName}/commits/${prTransport.headSha}/statuses`;
  const result = spawnSync("gh", ["api", endpoint, "--paginate", "--slurp"], { encoding: "utf8", timeout: 60_000, maxBuffer: 32 * 1024 * 1024, env: GITHUB_EVIDENCE_PROCESS_ENV });
  if (result.error || result.status !== 0) fail(`Failed to fetch durable PRE-MAIN HOLD statuses: ${result.stderr || result.error?.message || "unknown error"}`);
  try { return JSON.parse(result.stdout).flat(); } catch (error) { fail(`Commit statuses are not valid JSON: ${error.message}`); }
}

function persistDurableHoldAnchors({ prTransport, expectedContexts, holdResults, statuses }) {
  const currentStatuses = [...(statuses ?? [])];
  for (const result of holdResults.values()) {
    if (!resultBlocksMerge(result)) continue;
    const expected = expectedContexts.find((context) => context.passKind === result.passKind);
    if (!expected) fail(`Accepted HOLD has no expected audit context for ${result.passKind}`);
    const anchor = buildDurableHoldStatus(expected, result);
    const alreadyAnchored = currentStatuses.some((status) => String(status?.context ?? "") === anchor.context
      && ["failure", "error"].includes(String(status?.state ?? "").toLowerCase())
      && String(status?.description ?? "").startsWith(DURABLE_HOLD_STATUS_MARKER));
    if (alreadyAnchored) continue;
    const endpoint = `repos/${prTransport.repoFullName}/statuses/${prTransport.headSha}`;
    const payload = { state: anchor.state, context: anchor.context, description: anchor.description };
    if (anchor.target_url) payload.target_url = anchor.target_url;
    const created = spawnSync("gh", ["api", "-X", "POST", endpoint, "--input", "-"], {
      input: JSON.stringify(payload), encoding: "utf8", timeout: 60_000, maxBuffer: 8 * 1024 * 1024, env: GITHUB_EVIDENCE_PROCESS_ENV,
    });
    if (created.error || created.status !== 0) fail(`Failed to persist accepted PRE-MAIN HOLD durably: ${created.stderr || created.error?.message || "unknown error"}`);
    try { currentStatuses.unshift(JSON.parse(created.stdout)); } catch (error) { fail(`Created durable HOLD status is not valid JSON: ${error.message}`); }
  }
  return currentStatuses;
}

function pollGitHubManualAuditResults({ prTransport, expectedContexts, manualReviewerLogin, timeoutMs }) {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  let results = new Map();
  do {
    const commentResults = collectGitHubManualAuditResults(fetchPullRequestComments(prTransport), expectedContexts, { reviewerLogin: manualReviewerLogin, prAuthorLogin: prTransport.prAuthorLogin, candidateAuthorLogins: prTransport.candidateAuthorLogins, unresolvedCandidateAuthorCount: prTransport.unresolvedCandidateAuthorCount });
    let statuses = fetchCommitStatuses(prTransport);
    statuses = persistDurableHoldAnchors({ prTransport, expectedContexts, holdResults: commentResults, statuses });
    const durableHolds = collectDurableGitHubHoldResults(statuses, expectedContexts, { trustedCreatorLogin: fetchAuthenticatedGitHubLogin() });
    results = mergeGitHubManualAuditResults(commentResults, durableHolds);
    const values = [...results.values()];
    if (values.some(resultBlocksMerge) || results.size === expectedContexts.length) return results;
    if (Date.now() >= deadline) return results;
    sleepSync(Math.min(5000, Math.max(250, deadline - Date.now())));
  } while (true);
}

function sleepSync(ms) {
  if (ms <= 0) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function print(value, json) {
  if (json) console.log(JSON.stringify(value, null, 2));
  else {
    console.log("PINO INDEPENDENT PRE-MAIN AUDIT");
    console.log(`Verdict: ${value.verdict ?? "PLAN"}`);
    if (value.auditState) console.log(`Audit state: ${value.auditState}`);
    console.log(`Feature: ${value.featureCode} (${value.featureId})`);
    console.log(`Candidate: ${value.candidateSha}`);
    console.log(`Risk: ${value.risk}`);
    if (value.passKinds) console.log(`Passes: ${value.passKinds.join(" -> ")}`);
    if (value.passResults) for (const result of value.passResults) console.log(`${result.passKind}: ${result.verdict} P0=${result.p0} P1=${result.p1} — ${result.summary}`);
    if (value.drift?.staleReasons?.length) console.log(`STALE: ${value.drift.staleReasons.join(", ")}`);
    if (value.manualAudit?.required) {
      console.log(`Manual audit required: ${value.manualAudit.reason}`);
      for (const item of value.manualAudit.promptPaths) console.log(`Manual ${item.passKind} prompt: ${item.promptPath}`);
    }
    if (value.auditRoot) console.log(`Evidence: ${value.auditRoot}`);
    if (value.reportPath) console.log(`Audit report: ${value.reportPath}`);
  }
}

function parseManualResultSpecs(entries, passKinds) {
  const result = new Map();
  for (const entry of entries) {
    const separator = entry.indexOf("=");
    if (separator <= 0 || separator === entry.length - 1) fail("--manual-result must use PASS_KIND=/path/to/result.txt");
    const passKind = entry.slice(0, separator).trim().toUpperCase();
    const rawPath = entry.slice(separator + 1).trim();
    if (!passKinds.includes(passKind)) fail(`Manual result pass ${passKind} is not required for this audit risk`);
    if (result.has(passKind)) fail(`Duplicate manual result for ${passKind}`);
    const source = resolve(rawPath);
    if (!existsSync(source) || !statSync(source).isFile()) fail(`Manual audit result does not exist: ${source}`);
    result.set(passKind, source);
  }
  return result;
}

function parseArgs(argv) {
  const parsed = { evidence: [], manualResults: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    const next = () => {
      const result = argv[++index];
      if (!result) fail(`${value} requires a value`);
      return result;
    };
    if (value === "--feature") parsed.feature = next();
    else if (value === "--execution-authority") parsed.executionAuthority = next();
    else if (value === "--manual-result") parsed.manualResults.push(next());
    else if (value === "--manual-reviewer") parsed.manualReviewer = next();
    else if (value === "--worktree") parsed.worktree = next();
    else if (value === "--project") parsed.project = next();
    else if (value === "--head") parsed.head = next();
    else if (value === "--base") parsed.base = next();
    else if (value === "--authority-ref") parsed.authorityRef = next();
    else if (value === "--risk") parsed.risk = next();
    else if (value === "--reviewer") parsed.reviewer = next();
    else if (value === "--model") parsed.model = next();
    else if (value === "--codex-version") parsed.codexVersion = next();
    else if (value === "--timeout-ms") parsed.timeoutMs = next();
    else if (value === "--evidence") parsed.evidence.push(next());
    else if (value === "--report") parsed.report = next();
    else if (value === "--manual") parsed.manual = true;
    else if (value === "--from-pr-comments") parsed.fromPrComments = true;
    else if (value === "--poll-pr-comments") parsed.pollPrComments = next();
    else if (value === "--allow-unpushed") parsed.allowUnpushed = true;
    else if (value === "--offline") parsed.offline = true;
    else if (value === "--no-fetch") parsed.noFetch = true;
    else if (value === "--plan") parsed.plan = true;
    else if (value === "--json") parsed.json = true;
    else fail(`Unknown argument '${value}'`);
  }
  return parsed;
}

function buildEvidenceProcessEnv(source, { githubAuth = false } = {}) {
  const allowed = ["SystemRoot", "WINDIR", "COMSPEC", "TEMP", "TMP", "USERPROFILE", "HOME", "PATH", "PATHEXT", "APPDATA", "LOCALAPPDATA"];
  const env = {};
  for (const key of allowed) if (source[key] != null) env[key] = source[key];
  if (githubAuth && source.GH_TOKEN != null) env.GH_TOKEN = source.GH_TOKEN;
  if (githubAuth && source.GITHUB_TOKEN != null) env.GITHUB_TOKEN = source.GITHUB_TOKEN;
  return env;
}

function fail(message) {
  console.error(`PRE-MAIN AUDIT ERROR: ${message}`);
  process.exit(1);
}
