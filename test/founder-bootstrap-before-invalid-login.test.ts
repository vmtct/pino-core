import { env } from "cloudflare:test";
import { expect, test } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { teamAuth } from "../src/transport/http/routes/team-auth";

const db = env.DB;
const pepper = "test-password-pepper-that-is-at-least-thirty-two-characters";
const founderEmail = "clean-reset-founder@pino.invalid";

test("Founder password bootstrap completes before an invalid login is rejected", async () => {
  const authEnv = {
    DB: db,
    STAFF_PASSWORD_PEPPER: pepper,
    PINO_BOOTSTRAP_FOUNDER_EMAIL: founderEmail,
    PINO_BOOTSTRAP_FOUNDER_PASSWORD: "clean-reset-bootstrap-password",
  } as Pick<Env, "DB" | "STAFF_PASSWORD_PEPPER"> & {
    PINO_BOOTSTRAP_FOUNDER_EMAIL: string;
    PINO_BOOTSTRAP_FOUNDER_PASSWORD: string;
  };

  await expect(teamAuth(new Request("https://core.pino.invalid/v1/team-auth/password/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "intentional-probe@invalid.invalid", password: "wrong-password" }),
  }), authEnv, createRequestContext("development"))).rejects.toMatchObject({
    code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS",
  });

  const bootstrap = await db.prepare(`
    SELECT founder_user_id,normalized_email
    FROM access_bootstrap_state
    WHERE bootstrap_key='founder-v1'
  `).first<{ founder_user_id: string; normalized_email: string }>();
  expect(bootstrap?.normalized_email).toBe(founderEmail);
  const credential = await db.prepare(`SELECT 1 present FROM access_staff_password_credentials WHERE user_id=?`)
    .bind(bootstrap!.founder_user_id).first<{ present: number }>();
  expect(credential?.present).toBe(1);
});
