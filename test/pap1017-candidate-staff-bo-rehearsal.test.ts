// PAP-1017 · Production Preflight. No provider access from this fixture.
import { env } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";
import { StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { executeCandidateStaffBoRehearsal } from "../ops/greenfield-candidate-staff-bo-rehearsal";
import { executeCandidateIdentityAndMediaRehearsal } from "../ops/greenfield-candidate-identity-and-media-rehearsal";
import mediaConfig from "../ops/wrangler.greenfield-candidate-media.json";
import config from "../ops/wrangler.greenfield-clean-candidate.json";

const db = env.DB;
const migrations = (env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS.map(m => m.name);
const founder = {
  email: "local-staff-runner-founder@pino.invalid",
  password: "Local-Staff-Runner-Only-2026!",
  pepper: "local-staff-runner-fixture-pepper-000000000000",
  registrationKey: "local-staff-runner-fixture-key-000000000000",
};

it("runs candidate identity and private media, cleans fixtures, and refuses replay", async () => {
  await ensureFounderLocalPasswordBootstrap(db, createRequestContext("production"), founder.email, founder.password, founder.pepper);
  const center = await ensureInitialCenter(new D1CenterRepository(db));
  const dispose = vi.fn(() => Promise.resolve());
  const args = { config, migrations, centerId: center.id, founder,
    recheckAdmission: () => Promise.resolve(), open: () => Promise.resolve({ env: { DB: db }, dispose }) };
  const auth = new StaffPasswordService(db, founder.pepper);
  const team = { async fetch(request: Request) {
    const { pathname, origin } = new URL(request.url);
    if (pathname === "/") return Response.redirect(origin + "/ho/centers", 307);
    if (request.method === "POST") return new Response(null, { status: 404 });
    const session = request.headers.get("cookie")?.split("=")[1];
    if (!session) return new Response(null, { status: 401 });
    const principal = await auth.resolve(session);
    if (principal.email !== founder.email) return new Response(null, { status: 403 });
    return Response.json({ data: pathname === "/api/bo/context" ? { userId: principal.userId } : [{ id: center.id }] });
  } };
  if (!env.MEMBER_MEDIA) throw Error("Local MEMBER_MEDIA test binding is required");
  const buckets = { MEMBER_MEDIA: env.MEMBER_MEDIA, STAFF_DOCUMENTS: env.STAFF_DOCUMENTS };
  const openMedia = vi.fn(() => Promise.resolve({ env: buckets, dispose: () => Promise.resolve() }));
  const media = { config: mediaConfig, recheckAdmission: args.recheckAdmission, open: openMedia };
  expect(await executeCandidateIdentityAndMediaRehearsal({
    identity: { ...args, privateHoTeam: {} as typeof team }, media,
  })).toMatchObject({ status: "HOLD", stage: "identity", writeAttempted: false,
    identity: { stage: "private-team-admission" } });
  expect(dispose).not.toHaveBeenCalled();
  expect(openMedia).not.toHaveBeenCalled();
  const result = await executeCandidateIdentityAndMediaRehearsal({ identity: { ...args, privateHoTeam: team }, media });
  expect(result.status, JSON.stringify(result)).toBe("CANDIDATE_IDENTITY_AND_PRIVATE_MEDIA_VERIFIED");
  expect(result).toMatchObject({
    centerId: center.id, writeAttempted: true, releaseAuthorized: false,
    identity: {
      staffBo: { sessionClosed: true, fixtureRecordsRetained: true, privateHoIngressVerified: true },
      hoTos: { sessionClosed: true, fixtureRecordsRetained: true, outcomeUncertain: false },
    },
    media: { sessionClosed: true, fixturesRemoved: true, outcomeUncertain: false },
  });
  expect(openMedia).toHaveBeenCalledOnce();
  expect((await buckets.MEMBER_MEDIA.list()).objects).toEqual([]);
  expect((await buckets.STAFF_DOCUMENTS.list()).objects).toEqual([]);
  expect(await db.prepare("SELECT COUNT(*) n FROM access_staff_sessions WHERE revoked_at IS NULL").first("n")).toBe(0);
  expect(await db.prepare("SELECT COUNT(*) n FROM access_users WHERE status='suspended'").first("n")).toBe(3);
  expect(await db.prepare("SELECT COUNT(*) n FROM access_roles WHERE status='archived'").first("n")).toBe(3);
  expect(await db.prepare("SELECT COUNT(*) n FROM workforce_staff_members WHERE status='active'").first("n")).toBe(0);
  expect(await executeCandidateStaffBoRehearsal(args)).toMatchObject({
    status: "HOLD", phase: "candidate-readback", writeAttempted: false, sessionClosed: true,
  });
  expect(dispose).toHaveBeenCalledTimes(3);

  // The protected combined rehearsal follows the previously accepted standalone
  // fixtures. Retain them, create only the fixed next generation, refuse a third.
  const replay = { ...args, fixtureGeneration: "retained-v2" as const, privateHoTeam: team };
  const next = await executeCandidateIdentityAndMediaRehearsal({ identity: replay, media });
  expect(next.status, JSON.stringify(next)).toBe("CANDIDATE_IDENTITY_AND_PRIVATE_MEDIA_VERIFIED");
  expect(await db.prepare("SELECT COUNT(*) n FROM access_users WHERE status='suspended'").first("n")).toBe(6);
  expect(await db.prepare("SELECT COUNT(*) n FROM access_roles WHERE status='archived'").first("n")).toBe(6);
  expect(await db.prepare("SELECT COUNT(*) n FROM access_staff_sessions WHERE revoked_at IS NULL").first("n")).toBe(0);
  expect(await db.prepare("SELECT COUNT(*) n FROM access_role_assignments WHERE status='active'").first("n")).toBe(1);
  expect(await db.prepare("SELECT COUNT(*) n FROM workforce_staff_members WHERE status='active'").first("n")).toBe(0);
  expect((await buckets.MEMBER_MEDIA.list()).objects).toEqual([]);
  expect((await buckets.STAFF_DOCUMENTS.list()).objects).toEqual([]);
  expect(await executeCandidateIdentityAndMediaRehearsal({ identity: replay, media })).toMatchObject({
    status: "HOLD", stage: "identity", writeAttempted: false,
  });
}, 60000);
