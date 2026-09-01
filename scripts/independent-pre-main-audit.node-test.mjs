import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildAuditPrompt,
  inferAuditRisk,
  parseAuditResult,
  passKindsForRisk,
  resolveCodexLauncher,
  validateAuditStartSnapshot,
} from "./lib/independent-pre-main-audit.mjs";

test("risk inference keeps ordinary feature work single-pass", () => {
  assert.equal(inferAuditRisk(["app/bo/practice/page.tsx", "lib/practice/types.ts"]), "STANDARD");
  assert.deepEqual(passKindsForRisk("STANDARD"), ["CONTRACT"]);
});

test("risk inference escalates media and persistence boundaries", () => {
  assert.equal(inferAuditRisk(["src/transport/bo/practice-media.ts"]), "ELEVATED");
  assert.deepEqual(passKindsForRisk("ELEVATED"), ["CONTRACT", "ADVERSARIAL"]);
});

test("risk inference makes migrations and authorization critical", () => {
  assert.equal(inferAuditRisk(["migrations/0061_practice.sql"]), "CRITICAL");
  assert.equal(inferAuditRisk(["src/modules/access-control/domain/permissions.ts"]), "CRITICAL");
  assert.deepEqual(passKindsForRisk("CRITICAL"), ["CONTRACT", "ADVERSARIAL", "UNGUIDED"]);
});

test("audit result parser accepts a clean PASS", () => {
  const result = parseAuditResult('notes\nAUDIT_RESULT_JSON: {"verdict":"PASS","p0":0,"p1":0,"summary":"clean"}\n');
  assert.deepEqual(result, { verdict: "PASS", p0: 0, p1: 0, summary: "clean" });
});

test("audit result parser fails closed on malformed or contradictory output", () => {
  assert.throws(() => parseAuditResult("no marker"), /did not emit/);
  assert.throws(
    () => parseAuditResult('AUDIT_RESULT_JSON: {"verdict":"PASS","p0":0,"p1":1,"summary":"bad"}'),
    /PASS cannot contain/,
  );
});

test("audit prompt explains synthetic exact-diff semantics and machine verdict", () => {
  const prompt = buildAuditPrompt({
    repoName: "pino-team-os",
    featureCode: "PSP-PIANO",
    featureId: "piano-practice",
    candidateSha: "a".repeat(40),
    mainSha: "b".repeat(40),
    mergeBaseSha: "c".repeat(40),
    risk: "ELEVATED",
    passKind: "ADVERSARIAL",
    authorityPaths: ["C:/audit/authority/spec.md"],
    evidencePaths: [],
  });
  assert.match(prompt, /synthetic exact-diff review workspace/i);
  assert.match(prompt, /Do not report that intentional synthetic HEAD as stale/i);
  assert.match(prompt, /Adversarial pass:/);
  assert.match(prompt, /AUDIT_RESULT_JSON/);
  assert.match(prompt, /Do not use MCP, web search, or remote service state as audit authority/);
});


test("start snapshot fails closed when canonical remote evidence is missing or mismatched", () => {
  const base = { offline: false, allowUnpushed: false, baseRef: undefined, mainSha: "a".repeat(40), remoteMainSha: "a".repeat(40), candidateSha: "b".repeat(40), remoteHeadSha: "b".repeat(40), authorityRef: "origin/main", authoritySha: "c".repeat(40), authorityMainSha: "c".repeat(40) };
  assert.deepEqual(validateAuditStartSnapshot(base), []);
  assert.deepEqual(validateAuditStartSnapshot({ ...base, remoteMainSha: null }), ["TARGET_MAIN_UNRESOLVED"]);
  assert.deepEqual(validateAuditStartSnapshot({ ...base, remoteMainSha: "d".repeat(40) }), ["TARGET_MAIN_SNAPSHOT_MISMATCH"]);
  assert.deepEqual(validateAuditStartSnapshot({ ...base, remoteHeadSha: "d".repeat(40) }), ["REMOTE_CANDIDATE_NOT_LOCKED"]);
  assert.deepEqual(validateAuditStartSnapshot({ ...base, authorityMainSha: null }), ["CORE_AUTHORITY_MAIN_UNRESOLVED"]);
  assert.deepEqual(validateAuditStartSnapshot({ ...base, authorityMainSha: "d".repeat(40) }), ["CORE_AUTHORITY_SNAPSHOT_MISMATCH"]);
});


test("custom Codex review relies on synthetic exact-diff scope rather than mutually-exclusive scope flags", () => {
  const source = readFileSync(new URL("./independent-pre-main-audit.mjs", import.meta.url), "utf8");
  assert.match(source, /"review",\s*"-"/);
  assert.doesNotMatch(source, /"review",\s*"--uncommitted"/);
});

test("Codex launcher avoids Windows .cmd shell execution", () => {
  assert.deepEqual(resolveCodexLauncher({ platform: "win32", nodeExecPath: "C:/node/node.exe", npxCliPath: "C:/node/node_modules/npm/bin/npx-cli.js" }), { executable: "C:/node/node.exe", prefixArgs: ["C:/node/node_modules/npm/bin/npx-cli.js"] });
  assert.deepEqual(resolveCodexLauncher({ platform: "linux", nodeExecPath: "/usr/bin/node", npxCliPath: null }), { executable: "npx", prefixArgs: [] });
  assert.throws(() => resolveCodexLauncher({ platform: "win32", nodeExecPath: "C:/node/node.exe", npxCliPath: null }), /requires direct node/);
});
