import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "ops/pap1548-guardian-consumer-inventory.json"), "utf8"));
function sourceFiles(directory = "src") {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap(entry => {
    const name = directory + "/" + entry.name;
    if (entry.isDirectory()) return sourceFiles(name);
    return entry.isFile() && /\.(?:ts|tsx|js|mjs)$/.test(entry.name) ? [name] : [];
  });
}
const files = () => sourceFiles().filter(file =>
  readFileSync(join(root, file), "utf8").includes("guardian_relationships"),
).sort();

test("PAP-1548 SCH-PARENTS-GUARDIANS — direct reader/writer cutover inventory is exhaustive", () => {
  assert.equal(manifest.task, "PAP-1548");
  assert.match(manifest.epic, /SCH-PARENTS-GUARDIANS/);
  assert.equal(manifest.consumers.length, 16, "G0 baseline is exactly 16 direct runtime consumers");
  const documented = manifest.consumers.map(row => row.path).sort();
  assert.equal(new Set(documented).size, documented.length, "duplicate inventory entries");
  // Contacts PAP-1549 is an unmerged sibling PR. Exactly this one declared
  // future reader may appear when the two guarded PRs are integrated.
  const planned = manifest.plannedConsumers ?? [];
  const futurePath = "src/modules/identity/application/parent-contact-atomic-center-guard.ts";
  assert.deepEqual(planned.map(row => row.path), [futurePath], "Only the reviewed PAP-1549 consumer may be pending");
  const plannedPaths = new Set(planned.map(row => row.path));
  for (const row of planned) {
    assert.equal(row.owner, "PAP-1549 / Core Draft PR #2018");
    assert.equal(row.status, "PENDING_MERGE");
    assert.equal(row.kind, "read");
    assert.ok(row.cutoverRequirement.length >= 50, "Pending consumer lacks migration obligation");
    if (existsSync(join(root,row.path))) {
      assert.match(readFileSync(join(root,row.path), "utf8"), /guardian_relationships/,
        "Pending consumer is present but no longer accesses Guardian schema");
    }
  }
  assert.deepEqual(
    files().filter(file => !plannedPaths.has(file)), documented,
    "Unreviewed guardian_relationships consumer change; reconcile PAP-1548 inventory",
  );
  for (const row of manifest.consumers) {
    assert.match(row.path, /^src\/modules\/[a-z-]+\/application\/[a-z0-9-]+\.ts$/);
    assert.ok(["read", "read-write"].includes(row.kind), row.path + " unclassified kind");
    assert.ok(row.cutoverRequirement.length >= 20, row.path + " missing current-only acceptance");
    assert.match(readFileSync(join(root, row.path), "utf8"), /guardian_relationships/);
  }
});

test("PAP-1548 — every writer and authorization-sensitive consumer is explicitly owned", () => {
  const writers = manifest.consumers.filter(row => row.kind === "read-write").map(row => row.path).sort();
  assert.deepEqual(writers, [
    "src/modules/identity/application/guardian-relationship-service.ts",
    "src/modules/identity/application/student-intake-service.ts",
    "src/modules/legacy-import/application/pap21-legacy-import-service.ts",
    "src/modules/participation/application/first-attendance-promotion-service.ts",
  ]);
  const byPath = new Map(manifest.consumers.map(row => [row.path, row.cutoverRequirement]));
  for (const securityConsumer of [
    "src/modules/billing/application/billing-service.ts",
    "src/modules/identity/application/parent-student-access-service.ts",
    "src/modules/identity/application/piner-handoff-service.ts",
    "src/modules/membership/application/specialty-foundation-service.ts",
  ]) {
    assert.ok(byPath.has(securityConsumer), "Authorization path missing: " + securityConsumer);
  }
});
