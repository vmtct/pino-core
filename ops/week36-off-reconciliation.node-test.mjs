import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const operatorPath = fileURLToPath(new URL("./week36-off-reconciliation.ts", import.meta.url));
const sessions = Array.from({ length: 28 }, (_, index) => ({
  id: `0198f000-0000-7000-8000-${index.toString(16).padStart(12, "0")}`,
  version: 1,
}));
const metrics = {
  total_sessions: 28,
  scheduled_sessions: 28,
  cancelled_sessions: 0,
  cancelled_exact_reason: 0,
  cancelled_by_founder: 0,
  overlapping_exclusions: 0,
  exact_house_break: 0,
  learning_owners: 0,
  participations: 0,
  attendance_records: 0,
  classroom_diaries: 0,
  registrations_total: 0,
  bookings_total: 0,
  listings_total: 0,
  claims_live: 0,
  service_unit_movements: 0,
  founder_active: 1,
  founder_user_id: "0198f000-0000-7000-8000-000000000100",
};

test("Node-native CLI classifies a valid Week 36 fingerprint as READY", () => {
  const output = execFileSync(process.execPath, [operatorPath, "--classify"], {
    encoding: "utf8",
    env: {
      ...process.env,
      WEEK36_METRICS_JSON: JSON.stringify(metrics),
      WEEK36_SESSIONS_JSON: JSON.stringify(sessions),
    },
  });
  assert.equal(output, "READY");
});
