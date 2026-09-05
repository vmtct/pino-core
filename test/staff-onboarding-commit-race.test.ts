import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext, type RequestContext } from "../src/app/request-context";
import { StaffOnboardingService } from "../src/app/staff-onboarding-service";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import type { AtomicWriter } from "../src/platform/persistence/atomic-writer";

const db = env.DB;
const TEST_STAFF_PIN_PEPPER = "test-staff-pin-pepper-that-is-at-least-thirty-two-characters";
let access: AccessService;
let founder: AccessPrincipal;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, context(), "onboarding-race-founder@pino.invalid");
  access = new AccessService(db);
  founder = await access.validatePrincipal({ userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${bootstrap.founderUserId}`, email: bootstrap.normalizedEmail });
});

describe("Workforce Staff Onboarding greenfield command boundary", () => {
  it("retires ONBOARD_STAFF_WITH_ACCESS before persistence", async () => {
    const roleId = await access.createRole(context(), founder, {
      roleKey: `retired-role-${suffix()}`,
      displayName: "Retired direct onboarding",
      permissionKeys: ["workforce.availability.submit"],
    });
    const before = await graphCounts();
    let committed = false;
    const writer: AtomicWriter = { commit: () => { committed = true; return Promise.resolve([]); } };
    await expect(new StaffOnboardingService(db, writer, TEST_STAFF_PIN_PEPPER).execute(context(), founder, {
      commandType: "ONBOARD_STAFF_WITH_ACCESS",
      idempotencyKey: key(),
      staff: { displayLabel: "Retired Direct Staff" },
      email: uniqueEmail("retired-direct"),
      assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }],
    } as never)).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });
    expect(committed).toBe(false);
    expect(await graphCounts()).toEqual(before);
  });

  it("retires PROVISION_ACCESS_FOR_STAFF before persistence", async () => {
    const staffOnly = await new StaffOnboardingService(db).execute(context(), founder, {
      commandType: "ONBOARD_STAFF_RECORD_ONLY",
      idempotencyKey: key(),
      staff: { displayLabel: "Existing Greenfield Staff" },
    });
    const roleId = await access.createRole(context(), founder, {
      roleKey: `retired-provision-${suffix()}`,
      displayName: "Retired access provisioning",
      permissionKeys: ["workforce.availability.submit"],
    });
    const before = await graphCounts();
    let committed = false;
    const writer: AtomicWriter = { commit: () => { committed = true; return Promise.resolve([]); } };
    await expect(new StaffOnboardingService(db, writer, TEST_STAFF_PIN_PEPPER).execute(context(), founder, {
      commandType: "PROVISION_ACCESS_FOR_STAFF",
      idempotencyKey: key(),
      staffMemberId: staffOnly.staffMemberId,
      email: uniqueEmail("retired-provision"),
      assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }],
    } as never)).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });
    expect(committed).toBe(false);
    expect(await graphCounts()).toEqual(before);
  });
});

function context(): RequestContext {
  return {
    ...createRequestContext("development"),
    actor: founder ? { actorType: "user", actorId: founder.userId, subject: founder.externalSubject, email: founder.email } : undefined,
  } as RequestContext;
}
function suffix(): string { return crypto.randomUUID().replaceAll("-", "").slice(0, 12); }
function key(): string { return `idem-${crypto.randomUUID()}`; }
function uniqueEmail(prefix: string): string { return `${prefix}-${suffix()}@pino.invalid`; }
async function graphCounts() {
  const row = await db.prepare(`SELECT
    (SELECT count(*) FROM workforce_staff_members) staff,
    (SELECT count(*) FROM access_users) users,    (SELECT count(*) FROM access_role_assignments) assignments,
    (SELECT count(*) FROM workforce_staff_onboarding_commands) receipts`)
    .first<{ staff: number; users: number; assignments: number; receipts: number }>();
  return {
    staff: Number(row!.staff),
    users: Number(row!.users),    assignments: Number(row!.assignments),
    receipts: Number(row!.receipts),
  };
}