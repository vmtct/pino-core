import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Mirrors Operating Cycle parseRhythmKey. This gate consumes Wrangler read-only D1 JSON.
const RHYTHM_KEY_PATTERN = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

export function validateStagingRhythmSnapshot(snapshot) {
  if (!Array.isArray(snapshot) || snapshot.length !== 1 ||
      snapshot[0]?.success !== true || !Array.isArray(snapshot[0]?.results)) {
    throw new Error("STAGING_TERM_WEEK_RHYTHM_SNAPSHOT_INVALID");
  }
  let checked = 0;
  for (const row of snapshot[0].results) {
    if (!row || typeof row.id !== "string" || !row.id ||
        typeof row.rhythm_key !== "string" ||
        row.rhythm_key.length > 96 || !RHYTHM_KEY_PATTERN.test(row.rhythm_key.trim()) ||
        row.rhythm_key !== row.rhythm_key.trim()) {
      throw new Error("STAGING_TERM_WEEK_RHYTHM_INVALID:" + String(row?.id ?? "unknown"));
    }
    checked++;
  }
  return { checked, status: "PASS" };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    if (process.argv.length !== 3) throw new Error("USAGE: verify-staging-term-week-rhythms.mjs <wrangler-json>");
    const outcome = validateStagingRhythmSnapshot(JSON.parse(readFileSync(process.argv[2], "utf8")));
    console.log("STAGING_TERM_WEEK_RHYTHM_GATE_PASS " + JSON.stringify(outcome));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
