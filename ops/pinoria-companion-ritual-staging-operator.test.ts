import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { StaffRegistrationService } from "../src/app/staff-registration-service";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { ensureRitualStagingOperator } from "./pinoria-companion-ritual-staging-operator";

const context = createRequestContext("staging");
const pepper = "ritual-test-pepper-at-least-thirty-two-characters";
const piiKey = "ritual-test-pii-key-at-least-thirty-two-characters";
const password = "synthetic-test-password";
const centerId = parseCanonicalId<"center">("019d1000-0001-7000-8000-000000000001");
const service = new StaffRegistrationService(env.DB, pepper, piiKey, env.STAFF_DOCUMENTS);
let founder: AccessPrincipal;
let roleId: CanonicalId<"access_role">;
const client = {
  status: () => service.publicIntakeState(),
  submit: (input: Parameters<StaffRegistrationService["submitPublic"]>[1]) => service.submitPublic(context, input),
};
const input = (email: string) => ({ db: env.DB, context, founder, roleId, centerId, email, password, teamStagingUrl: "",
  approveRegistration: (...args: Parameters<StaffRegistrationService["approve"]>) => service.approve(...args),
});

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(env.DB, context, "ritual-recovery-founder@pino.invalid");
  founder = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: "test", email: bootstrap.normalizedEmail };
  await env.DB.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at)
    VALUES(?,'ritual-recovery','Ritual Recovery','Asia/Ho_Chi_Minh','active',?,?)`)
    .bind(centerId, new Date().toISOString(), new Date().toISOString()).run();
  roleId = await new AccessService(env.DB).createRole(context, founder, {
    roleKey: "ritual-recovery-test", displayName: "Ritual Recovery", permissionKeys: ["pinoria.companion.ritual"],
  });
});

describe("staging ritual operator recovery using canonical registration", () => {
  it.each([false, true])("creates a password-backed operator and preserves intake enabled=%s", async (enabled) => {
    await service.setIntakeEnabled(context, founder, enabled);
    const args = input(`ritual-${enabled}@pino.invalid`);
    const first = await ensureRitualStagingOperator(args, client);
    expect(first.operatorTransition).toBe("MATERIALIZED");
    expect(await service.publicIntakeState()).toEqual({ enabled });
    const login = await new StaffPasswordService(env.DB, pepper).login(context, { loginIdentifier: args.email, password });
    expect(login.principal.userId).toBe(first.target.user_id);
    const access = new AccessService(env.DB);
    await expect(access.authorize(login.principal, "pinoria.companion.ritual", { centerId })).resolves.toBeUndefined();
    await expect(access.authorize(login.principal, "pinoria.companion.ritual", {
      centerId: parseCanonicalId<"center">("019d1000-0001-7000-8000-000000000099"),
    })).rejects.toBeDefined();
    const assignments = await env.DB.prepare("SELECT role_id,scope_type,scope_id FROM access_role_assignments WHERE user_id=? AND status='active'")
      .bind(first.target.user_id).all();
    expect(assignments.results).toEqual([{ role_id: roleId, scope_type: "CENTER", scope_id: centerId }]);
    const untouched = { status: vi.fn(), submit: vi.fn() };
    const state = await service.intakeState();
    const replay = await ensureRitualStagingOperator({ ...args, password: "" }, untouched);
    expect(replay).toEqual({ target: first.target, operatorTransition: "EXISTING" });
    expect(untouched.status).not.toHaveBeenCalled();
    expect(untouched.submit).not.toHaveBeenCalled();
    expect(await service.intakeState()).toEqual(state);
  });

  it("restores closed intake after submission failure and retries an already pending request", async () => {
    await service.setIntakeEnabled(context, founder, false);
    const args = input("ritual-retry@pino.invalid");
    await expect(ensureRitualStagingOperator(args, {
      ...client,
      async submit(submission) {
        await client.submit(submission);
        throw new Error("lost submission response");
      },
    })).rejects.toThrow("lost submission response");
    expect(await service.publicIntakeState()).toEqual({ enabled: false });
    expect((await service.listPending(founder)).filter(row => row.email === args.email)).toHaveLength(1);
    expect((await ensureRitualStagingOperator(args, client)).operatorTransition).toBe("MATERIALIZED");
    expect(await service.publicIntakeState()).toEqual({ enabled: false });
  });

  it("restores intake after approval failure, then approves the same pending request", async () => {
    await service.setIntakeEnabled(context, founder, false);
    const args = input("ritual-approval-retry@pino.invalid");
    const approval = vi.spyOn(StaffRegistrationService.prototype, "approve").mockRejectedValueOnce(new Error("approval unavailable"));
    try {
      await expect(ensureRitualStagingOperator(args, client)).rejects.toThrow("approval unavailable");
      expect(await service.publicIntakeState()).toEqual({ enabled: false });
    } finally { approval.mockRestore(); }
    expect((await ensureRitualStagingOperator(args, client)).operatorTransition).toBe("MATERIALIZED");
    expect(await service.publicIntakeState()).toEqual({ enabled: false });
  });

  it("attempts restoration when enabling commits but its response fails", async () => {
    await service.setIntakeEnabled(context, founder, false);
    const original = StaffRegistrationService.prototype.setIntakeEnabled.bind(service);
    const toggle = vi.spyOn(StaffRegistrationService.prototype, "setIntakeEnabled").mockImplementationOnce(async function (this: StaffRegistrationService, ...args) {
      await original(...args);
      throw new Error("lost enable response");
    });
    try {
      await expect(ensureRitualStagingOperator(input("ritual-enable@pino.invalid"), client)).rejects.toThrow("lost enable response");
      expect(await service.publicIntakeState()).toEqual({ enabled: false });
    } finally { toggle.mockRestore(); }
  });

  it("rejects missing canonical approval before changing intake or submitting", async () => {
    await service.setIntakeEnabled(context, founder, false);
    const untouched = { status: vi.fn(), submit: vi.fn() };
    const args: Parameters<typeof ensureRitualStagingOperator>[0] = input("ritual-no-approval@pino.invalid"); delete args.approveRegistration;
    await expect(ensureRitualStagingOperator(args, untouched)).rejects.toThrow("STAGING_CANONICAL_REGISTRATION_APPROVAL_REQUIRED");
    expect(untouched.status).not.toHaveBeenCalled();
    expect(untouched.submit).not.toHaveBeenCalled();
    expect(await service.publicIntakeState()).toEqual({ enabled: false });
  });

  it("rejects missing credentials and non-staging contexts before changing intake", async () => {
    const untouched = { status: vi.fn(), submit: vi.fn() };
    await expect(ensureRitualStagingOperator({ ...input("missing@pino.invalid"), password: "" }, untouched)).rejects.toThrow("STAGING_STAFF_PASSWORD_REQUIRED");
    await expect(ensureRitualStagingOperator({ ...input("prod@pino.invalid"), context: createRequestContext("production") }, untouched)).rejects.toThrow("STAGING_OPERATOR_ENVIRONMENT_REQUIRED");
    expect(untouched.status).not.toHaveBeenCalled();
    expect(untouched.submit).not.toHaveBeenCalled();
  });
});
