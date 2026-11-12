// PAP-1892 / PNR-AVATAR-CRUD — offline negative admission tests; no Cloudflare calls.
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { validateExactNicknameDelta } from "./pap1892-avatar-staging-exactone-permission.ts";

const src = readFileSync(new URL("./pap1892-avatar-staging-exactone-permission.ts", import.meta.url), "utf8");
const workflow = readFileSync(new URL("../.github/workflows/pap1892-avatar-staging-exactone-permission.yml", import.meta.url), "utf8");
const nickname = "pinoria.self.nickname.manage";
const student = "student.intake.create_center";
const baseline = ["a.one", "pinoria.self.create", "z.last"];
const source = [...baseline, nickname, student];

test("only Avatar Nickname identity can be inserted, while paused Student remains missing", () => {
  assert.deepEqual(validateExactNicknameDelta(source, baseline), [nickname]);
  assert.deepEqual(validateExactNicknameDelta([...source].reverse(), [...baseline].reverse()), [nickname]);
  assert.equal(new Set(source).size, source.length);
});

test("fail closed on replay, extra missing, missing source key, unknown persisted key and duplicates", () => {
  assert.throws(() => validateExactNicknameDelta(source, [...baseline, nickname]), /UNEXPECTED_MISSING_SET/);
  assert.throws(() => validateExactNicknameDelta(source, [...baseline, student]), /UNEXPECTED_MISSING_SET/);
  assert.throws(() => validateExactNicknameDelta([...source, "bad.extra"], baseline), /UNEXPECTED_MISSING_SET/);
  assert.throws(() => validateExactNicknameDelta(source.filter(k => k !== student), baseline), /REQUIRED_SOURCE_KEYS_MISSING/);
  assert.throws(() => validateExactNicknameDelta(source, [...baseline, "unknown.persisted"]), /UNKNOWN_PERSISTED_KEY/);
  assert.throws(() => validateExactNicknameDelta([...source, nickname], baseline), /SOURCE_DUPLICATE/);
  assert.throws(() => validateExactNicknameDelta(source, [...baseline, baseline[0]]), /PERSISTED_DUPLICATE/);
});

test("code-owned writer uses only exact-one INSERT + guarded atomic revision and audit", () => {
  assert.match(src, /const REQUIRED_MISSING = Object\.freeze/);
  assert.match(src, /pinoria\.self\.nickname\.manage/);
  assert.match(src, /student\.intake\.create_center/);
  assert.match(src, /INSERT INTO access_permissions/);
  assert.match(src, /INSERT INTO access_permission_registry_revisions/);
  assert.match(src, /new AuditRepository\(db\)\.prepareAppend/);
  assert.match(src, /new D1AtomicWriter\(db\)\.commit\(\[insert, revisionInsert, audit\]\)/);
  assert.match(src, /PAP1892_STAGING_PERMISSION_ADMISSION/);
  assert.match(src, /PINO_TARGET_ENV === "staging"/);
  assert.match(src, /roleGrantsUnchanged: true/);
  assert.match(src, /STUDENT_KEY_CHANGED/);
  assert.doesNotMatch(src, /ensurePermissionRegistry\s*\(/);
  assert.doesNotMatch(src, /DELETE FROM access_|UPDATE access_roles|INSERT INTO access_role_permissions|INSERT INTO access_role_assignments/i);
  assert.doesNotMatch(src, /node:child_process|spawn\(|execSync\(/);
});

test("workflow is manual, actor+immutable SHA gated, verified CI/CD and Staging-only secret", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /workflow_call:/);
  assert.match(workflow, /pino-core-staging-worker-mutation/);
  assert.match(workflow, /test "\$GITHUB_ACTOR" = "vmtct"/);
  assert.match(workflow, /test "\$GITHUB_REF" = "refs\/heads\/main"/);
  assert.match(workflow, /RECONCILE_PAP1892_STAGING_EXACT_ONE_NICKNAME_IDENTITY_ONLY/);
  assert.match(workflow, /candidate-staging-deploy\.yml/);
  assert.match(workflow, /head_sha=\$CORE_SHA/);
  assert.match(workflow, /status=="completed" and \.conclusion=="success"/);
  assert.match(workflow, /CLOUDFLARE_D1_STAGING_WRITE_TOKEN/);
  assert.match(workflow, /PINO_TARGET_ENV: staging/);
  assert.doesNotMatch(workflow, /wrangler deploy|--env production|CLOUDFLARE_D1_PRODUCTION/);
});
