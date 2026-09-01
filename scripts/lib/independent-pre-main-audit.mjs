const CRITICAL_PATH_PATTERNS = [
  /^migrations\//i,
  /(^|\/)(auth|authentication|access-control|permission|permissions|policy)(\/|\.|-)/i,
  /(^|\/)(billing|payment|payments|finance|release|production)(\/|\.|-)/i,
  /(migration|schema|destructive|privilege|authorization)/i,
];

const ELEVATED_PATH_PATTERNS = [
  /(^|\/)(media|storage|r2|d1|transaction|transport|api|routes?)(\/|\.|-)/i,
  /(idempot|concurr|state-machine|lifecycle|persistence|atomic)/i,
];

export const AUDIT_RISKS = Object.freeze(["STANDARD", "ELEVATED", "CRITICAL"]);

export function isCanonicalMainRef(value) {
  if (value === undefined || value === null || String(value).trim() === "") return true;
  return ["main", "origin/main", "refs/heads/main"].includes(String(value).trim());
}

export function resolveCodexLauncher({ platform, nodeExecPath, npxCliPath }) {
  if (platform === "win32") {
    if (!nodeExecPath || !npxCliPath) throw new Error("Windows Codex audit requires direct node + npx-cli.js launcher paths");
    return { executable: nodeExecPath, prefixArgs: [npxCliPath] };
  }
  return { executable: "npx", prefixArgs: [] };
}

export function validateAuditStartSnapshot(input) {
  if (input.offline) return [];
  const failures = [];
  if (!input.remoteMainSha) failures.push("TARGET_MAIN_UNRESOLVED");
  if (isCanonicalMainRef(input.baseRef) && input.remoteMainSha && input.mainSha !== input.remoteMainSha) failures.push("TARGET_MAIN_SNAPSHOT_MISMATCH");
  if (!input.allowUnpushed && input.remoteHeadSha !== input.candidateSha) failures.push("REMOTE_CANDIDATE_NOT_LOCKED");
  if (isCanonicalMainRef(input.authorityRef)) {
    if (!input.authorityMainSha) failures.push("CORE_AUTHORITY_MAIN_UNRESOLVED");
    else if (input.authoritySha !== input.authorityMainSha) failures.push("CORE_AUTHORITY_SNAPSHOT_MISMATCH");
  }
  return failures;
}

export function inferAuditRisk(paths = []) {
  const normalized = paths.map((path) => String(path).replaceAll("\\", "/"));
  if (normalized.some((path) => CRITICAL_PATH_PATTERNS.some((pattern) => pattern.test(path)))) return "CRITICAL";
  if (normalized.some((path) => ELEVATED_PATH_PATTERNS.some((pattern) => pattern.test(path)))) return "ELEVATED";
  return "STANDARD";
}

export function passKindsForRisk(risk) {
  const normalized = String(risk || "").toUpperCase();
  if (!AUDIT_RISKS.includes(normalized)) throw new Error(`Unknown audit risk '${risk}'`);
  if (normalized === "CRITICAL") return ["CONTRACT", "ADVERSARIAL", "UNGUIDED"];
  if (normalized === "ELEVATED") return ["CONTRACT", "ADVERSARIAL"];
  return ["CONTRACT"];
}

export function parseAuditResult(text) {
  const matches = [...String(text).matchAll(/AUDIT_RESULT_JSON:\s*(\{[^\r\n]+\})/g)];
  if (matches.length === 0) throw new Error("Codex audit did not emit AUDIT_RESULT_JSON");
  let parsed;
  try {
    parsed = JSON.parse(matches.at(-1)[1]);
  } catch (error) {
    throw new Error(`Invalid AUDIT_RESULT_JSON: ${error.message}`);
  }
  if (!["PASS", "HOLD"].includes(parsed.verdict)) throw new Error("Audit verdict must be PASS or HOLD");
  for (const key of ["p0", "p1"]) {
    if (!Number.isInteger(parsed[key]) || parsed[key] < 0) throw new Error(`Audit ${key} must be a non-negative integer`);
  }
  if (parsed.verdict === "PASS" && (parsed.p0 > 0 || parsed.p1 > 0)) {
    throw new Error("PASS cannot contain unresolved P0/P1 findings");
  }
  if (typeof parsed.summary !== "string" || parsed.summary.trim() === "") {
    throw new Error("Audit result summary is required");
  }
  return parsed;
}

export function buildAuditPrompt(input) {
  const authority = input.authorityPaths.map((path) => `- ${path}`).join("\n");
  const evidence = input.evidencePaths.length
    ? input.evidencePaths.map((path) => `- ${path}`).join("\n")
    : "- none";

  return `Independent PRE-MAIN audit. You are the reviewer, not the implementer.

Candidate proof supplied by the orchestrator:
- repository: ${input.repoName}
- feature: ${input.featureCode} (${input.featureId})
- candidate SHA: ${input.candidateSha}
- current canonical main at audit start: ${input.mainSha}
- PR merge-base: ${input.mergeBaseSha}
- audit risk: ${input.risk}
- pass: ${input.passKind}

This is a synthetic exact-diff review workspace. HEAD intentionally points at the merge-base while the working tree is byte-equivalent to candidate SHA ${input.candidateSha}. Do not report that intentional synthetic HEAD as stale. The orchestrator verifies equivalence before and after your process.

Canonical authority is mirrored read-only under:
${authority}

Independent reproduction/disproof evidence supplied from an earlier loop:
${evidence}

Audit the actual diff and relevant source. Do not trust PR descriptions, builder summaries, or green CI as proof. CI answers whether automated checks pass; your job is to find unresolved P0/P1 security, correctness, or approved-spec/handoff drift that CI may miss. Do not modify files. Do not use MCP, web search, or remote service state as audit authority. Avoid broad test runs; use source inspection and only narrow read-only commands when they materially prove a finding.

${passInstruction(input.passKind)}

A Codex finding is a candidate, not automatically confirmed truth. State the smallest reproducible or source-level proof needed for each P0/P1. Findings must cite file/line or exact contract boundary where possible.

End with exactly one machine-readable line and nothing after it:
AUDIT_RESULT_JSON: {"verdict":"PASS|HOLD","p0":0,"p1":0,"summary":"short summary"}

PASS is allowed only when no unresolved P0/P1 remains in this pass. HOLD whenever at least one unresolved P0/P1 candidate remains.`;
}

function passInstruction(passKind) {
  if (passKind === "ADVERSARIAL") {
    return "Adversarial pass: actively search for failure paths in authorization, trust boundaries, stale writes, idempotency, concurrency, transactions, persistence, media, lifecycle, and fail-open behavior relevant to this diff. Ignore style/nits/P2+ unless they expose P0/P1 impact.";
  }
  if (passKind === "UNGUIDED") {
    return "Unguided pass: review the diff as a skeptical senior code reviewer. Do not limit yourself to the supplied checklist; independently identify any P0/P1 security, correctness, or contract issue that the other passes could miss.";
  }
  return "Contract pass: compare approved spec/handoff and platform foundations against code, migrations/config, and test coverage. Verify scope/non-goals, authority, lifecycle, mutation safety, audit/provenance, policy/config separation, errors/observability, and load-bearing failure paths.";
}
