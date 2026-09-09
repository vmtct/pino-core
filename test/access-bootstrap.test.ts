import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";
import { StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";

const db = env.DB;
const context = () => createRequestContext("development");
const pepper = "access-bootstrap-test-password-pepper-000000000000";

describe("Founder access bootstrap", () => {
  it("fails closed, bootstraps local password once, and keeps provenance idempotent", async () => {
    await expect(ensureFounderLocalPasswordBootstrap(db, context(), undefined, "FounderPassword123!", pepper)).rejects.toMatchObject({
      code: "PLATFORM_INVALID_INPUT",
      httpStatus: 500,
    });
    await expect(ensureFounderLocalPasswordBootstrap(db, context(), "not-an-email", "FounderPassword123!", pepper)).rejects.toMatchObject({
      code: "PLATFORM_INVALID_INPUT",
      httpStatus: 500,
    });

    const empty = await db.prepare(`
      SELECT
        (SELECT count(*) FROM access_users) users,
        (SELECT count(*) FROM access_roles) roles,
        (SELECT count(*) FROM access_bootstrap_state) bootstrapRows
    `).first<{ users: number; roles: number; bootstrapRows: number }>();
    expect(empty).toEqual({ users: 0, roles: 0, bootstrapRows: 0 });
    const email = "first-founder@pino.invalid";
    const password = "FounderPassword123!";
    const bootstrap = await ensureFounderLocalPasswordBootstrap(db, context(), email, password, pepper);
    expect(bootstrap.created).toBe(true);
    expect(bootstrap.passwordCredentialCreated).toBe(true);


    const login = await new StaffPasswordService(db, pepper).login(context(), { loginIdentifier: email, password });
    expect(login.principal).toMatchObject({
      userId: bootstrap.founderUserId,
      staffMemberId: null,
      externalProvider: "local_password",
      email,
    });

    const retry = await ensureFounderLocalPasswordBootstrap(db, context(), "changed-after-bootstrap@pino.invalid", "DifferentPassword123!", pepper);
    expect(retry.created).toBe(false);
    expect(retry.passwordCredentialCreated).toBe(false);
    expect(retry.founderUserId).toBe(bootstrap.founderUserId);
    expect(retry.normalizedEmail).toBe(email);
    const events = await db.prepare(`
      SELECT action, count(*) count FROM audit_events WHERE action LIKE 'ACCESS_%' GROUP BY action ORDER BY action
    `).all<{ action: string; count: number }>();
    const byAction = new Map(events.results.map((row) => [row.action, Number(row.count)]));
    expect(byAction.get("ACCESS_PERMISSION_REGISTRY_CHANGED")).toBe(1);
    expect(byAction.get("ACCESS_ROLE_CREATED")).toBe(1);
    expect(byAction.get("ACCESS_ROLE_ASSIGNED")).toBe(1);
    expect(byAction.get("ACCESS_STAFF_PASSWORD_PROVISIONED")).toBe(1);
  });
});