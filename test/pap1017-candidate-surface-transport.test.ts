// PAP-1017 · Production Preflight. Disposable D1 only.
import { env } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { executeCandidateStaffBoRehearsal } from "../ops/greenfield-candidate-staff-bo-rehearsal";
import { executeCandidateHoTosRehearsal } from "../ops/greenfield-candidate-ho-tos-rehearsal";
import config from "../ops/wrangler.greenfield-clean-candidate.json";

const db = env.DB;
const migrations = (env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS.map(m => m.name);
const founder = {
  email: "local-candidate-ho-tos-founder@pino.invalid",
  password: "Synthetic-Surface-Probe-Only-26!",
  pepper: "pap1017-surface-probe-pepper-only-00000",
  registrationKey: "pap1017-surface-probe-registration-only-00000",
};

it("verifies private HO and TOS after Staff/BO, restores intake, and refuses replay", async () => {
  await ensureFounderLocalPasswordBootstrap(db, createRequestContext("production"), founder.email, founder.password, founder.pepper);
  const center = await ensureInitialCenter(new D1CenterRepository(db));
  const dispose = vi.fn(() => Promise.resolve());
  const args = { config, migrations, centerId: center.id, founder,
    recheckAdmission: () => Promise.resolve(), open: () => Promise.resolve({ env: { DB: db }, dispose }) };

  expect(await executeCandidateHoTosRehearsal(args)).toMatchObject({
    status: "HOLD", phase: "candidate-readback", writeAttempted: false, sessionClosed: true,
  });
  const staffBo = await executeCandidateStaffBoRehearsal(args);
  expect(staffBo.status, JSON.stringify(staffBo)).toBe("CANDIDATE_STAFF_BO_REHEARSAL_VERIFIED");

  const hoTos = await executeCandidateHoTosRehearsal(args);
  expect(hoTos.status, JSON.stringify(hoTos)).toBe("CANDIDATE_CORE_HO_TOS_REHEARSAL_VERIFIED");
  expect(hoTos).toMatchObject({ centerId: center.id, sessionClosed: true, writeAttempted: true,
    outcomeUncertain: false, fixtureRecordsRetained: true, releaseAuthorized: false });
  expect(await db.prepare("SELECT COUNT(*) n FROM access_staff_sessions WHERE revoked_at IS NULL").first("n")).toBe(0);
  expect(await db.prepare("SELECT COUNT(*) n FROM access_users WHERE status='suspended'").first("n")).toBe(3);
  expect(await db.prepare("SELECT COUNT(*) n FROM access_roles WHERE status='archived'").first("n")).toBe(3);
  expect(await executeCandidateHoTosRehearsal(args)).toMatchObject({
    status: "HOLD", phase: "candidate-readback", writeAttempted: false, sessionClosed: true,
  });
  expect(dispose).toHaveBeenCalledTimes(4);
}, 60000);
