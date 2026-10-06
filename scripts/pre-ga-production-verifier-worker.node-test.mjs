import test from "node:test";
import assert from "node:assert/strict";
import worker from "./pre-ga-production-verifier-worker.mjs";

const input = {
  founderEmail: "founder@example.com",
  founderPassword: "founder-password",
  staffPassword: "unused-password",
  runId: "release-smoke-test",
  localDate: "2026-10-06",
};

function envWithContext(status, body) {
  return {
    TEAM: {
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === "/api/staff-auth/login") {
          return Response.json(
            { data: { userId: "founder-user", staffMemberId: null, email: input.founderEmail } },
            { status: 200, headers: { "set-cookie": "pino_staff_password_session=test-session; Path=/; HttpOnly" } },
          );
        }
        if (url.pathname === "/api/bo/context") {
          if (status === 204) return new Response(null, { status });
          return Response.json(body, { status });
        }
        if (url.pathname === "/api/bo/workforce/staff-registration-settings") {
          return Response.json({ data: { enabled: true } }, { status: 200 });
        }
        throw new Error(`unexpected request: ${url.pathname}`);
      },
    },
  };
}

async function prepare(env) {
  return worker.fetch(new Request("http://127.0.0.1/prepare", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  }), env);
}

test("prepare accepts only exact verified Founder BO context", async () => {
  const response = await prepare(envWithContext(200, {
    data: {
      userId: "founder-user",
      staffMemberId: null,
      email: input.founderEmail,
      surface: "BO",
      entitled: true,
    },
  }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data.boContextVerified, true);
  assert.equal(body.data.founderUserId, "founder-user");
});

for (const [name, status, body] of [
  ["malformed HTTP 200", 200, { data: { entitled: true } }],
  ["HTTP 202", 202, { data: { userId: "founder-user", email: input.founderEmail, surface: "BO", entitled: true } }],
  ["HTTP 204", 204, null],
]) {
  test(`prepare rejects ${name} BO context`, async () => {
    const response = await prepare(envWithContext(status, body));
    assert.equal(response.status, 500);
  });
}
