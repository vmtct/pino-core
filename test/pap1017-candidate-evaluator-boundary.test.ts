// PAP-1017 · Production Preflight. Synthetic identity fixture against disposable D1 only.
import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { asPublicAnonymousRequestContext, createRequestContext } from "../src/app/request-context";
import { StaffRegistrationService } from "../src/app/staff-registration-service";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";
import { StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { executeWorkforcePasswordRequest, executeWorkforceRequest } from "../src/transport/workforce/workforce-transport";

const founderEmail = "pap1017-evaluator-founder@pino.invalid";
const staffEmail = "pap1017-evaluator-staff@pino.invalid";
const password = "Synthetic-Evaluator-Boundary-Only-26!";
const pepper = "pap1017-evaluator-boundary-pepper-00000";
const registrationKey = "pap1017-evaluator-boundary-pii-key-00000";

it("allows a registered Staff password session without admitting an unprovisioned Access identity", async () => {
  const context = createRequestContext("production");
  const db = env.DB;
  const runtime = { ...env, APP_ENV: "production", STAFF_PASSWORD_PEPPER: pepper } as Env;
  const passwords = new StaffPasswordService(db, pepper);
  const access = new AccessService(db);
  const registration = new StaffRegistrationService(db, pepper, registrationKey);

  await ensureFounderLocalPasswordBootstrap(db, context, founderEmail, password, pepper);
  const center = await ensureInitialCenter(new D1CenterRepository(db));
  const founder = await passwords.login(context, { loginIdentifier: founderEmail, password });
  const role = await access.createRole(context, founder.principal, {
    roleKey: "pap1017-evaluator-boundary-staff",
    displayName: "PAP-1017 Evaluator Boundary Staff",
    permissionKeys: ["staff.schedule.view_self"],
  });
  await registration.setIntakeEnabled(context, founder.principal, true);
  await registration.submitPublic(asPublicAnonymousRequestContext(context), {
    selectedCenterId: center.id, displayLabel: "PAP-1017 Evaluator Boundary Staff",
    email: staffEmail, password, gender: null, mobile: null, dateOfBirth: null,
    currentAddress: null, governmentIdNumber: null, bankName: null, bankAccountNumber: null,
    bankAccountHolder: null, bankBranch: null, governmentIdFront: null, governmentIdBack: null,
  });
  const pending = (await registration.listPending(founder.principal)).find(row => row.email === staffEmail);
  expect(pending).toBeDefined();
  await registration.approve(context, founder.principal, pending!.id, {
    idempotencyKey: "pap1017-evaluator-boundary-staff",
    assignments: [{ roleId: role, scopeType: "CENTER", scopeId: center.id }],
    pinoriaIdentity: { mode: "CREATE_STAFF_ONLY_PERSON" },
  });
  await registration.setIntakeEnabled(context, founder.principal, false);
  const staff = await passwords.login(context, { loginIdentifier: staffEmail, password });
  try {
    expect(staff.principal.externalProvider).toBe("local_password");
    const request = { method: "GET", path: "/context" };
    expect(await executeWorkforcePasswordRequest(runtime, request, staff.token)).toMatchObject({ status: 200 });

    const external = await executeWorkforceRequest(runtime, request, {
      provider: "cloudflare_access",
      email: staffEmail,
      subject: "synthetic-unprovisioned-access-subject",
      issuer: "https://test.cloudflareaccess.com",
      audience: [],
      expiresAt: Math.floor(Date.now() / 1000) + 300,
    });
    expect(external).toMatchObject({ status: 403, body: { error: { code: "ACCESS_PRINCIPAL_UNKNOWN" } } });
    const identities = await db.prepare("SELECT COUNT(*) n FROM access_user_external_identities WHERE user_id=?")
      .bind(staff.principal.userId).first<number>("n");
    expect(identities).toBe(0);
  } finally {
    await passwords.revoke(staff.token);
    await passwords.revoke(founder.token);
  }
}, 60000);
