import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const fixture = readFileSync(new URL("../ops/pinoria-presence-live-staging-fixture.ts", import.meta.url), "utf8");
const workflow = readFileSync(new URL("../.github/workflows/pinoria-unified-presence-cross-runtime-staging-e2e.yml", import.meta.url), "utf8");
const authority = readFileSync(new URL("./assert-pnr-presence-cross-runtime-staging-authority.sh", import.meta.url), "utf8");

test("Presence fixture owns a dedicated learner in the Staff Check-In Center", () => {
  assert.match(fixture, /GJ-PNR-PRESENCE-01/);
  assert.match(fixture, /staging-workforce-staff-checkin-probe/);
  assert.match(fixture, /019d2000-0003-7000-8000-000000000001/);
  assert.match(fixture, /new PinoriaHouseService/);
  assert.match(fixture, /house\.checkIn/);
  assert.match(fixture, /PNR_PRESENCE_UNSAFE_MUTATION_WINDOW/);
});

test("Presence workflow proves mixed live StudentVisit + Timekeeping sources through Team staging", () => {
  assert.match(workflow, /\[GPT\] Pinoria unified presence cross-runtime staging E2E/);
  assert.match(workflow, /RUN_PINORIA_UNIFIED_PRESENCE_CROSS_RUNTIME_STAGING_E2E/);
  assert.match(workflow, /GJ-PNR-PRESENCE-01/);
  assert.match(workflow, /pinoria-presence-live-staging-fixture\.ts/);
  assert.match(workflow, /\/api\/workforce\/timekeeping\/check-in/);
  assert.equal((workflow.match(/\/api\/workforce\/timekeeping\/current\?centerId=\$\{center_id\}/g) ?? []).length, 3);
  assert.match(workflow, /\/api\/pinoria-tv\/snapshot/);
  assert.match(workflow, /sourceType=="STUDENT_VISIT"/);
  assert.match(workflow, /sourceType=="TIMEKEEPING_SESSION"/);
  assert.match(workflow, /Learner STUDENT_VISIT presence disappeared when Staff source closed/);
  assert.match(workflow, /assert-pnr-presence-cross-runtime-staging-authority\.sh/);
  assert.match(workflow, /CLOUDFLARE_D1_STAGING_WRITE_TOKEN/);
  assert.doesNotMatch(workflow, /pino-core-production|workers\.dev\/production|PRODUCTION_D1/);
});

test("Presence authority binds the exact issue and immutable staging identities", () => {
  assert.match(authority, /\[GPT\] Pinoria unified presence cross-runtime staging E2E/);
  assert.match(authority, /assert-live-issue-authority\.sh/);
  assert.match(authority, /Core main drifted before Golden Journey mutation/);
  assert.match(authority, /Team staging deployment changed before Golden Journey mutation/);
  assert.match(authority, /Core staging deployment changed before Golden Journey mutation/);
});
