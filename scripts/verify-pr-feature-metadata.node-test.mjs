import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, "scripts/verify-pr-feature-metadata.mjs");

function run(body) {
  return spawnSync(process.execPath, [script], { cwd: root, encoding: "utf8", env: { ...process.env, GITHUB_EVENT_NAME: "pull_request", PINO_PR_BODY: body } });
}

test("accepts canonical material feature metadata", () => {
  const result = run("Feature-Code: PNR-WISH\nFeature-Id: pinoria-wish-management\nFeature-Domain: PINORIA\nEntry-Class: EXISTING_GOVERNED_FEATURE\n");
  assert.equal(result.status, 0, result.stderr);
});

test("rejects mismatched feature identity", () => {
  const result = run("Feature-Code: WFM-ONB\nFeature-Id: workforce-timekeeping\nFeature-Domain: WORKFORCE\nEntry-Class: EXISTING_GOVERNED_FEATURE\n");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /does not match/);
});

test("allows a bounded non-material exemption with reason", () => {
  const result = run("Entry-Class: NON_MATERIAL_APP_LOCAL\nExemption-Reason: Documentation-only wording cleanup\n");
  assert.equal(result.status, 0, result.stderr);
});
