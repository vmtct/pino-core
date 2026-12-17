import assert from "node:assert/strict";
import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, sep, join } from "node:path";
import { fileURLToPath } from "node:url";

// PAP-2907: compare executed Vitest files, not requested shard flags. Vitest
// list --filesOnly can ignore --shard; only each actual JSON report is proof.
const SHARDS = 4;

function requireSha(sha) {
  assert.match(sha, /^[0-9a-f]{40}$/, "Missing or invalid exact workflow SHA");
  return sha;
}

function normalizeFile(file, root) {
  assert.equal(typeof file, "string", "Test file path must be a string");
  assert.ok(isAbsolute(file), "Expected absolute Vitest file path");
  const path = relative(root, file);
  assert.ok(path && !isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep),
    "Vitest file outside the checkout");
  return path.split(sep).join("/");
}

function exactFileList(files, label) {
  assert.ok(Array.isArray(files) && files.length > 0, label + " has no files");
  for (const file of files) {
    assert.equal(typeof file, "string", label + " has invalid file identity");
    assert.ok(file.length > 0 && !file.includes("\\") && !file.startsWith("/") &&
      !file.split("/").some((part) => part === "." || part === ".." || part === ""),
      label + " has invalid relative path: " + file);
  }
  assert.equal(new Set(files).size, files.length, label + " contains duplicate files");
  return [...files].sort();
}

export function makeCensus(entries, sha, root = process.cwd()) {
  assert.ok(Array.isArray(entries), "Vitest discovery must emit a list");
  return {
    schema: 1, sha: requireSha(sha),
    files: exactFileList(entries.map((entry) => normalizeFile(entry.file, root)), "Unsharded census"),
  };
}

export function makeShard(report, sha, shard, root = process.cwd()) {
  assert.ok(Number.isInteger(shard) && shard >= 1 && shard <= SHARDS, "Invalid shard number");
  assert.equal(report.success, true, "Vitest JSON report did not succeed");
  assert.equal(report.numFailedTests, 0, "Vitest failed tests");
  assert.ok(Number.isInteger(report.numTotalTests) && report.numTotalTests > 0, "No executed tests");
  assert.equal(report.numPassedTests, report.numTotalTests, "Not all discovered tests passed");
  assert.equal(report.numPendingTests, 0, "Vitest skipped tests");
  assert.equal(report.numTodoTests, 0, "Vitest todo tests");
  assert.ok(Array.isArray(report.testResults), "Missing actual Vitest file results");
  let assertionCount = 0;
  for (const result of report.testResults) {
    assert.equal(result.status, "passed", "File did not PASS: " + result.name);
    assert.ok(Array.isArray(result.assertionResults) && result.assertionResults.length > 0,
      "No actual assertions: " + result.name);
    for (const assertion of result.assertionResults) {
      assert.equal(assertion.status, "passed", "Assertion did not PASS: " + assertion.fullName);
      assertionCount++;
    }
  }
  assert.equal(assertionCount, report.numTotalTests, "Actual assertion count differs from report totals");
  return {
    schema: 1, sha: requireSha(sha), shard,
    files: exactFileList(report.testResults.map((result) => normalizeFile(result.name, root)), "Shard " + shard),
    testCount: report.numTotalTests, passedCount: report.numPassedTests,
  };
}

export function verifyPartitions(census, manifests, sha) {
  requireSha(sha);
  assert.equal(census.schema, 1, "Unexpected census format");
  assert.equal(census.sha, sha, "Census SHA mismatch");
  const expected = exactFileList(census.files, "Unsharded census");
  assert.equal(manifests.length, SHARDS, "Expected exactly four shard receipts");
  const seen = new Map();
  const shardIds = new Set();
  let testCount = 0;
  let passedCount = 0;
  for (const manifest of manifests) {
    assert.equal(manifest.schema, 1, "Unexpected shard manifest format");
    assert.equal(manifest.sha, sha, "Shard SHA mismatch");
    const shard = manifest.shard;
    assert.ok(Number.isInteger(shard) && shard >= 1 && shard <= SHARDS && !shardIds.has(shard),
      "Missing, duplicate or invalid shard identity");
    shardIds.add(shard);
    assert.ok(Number.isInteger(manifest.testCount) && manifest.testCount > 0 &&
      Number.isInteger(manifest.passedCount) && manifest.passedCount > 0 &&
      manifest.passedCount === manifest.testCount, "Invalid or incomplete executed test totals");
    testCount += manifest.testCount;
    passedCount += manifest.passedCount;
    for (const file of exactFileList(manifest.files, "Shard " + shard)) {
      assert.ok(!seen.has(file), "Overlapping Vitest partitions: " + file);
      seen.set(file, shard);
    }
  }
  assert.deepEqual([...seen.keys()].sort(), expected,
    "Executed Vitest file union differs from exact unsharded discovery");
  return { files: expected.length, shards: SHARDS, testCount, passedCount };
}

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value) + "\n", "utf8");

function main() {
  const [mode, ...args] = process.argv.slice(2);
  const sha = requireSha(process.env.GITHUB_SHA);
  if (mode === "census" && args.length === 2) {
    const census = makeCensus(readJson(args[0]), sha);
    writeJson(args[1], census);
    console.log("PAP-2907 unsharded discovery: " + census.files.length + " files");
  } else if (mode === "shard" && args.length === 3) {
    const manifest = makeShard(readJson(args[0]), sha, Number(args[2]));
    writeJson(args[1], manifest);
    console.log("PAP-2907 actual shard " + manifest.shard + ": " + manifest.files.length + " files, " +
      manifest.passedCount + "/" + manifest.testCount + " tests passed");
  } else if (mode === "verify" && args.length === 1) {
    const dir = args[0];
    const census = readJson(join(dir, "core-ci-partition-census", "census.json"));
    const manifests = Array.from({ length: SHARDS }, (_, i) =>
      readJson(join(dir, "core-ci-partition-shard-" + (i + 1), "shard.json")));
    console.log("PAP-2907 EXACT_PARTITION_PASS " + JSON.stringify(verifyPartitions(census, manifests, sha)));
  } else {
    throw new Error("Expected census RAW OUT, shard RAW OUT INDEX, or verify ARTIFACT_DIR");
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
