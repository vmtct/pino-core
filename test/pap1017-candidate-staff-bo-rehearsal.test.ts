// PAP-1017 · Production Preflight. No provider access from this fixture.
import { env } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { executeCandidateStaffBoRehearsal } from "../ops/greenfield-candidate-staff-bo-rehearsal";
import config from "../ops/wrangler.greenfield-clean-candidate.json";

const db = env.DB;
const migrations = (env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS.map(m => m.name);
const founder = {
  email: "local-staff-runner-founder@pino.invalid",
  password: "Local-Staff-Runner-Only-2026!",
  pepper: "local-staff-runner-fixture-pepper-000000000000",
  registrationKey: "local-staff-runner-fixture-key-000000000000",
};

it("runs candidate Staff through the BO password route, revokes fixtures, and refuses replay", async () => {
  await ensureFounderLocalPasswordBootstrap(db, createRequestContext("production"), founder.email, founder.password, founder.pepper);
  const center = await ensureInitialCenter(new D1CenterRepository(db));
  const dispose = vi.fn(() => Promise.resolve());
  const args = { config, migrations, centerId: center.id, founder,
    recheckAdmission: () => Promise.resolve(), open: () => Promise.resolve({ env: { DB: db }, dispose }) };
  const result = await executeCandidateStaffBoRehearsal(args);
  expect(result.status, JSON.stringify(result)).toBe("CANDIDATE_STAFF_BO_REHEARSAL_VERIFIED");
  expect(result).toMatchObject({
    centerId: center.id, sessionClosed: true, fixtureRecordsRetained: true,
    writeAttempted: true, outcomeUncertain: false, releaseAuthorized: false,
  });
  expect(await db.prepare("SELECT COUNT(*) n FROM access_staff_sessions WHERE revoked_at IS NULL").first("n")).toBe(0);
  expect(await db.prepare("SELECT COUNT(*) n FROM access_users WHERE status='suspended'").first("n")).toBe(2);
  expect(await db.prepare("SELECT COUNT(*) n FROM access_roles WHERE status='archived'").first("n")).toBe(2);
  expect(await db.prepare("SELECT COUNT(*) n FROM workforce_staff_members WHERE status='active'").first("n")).toBe(0);
  expect(await executeCandidateStaffBoRehearsal(args)).toMatchObject({
    status: "HOLD", phase: "candidate-readback", writeAttempted: false, sessionClosed: true,
  });
  expect(dispose).toHaveBeenCalledTimes(2);
}, 60000);
