import test from "node:test";
import assert from "node:assert/strict";
import worker from "./core-production-release-smoke-worker.mjs";

function envWith(responder) {
  const seen = [];
  return {
    seen,
    env: {
      TEAM: {
        async fetch(request) {
          seen.push({ url: request.url, method: request.method, cookie: request.headers.get("cookie"), body: await request.clone().text() });
          return responder(request, seen.length);
        },
      },
    },
  };
}

const smokeRequest = () => new Request("http://127.0.0.1/smoke", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ founderEmail: "founder@example.com", founderPassword: "correct-horse-battery-staple" }),
});

test("release smoke authenticates Founder and reads BO context through TEAM service binding", async () => {
  const { env, seen } = envWith((_request, call) => call === 1
    ? Response.json({ data: { userId: "founder-user" } }, { status: 200, headers: { "set-cookie": "pino_staff_password_session=session-token; Path=/; HttpOnly" } })
    : Response.json({ data: { centers: [] } }, { status: 200 }));
  const response = await worker.fetch(smokeRequest(), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { data: { founderUserId: "founder-user", contextOk: true } });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].url, "https://bo.pinohouse.art/api/staff-auth/login");
  assert.equal(seen[0].method, "POST");
  assert.match(seen[0].body, /founder@example\.com/);
  assert.equal(seen[1].url, "https://bo.pinohouse.art/api/bo/context");
  assert.equal(seen[1].cookie, "pino_staff_password_session=session-token");
});

test("release smoke fails closed when BO context is non-200", async () => {
  const { env, seen } = envWith((_request, call) => call === 1
    ? Response.json({ data: { userId: "founder-user" } }, { status: 200, headers: { "set-cookie": "pino_staff_password_session=session-token; Path=/; HttpOnly" } })
    : Response.json({ error: "ACCESS_BOOTSTRAP_CONFLICT" }, { status: 409 }));
  const response = await worker.fetch(smokeRequest(), env);
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "CORE_PRODUCTION_RELEASE_SMOKE_FAIL" });
  assert.equal(seen.length, 2);
});

test("release smoke fails closed when Founder authentication fails", async () => {
  const { env, seen } = envWith(() => Response.json({ error: "FORBIDDEN" }, { status: 403 }));
  const response = await worker.fetch(smokeRequest(), env);
  assert.equal(response.status, 500);
  assert.equal(seen.length, 1);
});
