import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import {
  prepareNewStaffPasswordCredential,
  prepareStaffPasswordMaterial,
} from "../src/modules/access-control/application/staff-password-service";
import { teamAccess } from "../src/transport/http/routes/team-access";
import { teamAuth } from "../src/transport/http/routes/team-auth";

const db = env.DB;
const pepper = "test-password-pepper-that-is-at-least-thirty-two-characters";
const founderEmail = "local-founder@pino.invalid";
const at = "2026-09-03T11:00:00.000Z";
const context = createRequestContext("development");

async function localFounder() {
  const bootstrap = await ensureFounderBootstrap(db, context, founderEmail);
  const existing = await db.prepare(`SELECT user_id FROM access_staff_password_credentials WHERE user_id=?`)
    .bind(bootstrap.founderUserId).first();
  if (!existing) {
    const material = await prepareStaffPasswordMaterial(founderEmail, "founder-local-password", pepper);
    await db.batch([prepareNewStaffPasswordCredential(db, bootstrap.founderUserId, material, at)]);
  }
  return bootstrap;
}

function parseLogin(value: unknown): { data: { token: string; userId: string } } {
  if (!value || typeof value !== "object" || !("data" in value)) throw new Error("Invalid Team login payload");
  const data = (value).data;
  if (!data || typeof data !== "object" || !("token" in data) || !("userId" in data)) throw new Error("Invalid Team login data");
  const token = (data as { token: unknown }).token;
  const userId = (data as { userId: unknown }).userId;
  if (typeof token !== "string" || typeof userId !== "string") throw new Error("Invalid Team login fields");
  return { data: { token, userId } };
}

function parseAccess(value: unknown): { data: { userId: string; surface: string; displayName: string | null; staffProfile: { displayName: string } | null } } {
  if (!value || typeof value !== "object" || !("data" in value)) throw new Error("Invalid Team access payload");
  const data = (value).data;
  if (!data || typeof data !== "object" || !("userId" in data) || !("surface" in data)) throw new Error("Invalid Team access data");
  const userId = (data as { userId: unknown }).userId;
  const surface = (data as { surface: unknown }).surface;
  const displayName = (data as { displayName?: unknown }).displayName ?? null;
  const staffProfile = (data as { staffProfile?: unknown }).staffProfile ?? null;
  if (typeof userId !== "string" || typeof surface !== "string" || (displayName !== null && typeof displayName !== "string")) throw new Error("Invalid Team access fields");
  if (staffProfile !== null && (typeof staffProfile !== "object" || typeof (staffProfile as { displayName?: unknown }).displayName !== "string")) throw new Error("Invalid Team self profile");
  return { data: { userId, surface, displayName, staffProfile: staffProfile as { displayName: string } | null } };
}

describe("Team local authentication transport", () => {
  it("establishes a local password session and authorizes BO without a Cloudflare assertion", async () => {
    const bootstrap = await localFounder();
    const staffMemberId = createCanonicalId<"staff_member">();
    await db.batch([
      db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staffMemberId, "Văn Minh Trị", at, at),
      db.prepare(`UPDATE access_users SET staff_member_id=?, updated_at=? WHERE id=?`).bind(staffMemberId, at, bootstrap.founderUserId),
    ]);
    const authEnv = { DB: db, STAFF_PASSWORD_PEPPER: pepper } as Pick<Env, "DB" | "STAFF_PASSWORD_PEPPER">;
    const loginResponse = await teamAuth(new Request("https://core.pino.invalid/v1/team-auth/password/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: founderEmail, password: "founder-local-password" }),
    }), authEnv, context);
    if (!loginResponse) throw new Error("Team auth route did not match");
    expect(loginResponse.status).toBe(200);
    const login = parseLogin(await loginResponse.json());
    expect(login.data.userId).toBe(bootstrap.founderUserId);

    const accessResponse = await teamAccess(new Request("https://core.pino.invalid/v1/team/access/context", {
      headers: {
        authorization: `Bearer ${login.data.token}`,
        "x-pino-team-surface": "BO",
      },
    }), {
      ...env,
      APP_ENV: "development",
      STAFF_PASSWORD_PEPPER: pepper,
      PINO_BOOTSTRAP_FOUNDER_EMAIL: founderEmail,
    }, context);
    expect(accessResponse.status).toBe(200);
    const access = parseAccess(await accessResponse.json());
    expect(access.data).toMatchObject({
      userId: bootstrap.founderUserId,
      surface: "BO",
      displayName: "Văn Minh Trị",
      staffProfile: { displayName: "Văn Minh Trị", status: "active" },
    });
  });

  it("exposes session introspection and revokes on logout", async () => {
    await localFounder();
    const authEnv = { DB: db, STAFF_PASSWORD_PEPPER: pepper } as Pick<Env, "DB" | "STAFF_PASSWORD_PEPPER">;
    const loginResponse = await teamAuth(new Request("https://core.pino.invalid/v1/team-auth/password/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: founderEmail, password: "founder-local-password" }),
    }), authEnv, context);
    if (!loginResponse) throw new Error("Team auth route did not match");
    const login = parseLogin(await loginResponse.json());
    const authorization = `Bearer ${login.data.token}`;

    const session = await teamAuth(new Request("https://core.pino.invalid/v1/team-auth/session", {
      headers: { authorization },
    }), authEnv, context);
    expect(session?.status).toBe(200);

    const logout = await teamAuth(new Request("https://core.pino.invalid/v1/team-auth/logout", {
      method: "POST",
      headers: { authorization },
    }), authEnv, context);
    expect(logout?.status).toBe(200);
    await expect(teamAuth(new Request("https://core.pino.invalid/v1/team-auth/session", {
      headers: { authorization },
    }), authEnv, context)).rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_SESSION_INVALID" });
  });
});
