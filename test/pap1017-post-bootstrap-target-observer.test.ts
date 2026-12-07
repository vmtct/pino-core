import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";
import { createInitialCenterCandidate } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";
import { executeCandidateStaffBoRehearsal } from "../ops/greenfield-candidate-staff-bo-rehearsal";
import { executeCandidateHoTosRehearsal } from "../ops/greenfield-candidate-ho-tos-rehearsal";
import { GREENFIELD_POST_BOOTSTRAP_READ_SQL, GREENFIELD_POST_REHEARSAL_V2_READ_SQL } from "../scripts/production-authority/greenfield-provider-observer.mjs";
import config from "../ops/wrangler.greenfield-clean-candidate.json";

it("matches the fixed read-only SQL against the canonical post-bootstrap candidate footprint", async () => {
  const db = env.DB;
  const migrations = (env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS.map(migration => migration.name);
  const founder = {
    email: "pap1017-snapshot-founder@pino.invalid",
    password: "Synthetic-Snapshot-Only-2026!",
    pepper: "pap1017-snapshot-fixture-pepper-000000000000",
    registrationKey: "pap1017-snapshot-fixture-key-000000000000",
  };
  await ensureFounderLocalPasswordBootstrap(db, createRequestContext("production"), founder.email, founder.password, founder.pepper);
  const centerId = parseCanonicalId<"center">("01a24af6-57f8-7589-98fb-5197c33f3506");
  await new D1CenterRepository(db).insertIfMissing({ ...createInitialCenterCandidate(), id: centerId });
  const input = {
    config, migrations, centerId, founder,
    recheckAdmission: () => Promise.resolve(),
    open: () => Promise.resolve({ env: { DB: db }, dispose: () => Promise.resolve() }),
  };
  const staffBo = await executeCandidateStaffBoRehearsal(input);
  expect(staffBo, JSON.stringify(staffBo)).toMatchObject({
    status: "CANDIDATE_STAFF_BO_REHEARSAL_VERIFIED", sessionClosed: true,
  });
  const hoTos = await executeCandidateHoTosRehearsal(input);
  expect(hoTos, JSON.stringify(hoTos)).toMatchObject({
    status: "CANDIDATE_CORE_HO_TOS_REHEARSAL_VERIFIED", sessionClosed: true,
  });
  const statements = GREENFIELD_POST_BOOTSTRAP_READ_SQL.split(";").map(statement => statement.trim());
  expect(statements.every(statement => /^(?:SELECT|PRAGMA)\s/.test(statement))).toBe(true);
  expect(statements).toContain("PRAGMA quick_check");
  let candidateChecks: unknown;
  for (const [index, statement] of statements.entries()) {
    // The disposable workerd SQLite cannot compile the whole-database check for
    // this schema (cloudflare/workerd#7439). The protected D1 query still runs it.
    if (statement === "PRAGMA quick_check") continue;
    try {
      const result = await db.prepare(statement).all();
      expect(result.success && result.meta.changes === 0 && !result.meta.changed_db).toBe(true);
      candidateChecks = result.results;
    } catch (cause) {
      throw new Error("Disposable D1 readback failed at statement " + (index + 1), { cause });
    }
  }
  expect(candidateChecks).toEqual([{
    approved_center: 1, active_founder: 1, retired_fixtures: 3, active_grants: 1,
    active_staff: 0, open_sessions: 0, external_identities: 0,
  }]);
  const replay = { ...input, fixtureGeneration: "retained-v2" as const };
  expect(await executeCandidateStaffBoRehearsal(replay)).toMatchObject({status:"CANDIDATE_STAFF_BO_REHEARSAL_VERIFIED"});
  expect(await executeCandidateHoTosRehearsal(replay)).toMatchObject({status:"CANDIDATE_CORE_HO_TOS_REHEARSAL_VERIFIED"});
  const v2Statements = GREENFIELD_POST_REHEARSAL_V2_READ_SQL.split(";").map(statement => statement.trim());
  expect(v2Statements.every(statement => /^(?:SELECT|PRAGMA)\s/.test(statement))).toBe(true);
  const counts = [7,7,7,7,6,1,6,6,0,0,0,0,1];
  for(const [index,expected] of counts.entries()){
    expect(await db.prepare(v2Statements[index+3]!).first("n")).toBe(expected);
  }
  const v2Readback = await db.prepare(v2Statements.at(-1)!).all();
  expect(v2Readback.results).toEqual([{approved_center:1,active_founder:1,retired_fixtures:6,active_grants:1,active_staff:0,open_sessions:0,external_identities:0}]);
}, 60000);
