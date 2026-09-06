import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderLocalPasswordBootstrap, recoverFounderLocalPasswordIfRequested } from "../src/modules/access-control/application/bootstrap";
import { StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";

const db = env.DB;
const passwordPepper = "founder-bootstrap-test-pepper-000000000000000000000";
const founderPassword = "Founder-Greenfield-2026!";
const founderEmail = "founder-local@pino.invalid";

describe("greenfield Founder bootstrap", () => {
  it("provisions a local password credential before Founder login", async () => {
    const context = createRequestContext("development");
    const bootstrap = await ensureFounderLocalPasswordBootstrap(
      db,
      context,
      founderEmail,
      founderPassword,
      passwordPepper,
    );
    const credential = await db.prepare(`SELECT login_identifier,password_hash FROM access_staff_password_credentials WHERE user_id=?`)
      .bind(bootstrap.founderUserId).first<{ login_identifier: string; password_hash: string }>();
    expect(credential?.login_identifier).toBe(founderEmail);
    expect(credential?.password_hash).not.toContain(founderPassword);


    const login = await new StaffPasswordService(db, passwordPepper).login(context, {
      loginIdentifier: founderEmail,
      password: founderPassword,
    });
    expect(login.principal).toMatchObject({
      userId: bootstrap.founderUserId,
      staffMemberId: null,
      externalProvider: "local_password",
      email: founderEmail,
    });

    const recoveryPassword = "Founder-Recovered-2026!";
    const recoveryRef = "staging-recovery-543-test";
    await expect(recoverFounderLocalPasswordIfRequested(
      db, createRequestContext("production"), { loginIdentifier: founderEmail, password: recoveryPassword },
      recoveryPassword, recoveryRef, passwordPepper,
    )).rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_CONFIGURATION_UNAVAILABLE", httpStatus: 503 });

    const recovered = await recoverFounderLocalPasswordIfRequested(
      db, createRequestContext("staging"), { loginIdentifier: founderEmail, password: recoveryPassword },
      recoveryPassword, recoveryRef, passwordPepper,
    );
    expect(recovered).toEqual({ recovered: true, founderUserId: bootstrap.founderUserId });
    await expect(new StaffPasswordService(db, passwordPepper).resolve(login.token)).rejects.toMatchObject({
      code: "ACCESS_STAFF_PASSWORD_SESSION_INVALID",
    });
    await expect(new StaffPasswordService(db, passwordPepper).login(context, {
      loginIdentifier: founderEmail, password: founderPassword,
    })).rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });
    const recoveredLogin = await new StaffPasswordService(db, passwordPepper).login(context, {
      loginIdentifier: founderEmail, password: recoveryPassword,
    });
    expect(recoveredLogin.principal.userId).toBe(bootstrap.founderUserId);
    expect(await recoverFounderLocalPasswordIfRequested(
      db, createRequestContext("staging"), { loginIdentifier: founderEmail, password: recoveryPassword },
      recoveryPassword, recoveryRef, passwordPepper,
    )).toEqual({ recovered: false, founderUserId: bootstrap.founderUserId });
    const recoveryAudit = await db.prepare(`SELECT payload_json FROM audit_events WHERE action='ACCESS_FOUNDER_PASSWORD_RECOVERED'`).first<{ payload_json: string }>();
    expect(recoveryAudit?.payload_json).toContain(recoveryRef);
    expect(recoveryAudit?.payload_json).not.toContain(recoveryPassword);

    const concurrentRef = "staging-recovery-543-concurrent";
    const concurrent = await Promise.all(Array.from({ length: 3 }, () => recoverFounderLocalPasswordIfRequested(
      db, createRequestContext("staging"), { loginIdentifier: founderEmail, password: recoveryPassword },
      recoveryPassword, concurrentRef, passwordPepper,
    )));
    expect(concurrent.filter((result) => result.recovered)).toHaveLength(1);
    const concurrentAudit = await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='ACCESS_FOUNDER_PASSWORD_RECOVERED' AND json_extract(payload_json,'$.recoveryRef')=?`)
      .bind(concurrentRef).first<{ count: number }>();
    expect(concurrentAudit?.count).toBe(1);

    const role = await db.prepare(`SELECT 1 present FROM access_role_assignments a
      JOIN access_roles r ON r.id=a.role_id
      WHERE a.user_id=? AND r.role_key='founder' AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
      AND a.status='active' AND r.status='active' LIMIT 1`)
      .bind(bootstrap.founderUserId).first<{ present: number }>();
    expect(role?.present).toBe(1);
  });
});
