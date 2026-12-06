// PAP-1017 · Production Preflight. A migrated local D1 fixture only.
import { env } from "cloudflare:test";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import { beforeAll, expect, it, vi } from "vitest";
import config from "../ops/wrangler.greenfield-clean-candidate.json";
import { executeCandidateFounderLogin } from "../ops/greenfield-candidate-founder-session";
import { executeCleanCandidateCenterSession } from "../ops/greenfield-clean-candidate-runtime";
import type { CleanCutoverCenterObservation, CleanCutoverCenterPlan } from "../ops/greenfield-initial-center-bootstrap-plan";

const migrations = (env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS.map(m => m.name);
const clock = () => new Date("2026-12-05T00:00:00.000Z");
const plan: CleanCutoverCenterPlan = {
  mode: "GREENFIELD_CLEAN_CUTOVER", sourceSha: "a".repeat(40),
  manifestHash: "b".repeat(64), authorizationHash: "c".repeat(64),
  issueNumber: 123, runId: "123456789", runAttempt: 1,
  candidateDb: "b7c0f18c-afc2-4f2c-beed-949838d9bbfd",
  oldDb: "2f26900d-ffa0-40aa-9d4e-01b72eb4bd71",
  oldVersion: "11111111-1111-1111-1111-111111111111",
  oldDeployment: "22222222-2222-2222-2222-222222222222",
  windowId: "33333333-3333-3333-3333-333333333333",
  isolationReceiptHash: "d".repeat(64),
};
const observation: CleanCutoverCenterObservation = {
  currentMain: plan.sourceSha, manifestHash: plan.manifestHash,
  phase: "ISOLATED_CANDIDATE_BOOTSTRAP", activeDb: plan.oldDb,
  boundDb: plan.candidateDb, activeVersion: plan.oldVersion,
  activeDeployment: plan.oldDeployment, traffic: 100, candidateTraffic: 0,
  candidateServingBindings: 0, isolationReceiptHash: plan.isolationReceiptHash, observedAt: clock().toISOString(),
};
const founder = { email: "fixture-founder@example.test", password: "Fixture-Founder-12345!", pepper: "fixture-pepper-only-00000000000000000000" };

let centerId: string;
beforeAll(async () => {
  const seeded = await executeCleanCandidateCenterSession(config, migrations, plan,
    () => Promise.resolve({ env: { DB: env.DB }, dispose: () => Promise.resolve() }),
    () => Promise.resolve(observation), clock);
  if (seeded.batch?.status !== "EXACT_CENTER_COMMIT_OBSERVED" || !seeded.batch.centerId) {
    throw Error("Expected canonical Center fixture");
  }
  centerId = seeded.batch.centerId;
});

it.sequential("holds before writing if candidate approval changes after verified Center readback", async () => {
  const dispose = vi.fn(() => Promise.resolve());
  const recheckAdmission = vi.fn(() => Promise.resolve());
  recheckAdmission.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error("fixture authorization withdrawn"));
  const report = await executeCandidateFounderLogin({
    config, migrations, centerId, founder, recheckAdmission,
    open: () => Promise.resolve({ env: { DB: env.DB }, dispose }),
  });
  expect(report).toMatchObject({
    status: "HOLD", phase: "prewrite-admission", writeAttempted: false,
    outcomeUncertain: false, sessionClosed: true, releaseAuthorized: false,
  });
  expect(dispose).toHaveBeenCalledOnce();
  expect(await env.DB.prepare("SELECT COUNT(*) n FROM access_bootstrap_state").first("n")).toBe(0);
});

it.sequential("denies a mismatched Center and never opens a differently configured database", async () => {
  const dispose = vi.fn(() => Promise.resolve());
  const open = vi.fn(() => Promise.resolve({ env: { DB: env.DB }, dispose }));
  const base = {
    config, migrations, centerId: "01a24af6-57f8-7589-98fb-5197c33f3506",
    founder, recheckAdmission: () => Promise.resolve(), open,
  };
  const wrongConfig = { ...config, workers_dev: true };
  expect(await executeCandidateFounderLogin({ ...base, config: wrongConfig })).toMatchObject({
    status: "HOLD", phase: "admission", writeAttempted: false, sessionClosed: false,
  });
  expect(await executeCandidateFounderLogin({
    ...base, founder: { ...founder, pepper: "too-short" },
  })).toMatchObject({ status: "HOLD", phase: "admission", writeAttempted: false });
  expect(open).not.toHaveBeenCalled();
  expect(await executeCandidateFounderLogin(base)).toMatchObject({
    status: "HOLD", phase: "candidate-readback", writeAttempted: false, sessionClosed: true,
  });
  expect(dispose).toHaveBeenCalledOnce();
});

it.sequential("authenticates the new Founder, verifies Center and permissions, revokes the session, and blocks a second write", async () => {
  const dispose = vi.fn(() => Promise.resolve());
  const args = {
    config, migrations, centerId, founder, recheckAdmission: () => Promise.resolve(),
    open: () => Promise.resolve({ env: { DB: env.DB }, dispose }),
  };
  const report = await executeCandidateFounderLogin(args);
  if (report.status !== "CANDIDATE_FOUNDER_LOGIN_VERIFIED") throw Error(JSON.stringify(report));
  expect(report.permissionCount).toBeGreaterThan(0);
  expect(report).toMatchObject({
    status: "CANDIDATE_FOUNDER_LOGIN_VERIFIED", centerId,
    writeAttempted: true, sessionClosed: true, outcomeUncertain: false, releaseAuthorized: false,
  });
  const evidence = JSON.stringify(report);
  expect(evidence).not.toMatch(/token|fixture-founder|fixture-pepper|Fixture-Founder/);
  expect(await env.DB.prepare("SELECT COUNT(*) n FROM access_staff_password_credentials").first("n")).toBe(1);
  expect(await env.DB.prepare("SELECT COUNT(*) n FROM access_staff_sessions WHERE revoked_at IS NOT NULL").first("n")).toBe(1);
  expect(await executeCandidateFounderLogin(args)).toMatchObject({
    status: "HOLD", phase: "candidate-readback", writeAttempted: false, sessionClosed: true,
  });
  expect(await env.DB.prepare("SELECT COUNT(*) n FROM access_staff_sessions").first("n")).toBe(1);
  expect(dispose).toHaveBeenCalledTimes(2);
});
