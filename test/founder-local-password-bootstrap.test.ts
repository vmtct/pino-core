import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";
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

    const role = await db.prepare(`SELECT 1 present FROM access_role_assignments a
      JOIN access_roles r ON r.id=a.role_id
      WHERE a.user_id=? AND r.role_key='founder' AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
      AND a.status='active' AND r.status='active' LIMIT 1`)
      .bind(bootstrap.founderUserId).first<{ present: number }>();
    expect(role?.present).toBe(1);
  });
});
