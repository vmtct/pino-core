import { createHash } from "node:crypto";

export const PRODUCTION_SECRET_WORKER = "pino-core";
export const PRODUCTION_SECRET_ENVIRONMENT = "production";
export const PRODUCTION_SECRET_TITLE = "[GPT] Production runtime secret bootstrap";
export const PRODUCTION_SECRET_CONFIRM = "CONFIRM: SET_PRODUCTION_RUNTIME_SECRETS";
export const PRODUCTION_SECRET_WORKFLOW_PATH = ".github/workflows/production-runtime-secret-bootstrap.yml";
export const REQUIRED_PRODUCTION_SECRETS = Object.freeze([
  "PARENT_PIN_PEPPER",
  "STAFF_PIN_PEPPER",
  "STAFF_PASSWORD_PEPPER",
  "PINO_BOOTSTRAP_FOUNDER_EMAIL",
  "PINO_BOOTSTRAP_FOUNDER_PASSWORD",
  "STAFF_REGISTRATION_PII_KEY",
  "PRACTICE_PUBLICATION_HMAC_KEY_V1",
  "PANCAKE_WEBHOOK_TOKEN_V1",
]);

export function sourceMirrorName(target) {
  assertTarget(target);
  return `PINO_PRODUCTION_SOURCE_${target}`;
}
export function custodyRefName(target) {
  assertTarget(target);
  return `CUSTODY_REF_${target}`;
}
export function operationHash(coreSha, issueNumber) {
  const sha = normalizeSha(coreSha);
  const issue = positiveInteger(issueNumber, "issueNumber");
  return createHash("sha256").update(`v1\n${sha}\n${issue}\n${PRODUCTION_SECRET_WORKER}\n${PRODUCTION_SECRET_ENVIRONMENT}`, "utf8").digest("hex");
}
export function terminalContext(hash) {
  const h = normalizeHash(hash);
  return boundedAsciiContext(`pino/psb/v1/${h}/t`, 78);
}
export function stepContext(hash, ordinal) {
  const h = normalizeHash(hash);
  if (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > 99) throw new Error("INVALID_STEP_ORDINAL");
  return boundedAsciiContext(`pino/psb/v1/${h}/s/${String(ordinal).padStart(2, "0")}`, 81);
}
export function parseBootstrapIssue(issue, currentSha) {
  if (!issue || issue.repositoryFullName !== "vmtct/pino-core") throw new Error("INVALID_REPOSITORY");
  if (issue.authorLogin !== "vmtct") throw new Error("INVALID_ACTOR");
  if (issue.title !== PRODUCTION_SECRET_TITLE) throw new Error("INVALID_TITLE");
  const body = String(issue.body ?? "");
  const sha = singleMatch(body, /^CORE_SHA:\s*([0-9a-fA-F]{40})\s*$/gm, "CORE_SHA").toLowerCase();
  if (sha !== normalizeSha(currentSha)) throw new Error("STALE_CORE_SHA");
  if (countExactLine(body, PRODUCTION_SECRET_CONFIRM) !== 1) throw new Error("INVALID_CONFIRMATION");
  const custody = {};
  for (const target of REQUIRED_PRODUCTION_SECRETS) {
    const values = matches(body, new RegExp(`^${escapeRegExp(custodyRefName(target))}:\\s*(\\S(?:.*\\S)?)\\s*$`, "gm"));
    if (values.length > 1) throw new Error(`DUPLICATE_CUSTODY_REF_${target}`);
    if (values.length === 1) custody[target] = values[0];
  }
  return { coreSha: sha, custody };
}
export function validateMissingSecretInputs({ missingNames, custody, sourcePresence }) {
  const missing = new Set(missingNames ?? []);
  for (const name of missing) assertTarget(name);
  for (const target of missing) {
    if (!custody?.[target]) throw new Error(`MISSING_CUSTODY_REF_${target}`);
    if (!sourcePresence?.[target]) throw new Error(`MISSING_SOURCE_MIRROR_${target}`);
  }
  return true;
}
export function requireAllSecretNames(presentNames) {
  const present = new Set(presentNames ?? []);
  const missing = REQUIRED_PRODUCTION_SECRETS.filter((name) => !present.has(name));
  if (missing.length) throw new Error(`MISSING_REQUIRED_PRODUCTION_SECRETS:${missing.join(",")}`);
  return true;
}
export function requireAllSecretBindings(bindings) {
  const rows = Array.isArray(bindings) ? bindings : [];
  for (const target of REQUIRED_PRODUCTION_SECRETS) {
    const matches = rows.filter((binding) => binding?.name === target);
    if (matches.length !== 1) throw new Error(`INVALID_PRODUCTION_SECRET_BINDING_COUNT:${target}:${matches.length}`);
    if (matches[0]?.type !== "secret_text") throw new Error(`INVALID_PRODUCTION_SECRET_BINDING_TYPE:${target}:${String(matches[0]?.type ?? "missing")}`);
  }
  return true;
}
export function exactBotEvidenceCount(comments, body) {
  return (comments ?? []).filter((comment) => comment?.user?.login === "github-actions[bot]" && comment?.body === body).length;
}
export function custodyRefsHash(missingNames, custody) {
  const missing = new Set(missingNames ?? []);
  for (const name of missing) assertTarget(name);
  const material = [];
  for (const target of REQUIRED_PRODUCTION_SECRETS) {
    if (!missing.has(target)) continue;
    const ref = String(custody?.[target] ?? "").trim();
    if (!ref || /\s/.test(ref)) throw new Error(`INVALID_CUSTODY_REF_${target}`);
    material.push(`${target}=${ref}`);
  }
  return createHash("sha256").update(material.length ? `${material.join("\n")}\n` : "", "utf8").digest("hex");
}
export function custodyMaterialHash(missingNames, custody, attestations) {
  const missing = new Set(missingNames ?? []);
  for (const name of missing) assertTarget(name);
  const material = [];
  for (const target of REQUIRED_PRODUCTION_SECRETS) {
    if (!missing.has(target)) continue;
    const ref = String(custody?.[target] ?? "").trim();
    if (!ref || /\s/.test(ref)) throw new Error(`INVALID_CUSTODY_REF_${target}`);
    const attestation = String(attestations?.[target] ?? "").trim().toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(attestation)) throw new Error(`INVALID_CUSTODY_ATTESTATION_${target}`);
    material.push(`${target}=${ref}|${attestation}`);
  }
  return createHash("sha256").update(material.length ? `${material.join("\n")}\n` : "", "utf8").digest("hex");
}
export function validateReleaseBootstrapReference({ releaseBody, bootstrapIssue, currentSha }) {
  const body = String(releaseBody ?? "");
  const prefixCount = body.split(/\r?\n/).filter((line) => /^PRODUCTION_SECRET_BOOTSTRAP_ISSUE:/.test(line)).length;
  if (prefixCount !== 1) throw new Error("INVALID_PRODUCTION_SECRET_BOOTSTRAP_ISSUE");
  const ref = singleMatch(body, /^PRODUCTION_SECRET_BOOTSTRAP_ISSUE:\s*([1-9][0-9]*)\s*$/gm, "PRODUCTION_SECRET_BOOTSTRAP_ISSUE");
  const issueNumber = positiveInteger(Number(ref), "bootstrapIssueNumber");
  if (Number(bootstrapIssue?.number) !== issueNumber) throw new Error("BOOTSTRAP_ISSUE_NUMBER_MISMATCH");
  const parsed = parseBootstrapIssue(bootstrapIssue, currentSha);
  return { issueNumber, coreSha: parsed.coreSha, operationHash: operationHash(parsed.coreSha, issueNumber), custody: parsed.custody };
}
export function newestExactContext(statuses, context) {
  const exact = (statuses ?? []).filter((status) => status?.context === context);
  if (!exact.length) throw new Error("MISSING_TERMINAL_STATUS");
  return exact.toSorted((a, b) => statusTime(b) - statusTime(a) || Number(b.id ?? 0) - Number(a.id ?? 0))[0];
}
export function validateTrustedTerminalPass({ status, run, workflow, coreSha, operationHash: hash, issueNumber, issueComments }) {
  const context = terminalContext(hash);
  if (!status || status.context !== context || status.state !== "success") throw new Error("TERMINAL_STATUS_NOT_PASS");
  if (status.creator?.login !== "github-actions[bot]" || status.creator?.type !== "Bot") throw new Error("UNTRUSTED_STATUS_CREATOR");
  const expectedUrl = `https://github.com/vmtct/pino-core/actions/runs/${run?.id}`;
  if (status.target_url !== expectedUrl) throw new Error("INVALID_STATUS_TARGET_URL");
  if (run?.repository?.full_name !== "vmtct/pino-core" || run?.event !== "issues") throw new Error("INVALID_BOOTSTRAP_RUN");
  if (String(run?.head_sha ?? "").toLowerCase() !== normalizeSha(coreSha)) throw new Error("BOOTSTRAP_RUN_SHA_MISMATCH");
  if (run?.status !== "completed" || run?.conclusion !== "success") throw new Error("BOOTSTRAP_RUN_NOT_SUCCESS");
  if (run?.actor?.login !== "vmtct" || run?.triggering_actor?.login !== "vmtct") throw new Error("INVALID_BOOTSTRAP_RUN_ACTOR");
  if (Number(run?.workflow_id) !== Number(workflow?.id) || workflow?.path !== PRODUCTION_SECRET_WORKFLOW_PATH) throw new Error("INVALID_BOOTSTRAP_WORKFLOW");
  const marker = [
    "PRODUCTION_RUNTIME_SECRET_BOOTSTRAP: PASS",
    `Core source: ${normalizeSha(coreSha)}`,
    `Bootstrap issue: ${positiveInteger(issueNumber, "issueNumber")}`,
    `Workflow run: ${run.id}`,
    `Operation hash: ${normalizeHash(hash)}`,
    `Worker: ${PRODUCTION_SECRET_WORKER}`,
    `Environment: ${PRODUCTION_SECRET_ENVIRONMENT}`,
  ];
  const matching = (issueComments ?? []).some((comment) => marker.every((part) => String(comment?.body ?? "").includes(part)));
  if (!matching) throw new Error("MISSING_BOOTSTRAP_PASS_EVIDENCE");
  return true;
}
export function normalizeVersionIds(versions) {
  const ids = (versions ?? []).map((item) => typeof item === "string" ? item : item?.id).filter(Boolean);
  if (ids.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new Error("INVALID_WORKER_VERSION_ID");
  const unique = [...new Set(ids)].sort();
  if (unique.length !== ids.length) throw new Error("DUPLICATE_WORKER_VERSION_ID");
  return unique;
}
export function versionInventoryHash(versions) {
  return createHash("sha256").update(`${normalizeVersionIds(versions).join("\n")}\n`, "utf8").digest("hex");
}
export function diffVersionInventory(before, after) {
  const a = new Set(normalizeVersionIds(before)), b = new Set(normalizeVersionIds(after));
  return { added: [...b].filter((id) => !a.has(id)).sort(), removed: [...a].filter((id) => !b.has(id)).sort() };
}
export function normalizeRecentVersionWindow(versions) {
  const ids = (versions ?? []).map((item) => typeof item === "string" ? item : item?.id).filter(Boolean);
  if (ids.length > 10) throw new Error(`RECENT_WORKER_VERSION_WINDOW_TOO_LARGE:${ids.length}`);
  if (ids.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new Error("INVALID_WORKER_VERSION_ID");
  if (new Set(ids).size !== ids.length) throw new Error("DUPLICATE_WORKER_VERSION_ID");
  return ids.map((id) => id.toLowerCase());
}
export function advanceRecentVersionWindow(versions, newVersionId) {
  const current = normalizeRecentVersionWindow(versions);
  const [next] = normalizeRecentVersionWindow([newVersionId]);
  if (current.includes(next)) throw new Error(`WORKER_VERSION_ALREADY_PRESENT:${next}`);
  return [...current, next].slice(-10);
}
export function classifyPendingStepRecovery({ expectedVersions, currentVersions, hasPendingStep }) {
  const expected = normalizeRecentVersionWindow(expectedVersions);
  const current = normalizeRecentVersionWindow(currentVersions);
  if (expected.length === current.length && expected.every((id, index) => id === current[index])) {
    return { action: hasPendingStep ? "RETRY_WRITE" : "CONTINUE", versionId: null, expectedWindow: expected };
  }
  const added = current.filter((id) => !expected.includes(id));
  if (added.length !== 1) throw new Error(`AMBIGUOUS_RECENT_WORKER_VERSION_DRIFT:${added.join(",")}`);
  const expectedAfter = advanceRecentVersionWindow(expected, added[0]);
  if (expectedAfter.length !== current.length || expectedAfter.some((id, index) => id !== current[index])) {
    throw new Error("INVALID_RECENT_WORKER_VERSION_WINDOW_TRANSITION");
  }
  if (!hasPendingStep) throw new Error(`OUT_OF_BAND_WORKER_VERSION_DRIFT:${added[0]}`);
  return { action: "RECOVER_WRITTEN_VERSION", versionId: added[0], expectedWindow: expectedAfter };
}
export function validateCanonicalStatusContext(context, expectedLength) {
  const value = String(context ?? "");
  if (!Number.isInteger(expectedLength) || expectedLength < 1 || expectedLength > 100) throw new Error("INVALID_EXPECTED_STATUS_CONTEXT_LENGTH");
  if (!/^[\x20-\x7E]+$/.test(value)) throw new Error("INVALID_STATUS_CONTEXT_ASCII");
  if (value.length !== expectedLength || value.length > 100) throw new Error(`INVALID_STATUS_CONTEXT_LENGTH:${value.length}`);
  return true;
}
export function requireTrustedTerminalPromotion(args) {
  const context = terminalContext(args.operationHash);
  const status = newestExactContext(args.statuses, context);
  validateTrustedTerminalPass({
    status, run: args.run, workflow: args.workflow, coreSha: args.coreSha, operationHash: args.operationHash,
    issueNumber: args.issueNumber, issueComments: args.issueComments,
  });
  return status;
}
export function secretStepTag(hash, ordinal) {
  const h = normalizeHash(hash); if (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > 99) throw new Error("INVALID_STEP_ORDINAL");
  return `psb-${h.slice(0,12)}-s${String(ordinal).padStart(2,"0")}`;
}
export function secretStepMessage(hash, ordinal, target) {
  assertTarget(target); return `Production secret bootstrap ${normalizeHash(hash)} step ${String(ordinal).padStart(2,"0")} ${target}`;
}
export function parseStepSuccessDescription(description, target) {
  assertTarget(target); const match = String(description ?? "").match(new RegExp(`^SUCCESS ${escapeRegExp(target)} ([0-9a-f-]{36})$`, "i"));
  if (!match) throw new Error("INVALID_STEP_SUCCESS_DESCRIPTION"); return match[1].toLowerCase();
}
export function assertSoleStatusesWriter(workflows) {
  const writers = (workflows ?? []).filter((item) => item.statusesWrite === true).map((item) => item.path);
  if (writers.length !== 1 || writers[0] !== PRODUCTION_SECRET_WORKFLOW_PATH) throw new Error(`INVALID_STATUSES_WRITERS:${writers.join(",")}`);
  return true;
}

function assertTarget(target) { if (!REQUIRED_PRODUCTION_SECRETS.includes(target)) throw new Error(`UNKNOWN_PRODUCTION_SECRET:${target}`); }
function normalizeSha(value) { const v=String(value??"").trim().toLowerCase(); if(!/^[0-9a-f]{40}$/.test(v)) throw new Error("INVALID_CORE_SHA"); return v; }
function normalizeHash(value) { const v=String(value??"").trim().toLowerCase(); if(!/^[0-9a-f]{64}$/.test(v)) throw new Error("INVALID_OPERATION_HASH"); return v; }
function positiveInteger(value,label) { if(!Number.isSafeInteger(value)||value<=0) throw new Error(`INVALID_${label.toUpperCase()}`); return value; }
function countExactLine(body,line) { return body.split(/\r?\n/).filter((item)=>item.trim()===line).length; }
function singleMatch(body,re,label) { const found=matches(body,re); if(found.length!==1) throw new Error(`INVALID_${label}`); return found[0]; }
function matches(body,re) { return [...String(body).matchAll(re)].map((match)=>match[1]); }
function escapeRegExp(value) { return value.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"); }
function boundedAsciiContext(value, expected) { if(!/^[\x20-\x7E]+$/.test(value)||value.length!==expected||value.length>100) throw new Error("INVALID_STATUS_CONTEXT"); return value; }
function statusTime(status) { const t=Date.parse(status?.updated_at ?? status?.created_at ?? 0); return Number.isFinite(t)?t:0; }
