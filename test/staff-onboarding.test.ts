import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { StaffOnboardingService, type StaffOnboardingCommand } from "../src/app/staff-onboarding-service";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";
import {
  prepareNewStaffPasswordCredential,
  prepareStaffPasswordMaterial,
  StaffPasswordService,
} from "../src/modules/access-control/application/staff-password-service";
import { prepareNewStaffPinCredential } from "../src/modules/access-control/application/staff-pin-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const passwordPepper = "onboarding-password-pepper-000000000000000000000";
const pinPepper = "onboarding-pin-pepper-00000000000000000000000000";
const founderEmail = "onboarding-greenfield-founder@pino.invalid";
const founderPassword = "Founder-Onboarding-Greenfield-2026!";
let founder: AccessPrincipal;

beforeAll(async () => {
  const context = createRequestContext("development");
  await ensureFounderLocalPasswordBootstrap(
    db,
    context,
    founderEmail,
    founderPassword,
    passwordPepper,
  );
  founder = (
    await new StaffPasswordService(db, passwordPepper).login(context, {
      loginIdentifier: founderEmail,
      password: founderPassword,
    })
  ).principal;
});

describe("greenfield Workforce Staff Onboarding", () => {
  it("keeps direct BO onboarding bounded to Staff record only", async () => {
    const before = await counts();
    const result = await service().execute(createRequestContext("development"), founder, {
      commandType: "ONBOARD_STAFF_RECORD_ONLY",
      idempotencyKey: key(),
      staff: { displayLabel: "Record Only", department: "Music", mobile: "0901234567" },
    });
    const after = await counts();

    expect(result).toMatchObject({
      commandType: "ONBOARD_STAFF_RECORD_ONLY",
      accessState: "NOT_PROVISIONED",
      assignmentIds: [],
    });
    expect(after.staff).toBe(before.staff + 1);
    expect(after.users).toBe(before.users);
    expect(after.passwordCredentials).toBe(before.passwordCredentials);
    const person = await db.prepare(`SELECT p.full_name,p.mobile FROM person_staff_member_links l JOIN persons p ON p.id=l.person_id WHERE l.staff_member_id=?`).bind(result.staffMemberId).first<{ full_name:string|null; mobile:string|null }>();
    expect(person).toEqual({ full_name: "Record Only", mobile: "+84901234567" });
    const staffColumns = await db.prepare("PRAGMA table_info(workforce_staff_members)").all<{name:string}>();
    expect(staffColumns.results.some(column => column.name === "mobile")).toBe(false);
  });

  it("retires direct Staff-plus-Access onboarding without mutation", async () => {
    const before = await counts();
    const command = {
      commandType: "ONBOARD_STAFF_WITH_ACCESS",
      idempotencyKey: key(),
      staff: { displayLabel: "Legacy Access", department: "Art" },
      email: uniqueEmail("legacy-onboard"),
      assignments: [
        {
          roleId: createCanonicalId<"access_role">(),
          scopeType: "GLOBAL",
          scopeId: null,
        },
      ],
    } as unknown as StaffOnboardingCommand;

    await expect(service().execute(createRequestContext("development"), founder, command))
      .rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });
    expect(await counts()).toEqual(before);
  });

  it("retires later direct Access provisioning without mutation", async () => {
    const targetStaff = createCanonicalId<"staff_member">();
    const at = new Date().toISOString();
    await db.prepare(`INSERT INTO workforce_staff_members(
      id,display_label,status,created_at,updated_at
    ) VALUES(?,'Existing Staff','active',?,?)`).bind(targetStaff, at, at).run();
    const before = await counts();
    const command = {
      commandType: "PROVISION_ACCESS_FOR_STAFF",
      idempotencyKey: key(),
      staffMemberId: targetStaff,
      email: uniqueEmail("legacy-provision"),
      assignments: [
        {
          roleId: createCanonicalId<"access_role">(),
          scopeType: "GLOBAL",
          scopeId: null,
        },
      ],
    } as unknown as StaffOnboardingCommand;

    await expect(service().execute(createRequestContext("development"), founder, command))
      .rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });
    expect(await counts()).toEqual(before);
  });

  it("retires Staff PIN reset without credential mutation", async () => {
    const target = await seedPasswordBackedStaff("reset");
    const before = await pinCredential(target.userId);
    const command = {
      commandType: "RESET_STAFF_PIN",
      idempotencyKey: key(),
      userId: target.userId,
    } as unknown as StaffOnboardingCommand;

    await expect(service().execute(createRequestContext("development"), founder, command))
      .rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });
    expect(await pinCredential(target.userId)).toEqual(before);
  });

  it("retires Founder-target Staff PIN reset before target-specific mutation", async () => {
    const command = {
      commandType: "RESET_STAFF_PIN",
      idempotencyKey: key(),
      userId: founder.userId,
    } as unknown as StaffOnboardingCommand;

    await expect(service().execute(createRequestContext("development"), founder, command))
      .rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });
  });

  it("retires PIN reset even for a Staff user without local password authority", async () => {
    const userId = createCanonicalId<"access_user">();
    const staffMemberId = createCanonicalId<"staff_member">();
    const at = new Date().toISOString();
    await db.batch([
      db.prepare(`INSERT INTO workforce_staff_members(
        id,display_label,status,created_at,updated_at
      ) VALUES(?,'No Password','active',?,?)`).bind(staffMemberId, at, at),
      db.prepare(`INSERT INTO access_users(
        id,staff_member_id,status,created_at,updated_at
      ) VALUES(?,?,'active',?,?)`).bind(userId, staffMemberId, at, at),
    ]);

    const command = {
      commandType: "RESET_STAFF_PIN",
      idempotencyKey: key(),
      userId,
    } as unknown as StaffOnboardingCommand;
    await expect(service().execute(createRequestContext("development"), founder, command))
      .rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });
  });
});

