// PAP-1768 / SCH-PARENTS-GUARDIANS — negative admission tests (offline, no Cloudflare access).
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { validateExactParentDelta } from "./pap1768-parent-staging-exactone-permission.ts";
const src = readFileSync(new URL("./pap1768-parent-staging-exactone-permission.ts", import.meta.url), "utf8");
const workflow = readFileSync(new URL("../.github/workflows/pap1768-parent-staging-exactone-permission.yml", import.meta.url), "utf8");
const avatar = "pinoria.self.nickname.manage", student = "student.intake.create_center", parent = "identity.parent.center_membership.edit";
const baseline = ["a.one", avatar, student, "pinoria.self.create", "z.last"];
const source = [...baseline, parent];

test("only Parent identity is admitted and already registered Student and Avatar are preserved", () => {
  assert.deepEqual(validateExactParentDelta(source, baseline), [parent]);
  assert.deepEqual(validateExactParentDelta([...source].reverse(), [...baseline].reverse()), [parent]);
});

test("fail closed on replay, Student or Avatar missing, extra missing, source change, unexpected persisted or duplicates", () => {
  assert.throws(() => validateExactParentDelta(source, [...baseline, parent]), /UNEXPECTED_MISSING_SET/);
  assert.throws(() => validateExactParentDelta(source, baseline.filter(k => k !== avatar)), /UNEXPECTED_MISSING_SET/);
  assert.throws(() => validateExactParentDelta(source, baseline.filter(k => k !== student)), /UNEXPECTED_MISSING_SET/);
  assert.throws(() => validateExactParentDelta(source, baseline.filter(k => k !== "a.one")), /UNEXPECTED_MISSING_SET/);
  assert.throws(() => validateExactParentDelta(source.filter(k => k !== avatar), baseline.filter(k => k !== avatar)), /REQUIRED_SOURCE_KEYS_MISSING/);
  assert.throws(() => validateExactParentDelta(source.filter(k => k !== student), baseline.filter(k => k !== student)), /REQUIRED_SOURCE_KEYS_MISSING/);
  assert.throws(() => validateExactParentDelta(source.filter(k => k !== parent), baseline), /REQUIRED_SOURCE_KEYS_MISSING/);
  assert.throws(() => validateExactParentDelta(source, [...baseline, "unexpected.persisted"]), /UNKNOWN_PERSISTED_KEY/);
  assert.throws(() => validateExactParentDelta([...source, student], baseline), /SOURCE_DUPLICATE/);
  assert.throws(() => validateExactParentDelta(source, [...baseline, baseline[0]]), /PERSISTED_DUPLICATE/);
});

test("one atomic Parent INSERT plus final complete registry revision and audit; no role grants", () => {
  assert.match(src, /const REQUIRED_MISSING = Object\.freeze\(\[PARENT_KEY\]\)/);
  assert.match(src, /student\.intake\.create_center/);
  assert.match(src, /pinoria\.self\.nickname\.manage/);
  assert.match(src, /INSERT INTO access_permissions/);
  assert.match(src, /EXISTS \(SELECT 1 FROM access_permissions WHERE permission_key = \?\)/);
  assert.match(src, /INSERT INTO access_permission_registry_revisions/);
  assert.match(src, /permissionRegistryRevision\(PERMISSION_REGISTRY\)/);
  assert.match(src, /new AuditRepository\(db\)\.prepareAppend/);
  assert.match(src, /new D1AtomicWriter\(db\)\.commit\(\[insert, revisionInsert, audit\]\)/);
  assert.match(src, /PAP1768_STAGING_PERMISSION_ADMISSION/);
  assert.match(src, /PINO_TARGET_ENV === "staging"/);
  assert.match(src, /roleGrantsUnchanged: true/);
  assert.match(src, /AVATAR_KEY_MISSING/);
  assert.match(src, /STUDENT_KEY_MISSING/);
  assert.doesNotMatch(src, /ensurePermissionRegistry\s*\(/);
  assert.doesNotMatch(src, /DELETE FROM access_|UPDATE access_roles|INSERT INTO access_role_permissions|INSERT INTO access_role_assignments/i);
  assert.doesNotMatch(src, /node:child_process|spawn\(|execSync\(/);
});

test("workflow manual Founder actor, exact Main CI/CD, shared lock and Staging-only token", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /workflow_call:/);
  assert.match(workflow, /pino-core-staging-worker-mutation/);
  assert.match(workflow, /test "\$GITHUB_ACTOR" = "vmtct"/);
  assert.match(workflow, /test "\$GITHUB_REF" = "refs\/heads\/main"/);
  assert.match(workflow, /RECONCILE_PAP1768_STAGING_EXACT_ONE_PARENT_CENTER_MEMBERSHIP_IDENTITY_ONLY/);
  assert.match(workflow, /candidate-staging-deploy\.yml/);
  assert.match(workflow, /head_sha=\$CORE_SHA/);
  assert.match(workflow, /status=="completed" and \.conclusion=="success"/);
  assert.match(workflow, /CLOUDFLARE_D1_STAGING_WRITE_TOKEN/);
  assert.match(workflow, /PINO_TARGET_ENV: staging/);
  assert.doesNotMatch(workflow, /wrangler deploy|--env production|CLOUDFLARE_D1_PRODUCTION/);
});
