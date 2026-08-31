import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, "scripts/verify-pr-feature-metadata.mjs");

function run(body, createdAt = null) {
  return spawnSync(process.execPath, [script], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GITHUB_EVENT_NAME: "pull_request", PINO_PR_BODY: body, ...(createdAt ? { PINO_PR_CREATED_AT: createdAt } : {}) },
  });
}

test("accepts canonical material feature metadata before Project-Code cutover", () => {
  const result = run("Feature-Code: PNR-WISH\nFeature-Id: pinoria-wish-management\nFeature-Domain: PINORIA\nEntry-Class: EXISTING_GOVERNED_FEATURE\n", "2026-08-31T02:00:00Z");
  assert.equal(result.status, 0, result.stderr);
});

test("requires Project-Code for new material PRs after cutover", () => {
  const result = run("Feature-Code: PNR-WISH\nFeature-Id: pinoria-wish-management\nFeature-Domain: PINORIA\nEntry-Class: EXISTING_GOVERNED_FEATURE\n", "2026-08-31T02:16:00Z");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /requires Project-Code/);
});
test("accepts a valid Project-Code after cutover", () => {
  const result = run("Feature-Code: PSP-HOME\nFeature-Id: piner-home-scene\nFeature-Domain: PINER_SPACE\nProject-Code: PRJ-PSP\nEntry-Class: EXISTING_GOVERNED_FEATURE\n", "2026-08-31T02:16:00Z");
  assert.equal(result.status, 0, result.stderr);
});

test("rejects unknown Project-Code", () => {
  const result = run("Feature-Code: PSP-HOME\nFeature-Id: piner-home-scene\nFeature-Domain: PINER_SPACE\nProject-Code: PRJ-NOT-REAL\nEntry-Class: EXISTING_GOVERNED_FEATURE\n", "2026-08-31T02:16:00Z");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unknown Project-Code/);
});

test("rejects mismatched feature identity", () => {
  const result = run("Feature-Code: WFM-ONB\nFeature-Id: workforce-timekeeping\nFeature-Domain: WORKFORCE\nProject-Code: PRJ-WFM\nEntry-Class: EXISTING_GOVERNED_FEATURE\n", "2026-08-31T02:16:00Z");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /does not match/);
});

test("allows a bounded non-material exemption with reason", () => {
  const result = run("Entry-Class: NON_MATERIAL_APP_LOCAL\nExemption-Reason: Documentation-only wording cleanup\n", "2026-08-31T02:16:00Z");
  assert.equal(result.status, 0, result.stderr);
});
