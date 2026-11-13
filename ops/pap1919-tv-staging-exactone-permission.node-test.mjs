// PAP-1919 / PAP-650 PNR-TV — offline testing-only exact-one Staging D1 admission guards.
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { validateExactTvDelta } from "./pap1919-tv-staging-exactone-permission.ts";

const src = readFileSync(new URL("./pap1919-tv-staging-exactone-permission.ts", import.meta.url), "utf8");
const workflow = readFileSync(new URL("../.github/workflows/pap1919-tv-staging-exactone-permission.yml", import.meta.url), "utf8");
const avatar = "pinoria.self.nickname.manage";
const student = "student.intake.create_center";
const parent = "identity.parent.center_membership.edit";
const tv = "pinoria.tv.published.view";
const baseline = ["a.one", avatar, student, "pinoria.self.create", "z.last"];
const source = [...baseline, parent, tv];

test("admit exactly TV identity despite separate pending Parent identity, preserving Student/Avatar", () => {
  assert.deepEqual(validateExactTvDelta(source, baseline), [tv]);
  assert.deepEqual(validateExactTvDelta([...source].reverse(), [...baseline].reverse()), [tv]);
});

test("fail closed on replay, Parent admission race, extra missing, extra persisted or duplicate keys", () => {
  assert.throws(() => validateExactTvDelta(source, [...baseline, tv]), /UNEXPECTED_MISSING_SET/);
  assert.throws(() => validateExactTvDelta(source, [...baseline, parent]), /UNEXPECTED_MISSING_SET/);
  assert.throws(() => validateExactTvDelta(source, baseline.filter(k => k !== avatar)), /UNEXPECTED_MISSING_SET/);
  assert.throws(() => validateExactTvDelta(source, baseline.filter(k => k !== student)), /UNEXPECTED_MISSING_SET/);
  assert.throws(() => validateExactTvDelta(source, baseline.filter(k => k !== "a.one")), /UNEXPECTED_MISSING_SET/);
  assert.throws(() => validateExactTvDelta(source.filter(k => k !== avatar), baseline.filter(k => k !== avatar)), /REQUIRED_SOURCE_KEYS_MISSING/);
  assert.throws(() => validateExactTvDelta(source.filter(k => k !== student), baseline.filter(k => k !== student)), /REQUIRED_SOURCE_KEYS_MISSING/);
  assert.throws(() => validateExactTvDelta(source.filter(k => k !== tv), baseline), /REQUIRED_SOURCE_KEYS_MISSING/);
  assert.throws(() => validateExactTvDelta(source.filter(k => k !== parent), baseline), /REQUIRED_SOURCE_KEYS_MISSING/);
  assert.throws(() => validateExactTvDelta(source, [...baseline, "unexpected.persisted"]), /UNKNOWN_PERSISTED_KEY/);
  assert.throws(() => validateExactTvDelta([...source, tv], baseline), /SOURCE_DUPLICATE/);
  assert.throws(() => validateExactTvDelta(source, [...baseline, baseline[0]]), /PERSISTED_DUPLICATE/);
});

test("atomic one-key TV INSERT, intermediate revision, audit; Parent remains absent and no grants", () => {
  assert.match(src, /const REQUIRED_MISSING = Object\.freeze\(\[PARENT_PENDING_KEY, TV_KEY\]\.sort\(\)\)/);
  assert.match(src, /sourceKeys\.length === 170/);
  assert.match(src, /before\.length === 168/);
  assert.match(src, /permissionRegistryRevision\(PERMISSION_REGISTRY\.filter\(p => p\.key !== PARENT_PENDING_KEY\)\)/);
  assert.match(src, /INSERT INTO access_permissions/);
  assert.match(src, /NOT EXISTS \(SELECT 1 FROM access_permissions WHERE permission_key = \?\)/);
  assert.match(src, /INSERT INTO access_permission_registry_revisions/);
  assert.match(src, /new AuditRepository\(db\)\.prepareAppend/);
  assert.match(src, /new D1AtomicWriter\(db\)\.commit\(\[insert, revisionInsert, audit\]\)/);
  assert.match(src, /!after\.includes\(PARENT_PENDING_KEY\)/);
  assert.match(src, /PAP1919_STAGING_PERMISSION_ADMISSION/);
  assert.match(src, /PINO_TARGET_ENV === "staging"/);
  assert.match(src, /roleGrantsUnchanged: true/);
  assert.match(src, /tvPermissionAdded: true, parentPermissionStillPending: true/);
  assert.doesNotMatch(src, /ensurePermissionRegistry\s*\(/);
  assert.doesNotMatch(src, /DELETE FROM access_|UPDATE access_roles|INSERT INTO access_role_permissions|INSERT INTO access_role_assignments/i);
  assert.doesNotMatch(src, /node:child_process|spawn\(|execSync\(/);
});

test("workflow manual Founder actor, exact Main CI/CD recheck, shared lock, Staging-only token", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /workflow_call:/);
  assert.match(workflow, /pino-core-staging-worker-mutation/);
  assert.match(workflow, /test "\$GITHUB_ACTOR" = "vmtct"/);
  assert.match(workflow, /test "\$GITHUB_REF" = "refs\/heads\/main"/);
  assert.match(workflow, /RECONCILE_PAP1919_STAGING_EXACT_ONE_TV_PUBLISHED_VIEW_IDENTITY_ONLY/);
  assert.match(workflow, /candidate-staging-deploy\.yml/);
  assert.match(workflow, /head_sha=\$CORE_SHA/);
  assert.match(workflow, /status=="completed" and \.conclusion=="success"/);
  assert.match(workflow, /CLOUDFLARE_D1_STAGING_WRITE_TOKEN/);
  assert.match(workflow, /api\.cloudflare\.com\/client\/v4\/accounts/);
  assert.match(workflow, /CLOUDFLARE_API_TOKEN/);
  assert.match(workflow, /Verify live Cloudflare Staging deployment SHA and unchanged Worker security settings/);
  assert.match(workflow, /if type == "object" then \.deployments else \. end/);
  assert.match(workflow, /\(\.versions \| length\) == 1 and \.versions\[0\]\.percentage == 100/);
  assert.match(workflow, /\/settings/);
  assert.match(workflow, /PINO_TARGET_ENV: staging/);
  assert.doesNotMatch(workflow, /wrangler deploy|--env production|CLOUDFLARE_D1_PRODUCTION/);
});
