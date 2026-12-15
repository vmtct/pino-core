import assert from "node:assert/strict";
import { test } from "node:test";
import { IapApplicationAdmission, IAP_STAGING_ORIGIN as origin } from "../src/modules/access-control/application/iap-application-admission";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";

const day = 86400000;
const start = Date.parse("2026-12-15T04:00:00Z");
const principal: AccessPrincipal = {
  userId: "synthetic-founder" as AccessPrincipal["userId"], staffMemberId: null,
  externalProvider: "local_password", externalSubject: "synthetic-only", email: "founder@example.invalid",
};
const token = "synthetic-core-session-not-a-real-token";

async function fixture(environment = "staging", expiry = start + 30 * day) {
  let now = start, revoked = false, active = true, founder = true, change = false, calls = 0;
  let reads = 0, revokes = 0;
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const password = {
    login() { calls++; return Promise.resolve({ token, principal, expiresAt: new Date(expiry).toISOString(), passwordChangeRequired: change }); },
    status(t: string) { reads++; assert.equal(t, token); if (revoked || !active || now >= expiry) return Promise.reject(Error("Core denied")); return Promise.resolve({ principal, passwordChangeRequired: change }); },
    revoke(t: string) { assert.equal(t, token); revokes++; revoked = true; return Promise.resolve(); },
  };
  const auth = { authorizeFounderHo(p: AccessPrincipal) { assert.equal(p, principal); return founder ? Promise.resolve() : Promise.reject(Error("Founder denied")); } };
  const app = new IapApplicationAdmission(environment, password, auth, key, () => new Date(now));
  return { app, login: () => app.login(origin, { email: principal.email, password: "synthetic fixture only" }),
    now: (n: number) => { now = n; }, active: (b: boolean) => { active = b; },
    founder: (b: boolean) => { founder = b; }, change: (b: boolean) => { change = b; },
    counts: () => ({ calls, reads, revokes }), key };
}

void test("Founder login issues only sealed IAP envelope, status is read-only", async () => {
  const f = await fixture(); const v = await f.login();
  assert.equal(v.userId, principal.userId); assert.equal(v.expiresAt, new Date(start + day).toISOString());
  assert.match(v.session, /^iap1\./); assert.ok(!v.session.includes(token)); assert.equal("token" in v, false);
  const status = await f.app.status(origin, v.session);
  assert.deepEqual(status, { userId: v.userId, email: v.email, expiresAt: v.expiresAt });
  assert.deepEqual(f.counts(), { calls: 1, reads: 1, revokes: 0 });
});
void test("Core shorter expiry caps IAP expiry", async () => {
  const f = await fixture("staging", start + 60000); const v = await f.login();
  assert.equal(v.expiresAt, new Date(start + 60000).toISOString());
});
void test("wrong environment and origin deny before credentials", async () => {
  const p = await fixture("production"); await assert.rejects(p.login()); assert.equal(p.counts().calls, 0);
  const f = await fixture(); await assert.rejects(f.app.login("https://founder.pinohouse.art", {email:"fixture@example.invalid",password:"fixture"})); assert.equal(f.counts().calls,0);
});
void test("non-Founder or forced-change issuance revokes newly issued session", async () => {
  const f = await fixture(); f.founder(false); await assert.rejects(f.login()); assert.equal(f.counts().revokes,1);
  const p = await fixture(); p.change(true); await assert.rejects(p.login()); assert.equal(p.counts().revokes,1);
});
void test("direct Team bearer, wrong audience/origin, tamper and distinct key deny", async () => {
  const f = await fixture(); const v = await f.login(); const parts=v.session.split(".");
  const tampered=parts[0]+"."+parts[1]+"."+(parts[2]![0]==="A"?"B":"A")+parts[2]!.slice(1);
  for (const [o,t] of [[origin,token],["https://founder.pinohouse.art",v.session],[origin,tampered],[origin,"iap2."+parts.slice(1).join(".")]]) {
    await assert.rejects(f.app.status(o!,t!));
  }
  const other = await fixture(); await assert.rejects(other.app.status(origin,v.session));
  assert.equal(f.counts().reads,0); assert.equal(other.counts().reads,0);
});
void test("fresh Founder, active user, forced change and expiry checks", async () => {
  const f = await fixture(); const v = await f.login();
  f.founder(false); await assert.rejects(f.app.status(origin,v.session)); f.founder(true);
  f.active(false); await assert.rejects(f.app.status(origin,v.session)); f.active(true);
  f.change(true); await assert.rejects(f.app.status(origin,v.session)); f.change(false);
  f.now(start+day); await assert.rejects(f.app.status(origin,v.session));
  assert.equal(f.counts().revokes,0);
});
void test("logout revokes canonical session and prevents reuse", async () => {
  const f = await fixture(); const v=await f.login(); f.founder(false);
  assert.deepEqual(await f.app.logout(origin,v.session),{revoked:true});
  f.founder(true); await assert.rejects(f.app.status(origin,v.session));
  assert.equal(f.counts().revokes,1);
});
void test("expired envelope can revoke its underlying Core session but never authorize", async () => {
  const f = await fixture(); const v=await f.login(); f.now(start+day+1);
  await assert.rejects(f.app.status(origin,v.session));
  await f.app.logout(origin,v.session); assert.equal(f.counts().revokes,1);
});
