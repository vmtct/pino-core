import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateStagingRhythmSnapshot } from "./verify-staging-term-week-rhythms.mjs";

const snapshot = (rows) => [{ success: true, results: rows }];
test("valid canonical extended rhythm keys pass without making changes", () => {
  assert.deepEqual(validateStagingRhythmSnapshot(snapshot([
    { id: "week-1", rhythm_key: "BUILD" },
    { id: "week-2", rhythm_key: "STAGING_WORKFORCE_PLANNING_PROBE_WEEK" },
  ])), { checked: 2, status: "PASS" });
});
test("malformed, lowercase, whitespace, or overlong persisted fixture rhythms fail closed", () => {
  for (const key of ["staging-workforce-planning-probe-week", "lowercase", "BAD KEY", " BUILD", "A".repeat(97), "", "BAD__KEY"]) {
    assert.throws(() => validateStagingRhythmSnapshot(snapshot([{ id: "broken-week", rhythm_key: key }])), /STAGING_TERM_WEEK_RHYTHM_INVALID:broken-week/);
  }
});
test("untrusted response and Wrangler failure cannot be mistaken for an empty success", () => {
  for (const invalid of [null, [], [{}], [{success:false,results:[]}], [{success:true}], [{success:true,results:null}], [{success:true,results:[]}, {success:true,results:[]}]]) {
    assert.throws(() => validateStagingRhythmSnapshot(invalid), /SNAPSHOT_INVALID/);
  }
});
test("actual staging planner fixture uses domain-valid rhythm key and pre-mutation readback", () => {
  const text = readFileSync(new URL("../ops/workforce-planning-staging-fixture.ts", import.meta.url), "utf8");
  assert.match(text, /parseRhythmKey\("STAGING_WORKFORCE_PLANNING_PROBE_WEEK"\)/);
  assert.match(text, /await assertStagingRhythmKeys\(db\);[\s\S]*await ensurePermissionRegistry/);
  assert.match(text, /\.bind\(id, term\.id, WEEK_CODE, WEEK_START, WEEK_END, RHYTHM_KEY, at, at\)/);
});
