import test from "node:test";
import assert from "node:assert/strict";
import { assessStagingTestAdmission } from "./staging-test-isolation-preflight.mjs";

const D1 = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const make = () => ({
  observedAt: "2026-10-24T05:00:00Z",
  expectedStagingD1Id: D1,
  workers: [
    {name: "pino-core-staging", bindings: [
      {type: "plain_text", name: "APP_ENV", text: "staging"},
      {type: "d1", name: "DB", id: D1},
      {type: "r2_bucket", name: "MEDIA", bucket_name: "pino-media-staging"}
    ]},
    {name: "pino-team-os-staging", bindings: [
      {type: "service", name: "PINO_CORE", service: "pino-core-staging"},
      {type: "service", name: "PINO_BO_CORE", service: "pino-core-staging"}
    ]},
    {name: "pino-web-staging", bindings: [
      {type: "service", name: "PINO_CORE_PUBLIC", service: "pino-core-staging"}
    ]}
  ]
});

test("safe metadata only permits a static precheck, not writes", () => {
  const r = assessStagingTestAdmission(make(), { mode: "write" });
  assert.equal(r.status, "STATIC_PRECHECK_ONLY");
  assert.equal(r.environmentSafe, true);
  assert.equal(r.outboundSafe, true);
  assert.equal(r.writeTestAuthorized, false);
  assert.equal(r.requiresRuntimeAndAclProof, true);
  assert.equal(r.productionMutation, false);
});

test("realistic staging email/SMS bindings block write automation but not metadata-only read assessment", () => {
  const s = make();
  s.workers[1].bindings.push({ type: "send_email", name: "PINO_STAFF_PASSWORD_EMAIL" });
  s.workers[0].bindings.push({ type: "secret_text", name: "SPEEDSMS_ACCESS_TOKEN" });
  assert.equal(assessStagingTestAdmission(s, { mode: "write" }).status, "HOLD_OUTBOUND");
  const read = assessStagingTestAdmission(s, { mode: "read" });
  assert.equal(read.status, "STATIC_PRECHECK_ONLY");
  assert.equal(read.outboundSafe, false);
});

test("production core service or production database is always blocked", () => {
  const s = make();
  s.workers[1].bindings[0].service = "pino-core";
  assert.equal(assessStagingTestAdmission(s).status, "HOLD_ENVIRONMENT");
  const t = make();
  t.workers[0].bindings[1].id = "2f26900d-ffa0-40aa-9d4e-01b72eb4bd71";
  assert.equal(assessStagingTestAdmission(t).status, "HOLD_ENVIRONMENT");
  const u = make();
  u.workers[0].bindings[2].bucket_name = "pino-media";
  assert.equal(assessStagingTestAdmission(u).status, "HOLD_ENVIRONMENT");
});

test("missing worker, missing source, duplicate binding and malformed provenance fail closed", () => {
  const s = make(); s.workers.pop();
  assert.equal(assessStagingTestAdmission(s).status, "HOLD_ENVIRONMENT");
  const t = make(); t.workers[1].bindings.push(t.workers[1].bindings[0]);
  assert.equal(assessStagingTestAdmission(t).status, "HOLD_ENVIRONMENT");
  const u = make(); delete u.observedAt;
  assert.throws(() => assessStagingTestAdmission(u), /provenance/);
});

test("unexpected production targeting cannot be excused by a read-only mode", () => {
  const s = make();
  s.workers[2].bindings[0].service = "pino-core";
  const r = assessStagingTestAdmission(s, { mode: "read" });
  assert.equal(r.status, "HOLD_ENVIRONMENT");
});


test("snapshot cannot self-certify a production D1 UUID as the expected staging database", () => {
  const s = make();
  s.expectedStagingD1Id = "2f26900d-ffa0-40aa-9d4e-01b72eb4bd71";
  s.workers[0].bindings[1].id = s.expectedStagingD1Id;
  assert.throws(() => assessStagingTestAdmission(s), /pinned audited staging D1 identity/);
});
