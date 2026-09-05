import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import {
  prepareNewStaffPasswordCredential,
  prepareStaffPasswordMaterial,
  StaffPasswordService,
} from "../src/modules/access-control/application/staff-password-service";
import { StaffPinService } from "../src/modules/access-control/application/staff-pin-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const passwordPepper = "greenfield-password-test-pepper-000000000000000000";
const pinPepper = "greenfield-pin-test-pepper-0000000000000000000000";
const at = "2026-09-04T01:00:00.000Z";
const context = createRequestContext("development");

async function seedLocalStaff(email: string, password: string) {
  const userId = createCanonicalId<"access_user">();
  const staffMemberId = createCanonicalId<"staff_member">();
  const material = await prepareStaffPasswordMaterial(email, password, passwordPepper);
  await db.batch([
    db.prepare(`INSERT INTO workforce_staff_members(
      id,display_label,status,email,created_at,updated_at
    ) VALUES(?,?,'active',?,?,?)`).bind(staffMemberId, email, email, at, at),
    db.prepare(`INSERT INTO access_users(
      id,staff_member_id,status,created_at,updated_at
    ) VALUES(?,?,'active',?,?)`).bind(userId, staffMemberId, at, at),
    prepareNewStaffPasswordCredential(db, userId, material, at),
  ]);
  return { userId, staffMemberId };
}

describe("greenfield Staff PIN", () => {
  it("configures PIN only after local-password authentication", async () => {
    const password = "greenfield-password-auth";
    const email = `pin-${crypto.randomUUID()}@pino.invalid`;
    const seeded = await seedLocalStaff(email, password);
    const passwordLogin = await new StaffPasswordService(db, passwordPepper, () => new Date(at)).login(context, {
      loginIdentifier: email,
      password,
    });
    const pins = new StaffPinService(db, pinPepper, () => new Date(at));

    await expect(pins.status(passwordLogin.principal)).resolves.toMatchObject({
      userId: seeded.userId,
      state: "NOT_CONFIGURED",
    });
    await expect(pins.configureOwn(context, passwordLogin.principal, { pin: "135790" })).resolves.toMatchObject({
      userId: seeded.userId,
      state: "ACTIVE",
      version: 1,
    });
    await expect(pins.status(passwordLogin.principal)).resolves.toMatchObject({ state: "ACTIVE" });
    await expect(pins.login(context, { loginIdentifier: email, pin: "135790" })).resolves.toMatchObject({
      principal: { userId: seeded.userId, externalProvider: "staff_pin" },
    });
    await expect(pins.configureOwn(context, passwordLogin.principal, { pin: "246810" })).rejects.toMatchObject({
      code: "PLATFORM_CONFLICT",
    });
  });
});