function service() {
  return new StaffOnboardingService(db);
}

function key() {
  return `greenfield-onboarding-${crypto.randomUUID()}`;
}

function uniqueEmail(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}@pino.invalid`;
}

async function seedPasswordBackedStaff(prefix: string) {
  const userId = createCanonicalId<"access_user">();
  const staffMemberId = createCanonicalId<"staff_member">();
  const email = uniqueEmail(prefix);
  const at = new Date().toISOString();
  const material = await prepareStaffPasswordMaterial(
    email,
    "Password-Backed-Staff-2026!",
    passwordPepper,
  );
  const pin = await prepareNewStaffPinCredential(
    db,
    userId,
    email,
    "135790",
    pinPepper,
    at,
    "ACTIVE",
  );
  await db.batch([
    db.prepare(`INSERT INTO workforce_staff_members(
      id,display_label,status,email,created_at,updated_at
    ) VALUES(?,?,'active',?,?,?)`).bind(staffMemberId, prefix, email, at, at),
    db.prepare(`INSERT INTO access_users(
      id,staff_member_id,status,created_at,updated_at
    ) VALUES(?,?,'active',?,?)`).bind(userId, staffMemberId, at, at),
    prepareNewStaffPasswordCredential(db, userId, material, at),
    pin.statement,
  ]);
  return { userId, staffMemberId, email };
}

async function pinCredential(userId: string) {
  return db.prepare(`SELECT
    pin_hash,pin_salt,credential_state,version,updated_at
    FROM access_staff_pin_credentials WHERE user_id=?`)
    .bind(userId)
    .first();
}

async function counts() {
  const row = await db.prepare(`SELECT
    (SELECT count(*) FROM workforce_staff_members) staff,
    (SELECT count(*) FROM access_users) users,
    (SELECT count(*) FROM access_staff_password_credentials) passwordCredentials`)
    .first<{ staff: number; users: number; passwordCredentials: number }>();
  return {
    staff: Number(row!.staff),
    users: Number(row!.users),
    passwordCredentials: Number(row!.passwordCredentials),
  };
}
