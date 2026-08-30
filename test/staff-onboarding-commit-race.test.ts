import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext, type RequestContext } from "../src/app/request-context";
import { StaffOnboardingService } from "../src/app/staff-onboarding-service";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import type { AccessPrincipal, VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import type { AtomicWriter } from "../src/platform/persistence/atomic-writer";

const db = env.DB;
const TEST_STAFF_PIN_PEPPER = "test-staff-pin-pepper-that-is-at-least-thirty-two-characters";
let access: AccessService;
let founder: AccessPrincipal;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, context(), "onboarding-race-founder@pino.invalid");
  access = new AccessService(db);
  founder = await access.resolvePrincipal(identity("onboarding-race-founder-subject", bootstrap.normalizedEmail));
});

describe("Workforce Staff Onboarding commit-time state guards", () => {
  it("aborts atomically when a role is archived after preflight but before the batch commits", async () => {
    const roleId = await access.createRole(context(), founder, {
      roleKey: `race-role-${suffix()}`,
      displayName: "Race Role",
      permissionKeys: ["workforce.availability.submit"],
    });
    const before = await graphCounts();
    const writer: AtomicWriter = {
      commit: async (statements) => {
        const at = new Date().toISOString();
        await db.prepare(`UPDATE access_roles SET status='archived',archived_at=?,updated_at=? WHERE id=?`)
          .bind(at, at, roleId).run();
        return db.batch(statements);
      },
    };

    await expect(new StaffOnboardingService(db, writer, TEST_STAFF_PIN_PEPPER).execute(context(), founder, {
      commandType: "ONBOARD_STAFF_WITH_ACCESS",
      idempotencyKey: key(),
      staff: { displayLabel: "Role Race Staff" },
      email: uniqueEmail("role-race"),
      assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }],
    })).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });

    expect(await graphCounts()).toEqual(before);
    const role = await db.prepare(`SELECT status FROM access_roles WHERE id=?`).bind(roleId).first<{ status: string }>();
    expect(role?.status).toBe("archived");
  });

  it("aborts atomically when an existing StaffMember is deactivated after preflight but before access provisioning commits", async () => {
    const roleId = await access.createRole(context(), founder, {
      roleKey: `race-staff-role-${suffix()}`,
      displayName: "Race Staff Role",
      permissionKeys: ["workforce.availability.submit"],
    });
    const staffOnly = await new StaffOnboardingService(db).execute(context(), founder, {
      commandType: "ONBOARD_STAFF_RECORD_ONLY",
      idempotencyKey: key(),
      staff: { displayLabel: "Staff State Race" },
    });
    const before = await graphCounts();
    const writer: AtomicWriter = {
      commit: async (statements) => {
        const at = new Date().toISOString();
        await db.prepare(`UPDATE workforce_staff_members SET status='inactive',updated_at=? WHERE id=?`)
          .bind(at, staffOnly.staffMemberId).run();
        return db.batch(statements);
      },
    };

    await expect(new StaffOnboardingService(db, writer, TEST_STAFF_PIN_PEPPER).execute(context(), founder, {
      commandType: "PROVISION_ACCESS_FOR_STAFF",
      idempotencyKey: key(),
      staffMemberId: staffOnly.staffMemberId,
      email: uniqueEmail("staff-state-race"),
      assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }],
    })).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });

    expect(await graphCounts()).toEqual(before);
    const staff = await db.prepare(`SELECT status FROM workforce_staff_members WHERE id=?`).bind(staffOnly.staffMemberId).first<{ status: string }>();
    expect(staff?.status).toBe("inactive");
    const linked = await db.prepare(`SELECT id FROM access_users WHERE staff_member_id=?`).bind(staffOnly.staffMemberId).first();
    expect(linked).toBeNull();
  });

  it("does not create a ghost Access link when the StaffMember disappears after preflight", async () => {
    const roleId = await access.createRole(context(), founder, {
      roleKey: `race-missing-staff-role-${suffix()}`,
      displayName: "Race Missing Staff Role",
      permissionKeys: ["workforce.availability.submit"],
    });
    const staffOnly = await new StaffOnboardingService(db).execute(context(), founder, {
      commandType: "ONBOARD_STAFF_RECORD_ONLY",
      idempotencyKey: key(),
      staff: { displayLabel: "Missing Staff Race" },
    });
    const before = await graphCounts();
    const writer: AtomicWriter = {
      commit: async (statements) => {
        await db.prepare(`DELETE FROM workforce_staff_members WHERE id=?`).bind(staffOnly.staffMemberId).run();
        return db.batch(statements);
      },
    };

    await expect(new StaffOnboardingService(db, writer, TEST_STAFF_PIN_PEPPER).execute(context(), founder, {
      commandType: "PROVISION_ACCESS_FOR_STAFF",
      idempotencyKey: key(),
      staffMemberId: staffOnly.staffMemberId,
      email: uniqueEmail("missing-staff-race"),
      assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }],
    })).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });

    expect(await graphCounts()).toEqual({ ...before, staff: before.staff - 1 });
    const staff = await db.prepare(`SELECT id FROM workforce_staff_members WHERE id=?`).bind(staffOnly.staffMemberId).first();
    expect(staff).toBeNull();
    const linked = await db.prepare(`SELECT id FROM access_users WHERE staff_member_id=?`).bind(staffOnly.staffMemberId).first();
    expect(linked).toBeNull();
  });
});

function context(): RequestContext {
  return {
    ...createRequestContext("development"),
    actor: founder ? { actorType: "user", actorId: founder.userId, subject: founder.externalSubject, email: founder.email } : undefined,
  } as RequestContext;
}

function identity(subject: string, email: string): VerifiedAccessIdentity {
  return { provider: "cloudflare_access", subject, email, issuer: "https://pino.cloudflareaccess.com", audience: ["bo"], expiresAt: 4_102_444_800 };
}

function suffix(): string { return crypto.randomUUID().replaceAll("-", "").slice(0, 12); }
function key(): string { return `idem-${crypto.randomUUID()}`; }
function uniqueEmail(prefix: string): string { return `${prefix}-${suffix()}@pino.invalid`; }

async function graphCounts() {
  const row = await db.prepare(`SELECT
    (SELECT count(*) FROM workforce_staff_members) staff,
    (SELECT count(*) FROM access_users) users,
    (SELECT count(*) FROM access_user_external_identities) identities,
    (SELECT count(*) FROM access_role_assignments) assignments,
    (SELECT count(*) FROM workforce_staff_onboarding_commands) receipts`)
    .first<{ staff: number; users: number; identities: number; assignments: number; receipts: number }>();
  return {
    staff: Number(row!.staff),
    users: Number(row!.users),
    identities: Number(row!.identities),
    assignments: Number(row!.assignments),
    receipts: Number(row!.receipts),
  };
}
