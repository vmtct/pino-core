import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const operatorPath = fileURLToPath(new URL("./notion-syllabus-26c-prod-reconciliation.ts", import.meta.url));
const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const tsxCliPath = fileURLToPath(import.meta.resolve("tsx/cli"));

test("tsx CLI emits the reviewed SELECT-only Syllabus 26C preflight", () => {
  const output = execFileSync(process.execPath, [tsxCliPath, operatorPath, "--emit-preflight-payload"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  const payload = JSON.parse(output);
  assert.equal(typeof payload.sql, "string");
  assert.match(payload.sql, /^WITH expected/);
  assert.match(payload.sql, /pino-syllabus-26c-2026-08-28/);
  assert.doesNotMatch(payload.sql, /\b(?:INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE)\b/i);
});
