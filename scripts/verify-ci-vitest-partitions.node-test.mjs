import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { makeCensus, makeShard, verifyPartitions } from "./verify-ci-vitest-partitions.mjs";

const sha = "a".repeat(40);
const root = process.cwd();
const files = ["test/a.test.ts", "test/b.test.ts", "test/c.test.ts", "test/d.test.ts"];
const census = makeCensus(files.map((file) => ({ file: resolve(root, file) })), sha, root);
function report(file) {
  return {
    success: true, numFailedTests: 0, numPendingTests: 0, numTodoTests: 0,
    numTotalTests: 2, numPassedTests: 2,
    testResults: [{ name: resolve(root, file), status: "passed", assertionResults: [
      { status: "passed", fullName: "first" }, { status: "passed", fullName: "second" },
    ] }],
  };
}
const manifests = files.map((file, i) => makeShard(report(file), sha, i + 1, root));

test("accepts four exact, non-overlapping executed partitions", () => {
  assert.deepEqual(verifyPartitions(census, manifests, sha),
    { files: 4, shards: 4, testCount: 8, passedCount: 8 });
});
test("rejects the four-times-full-suite regression even when all jobs pass", () => {
  const full = { ...report(files[0]), numTotalTests: 8, numPassedTests: 8,
    testResults: files.flatMap((file) => report(file).testResults) };
  const repeated = files.map((_, i) => makeShard(full, sha, i + 1, root));
  assert.throws(() => verifyPartitions(census, repeated, sha), /Overlapping/);
});
test("rejects a missing file, same-count substitution and missing shard", () => {
  const wrong = [...manifests.slice(0, 3), makeShard(report("test/extra.test.ts"), sha, 4, root)];
  assert.throws(() => verifyPartitions(census, wrong, sha), /union differs/);
  assert.throws(() => verifyPartitions(census, manifests.slice(0, 3), sha), /exactly four/);
  assert.throws(() => verifyPartitions({ ...census, files: [...files, "test/missing.test.ts"] }, manifests, sha), /union differs/);
});
test("rejects stale SHA, duplicate shard identity and duplicate files", () => {
  assert.throws(() => verifyPartitions(census, [{ ...manifests[0], sha: "b".repeat(40) }, ...manifests.slice(1)], sha), /SHA mismatch/);
  assert.throws(() => verifyPartitions(census, [manifests[0], { ...manifests[1], shard: 1 }, ...manifests.slice(2)], sha), /duplicate/);
  assert.throws(() => makeCensus([{ file: resolve(root, files[0]) }, { file: resolve(root, files[0]) }], sha, root), /duplicate/);
});
test("rejects non-success, absent actual results and files outside checkout", () => {
  assert.throws(() => makeShard({ ...report(files[0]), success: false }, sha, 1, root), /did not succeed/);
  assert.throws(() => makeShard({ ...report(files[0]), testResults: [] }, sha, 1, root), /assertion count differs/);
  assert.throws(() => makeShard({ ...report(files[0]), testResults: [{ name: resolve(root, files[0]), status: "failed" }] }, sha, 1, root), /did not PASS/);
  assert.throws(() => makeCensus([{ file: resolve(root, "../outside.test.ts") }], sha, root), /outside/);
});
test("rejects skipped or todo tests, incomplete totals and partial file assertions", () => {
  const actual = report(files[0]);
  assert.throws(() => makeShard({ ...actual, numPassedTests: 1 }, sha, 1, root), /Not all/);
  assert.throws(() => makeShard({ ...actual, numPendingTests: 1 }, sha, 1, root), /skipped/);
  assert.throws(() => makeShard({ ...actual, numTodoTests: 1 }, sha, 1, root), /todo/);
  assert.throws(() => makeShard({ ...actual, testResults: [{
    ...actual.testResults[0], assertionResults: [{ status: "passed" }, { status: "pending" }],
  }] }, sha, 1, root), /Assertion did not PASS/);
  assert.throws(() => makeShard({ ...actual, testResults: [{
    ...actual.testResults[0], assertionResults: [{ status: "passed" }],
  }] }, sha, 1, root), /assertion count differs/);
  assert.throws(() => verifyPartitions(census,
    [{ ...manifests[0], passedCount: 1 }, ...manifests.slice(1)], sha), /incomplete executed test totals/);
});
test("mandatory local and hosted commands have separate Vitest and Node lanes", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  assert.equal(pkg.scripts.test, "npm run test:vitest && npm run test:node");
  assert.equal(pkg.scripts["test:vitest"], "vitest run");
  assert.match(pkg.scripts["test:node"], /^node --import tsx --test /);
  for (const required of ["test/pap1379-tv-presence-avatar-frame.node-test.mjs", "test/pap1379-tv-presence-avatar-transport.node-test.mjs"]) {
    assert.equal(pkg.scripts["test:node"].split(required).length - 1, 1);
  }
  assert.equal(workflow.split("run: npm run test:node").length - 1, 1);
  assert.ok(!workflow.includes("npm test -- --shard"));
  assert.match(workflow, /npm run test:vitest -- --shard=/);
  assert.match(workflow, /fail-fast: false/);
  assert.match(workflow, /needs: \[fast-feedback, core-gates, core-vitest\]/);
  assert.match(workflow, /verify-ci-vitest-partitions\.mjs verify/);
});
