// PAP-1406 / PAP-220 — BO Center-only Staff Registration read transport.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanonicalId } from "../src/platform/ids/canonical-id.ts";
import { dispatchStaffCenterRegistrationReadTransport } from "../src/transport/bo/staff-center-registration-read-transport.ts";

const centerA = createCanonicalId();
const centerB = createCanonicalId();
const requestId = createCanonicalId();
const userId = createCanonicalId();
const root = "workforce/staff-center-registration-requests";
const row = {
  id: requestId,
  center_id: centerA,
  display_label: "Synthetic Applicant",
  submitted_at: "2026-11-05T00:00:00.000Z",
  version: 1,
};
const view = {
  id: requestId, centerId: centerA, displayLabel: row.display_label,
  submittedAt: row.submitted_at, version: 1,
};
function setup({ grants = [centerA], failGrant = false, rows = [row] } = {}) {
  const queries = [];
  let acl = 0;
  const env = { DB: { prepare(sql) {
    return { bind(...params) {
      queries.push({ sql, params });
      return { all: async () => ({ results: rows }), first: async () => rows[0] ?? null };
    } };
  } } };
  const access = {
    getAuthorizedBoFeatureCenterScope: async (_, permission) => {
      acl++;
      assert.equal(permission, "staff.record.view");
      if (failGrant) throw Object.assign(new Error("Denied"), { httpStatus: 403 });
      return { global: false, centerIds: grants };
    },
  };
  const principal = { userId };
  const call = (request) => dispatchStaffCenterRegistrationReadTransport(env, access, principal, request);
  return { call, queries, aclCalls: () => acl };
}
const get = (path, centerId = centerA) => ({ method: "GET", path, resource: { centerId } });

test("PAP-1406: BO Center list and detail return only pending limited fields", async () => {
  const { call, queries, aclCalls } = setup();
  assert.deepEqual(await call(get("/" + root + "/")), { status: 200, body: { data: [view] } });
  assert.deepEqual(await call(get(root + "/" + requestId)), { status: 200, body: { data: view } });
  assert.equal(aclCalls(), 2);
  assert.equal(queries.length, 2);
  assert.deepEqual(queries[0].params, [centerA, 50]);
  assert.deepEqual(queries[1].params, [requestId, centerA]);
  assert.equal(JSON.stringify([view]).includes("government_id"), false);
  assert.equal(JSON.stringify([view]).includes("access_user"), false);
});

test("PAP-1406: cross-Center and denied ACL fail before application read", async () => {
  for (const options of [{ grants: [centerA] }, { failGrant: true }]) {
    const { call, queries } = setup(options);
    await assert.rejects(call(get(root, centerB)), { httpStatus: 403 });
    await assert.rejects(call(get(root + "/" + requestId, centerB)), { httpStatus: 403 });
    assert.equal(queries.length, 0);
  }
});

test("PAP-1406: no Center inference, no GET body, no extra resource, no mutations", async () => {
  const { call, queries } = setup();
  const cases = [
    { method: "GET", path: root },
    { method: "GET", path: root, resource: { centerId: centerA, pathId: createCanonicalId() } },
    { ...get(root), body: { centerId: centerA } },
    { ...get(root), method: "POST" },
    { ...get(root), method: "DELETE" },
    get(root + "/not-valid"),
  ];
  for (const request of cases) await assert.rejects(call(request), { httpStatus: 400 });
  assert.equal(queries.length, 0);
});

test("PAP-1406: legacy global route and other BO routes are not intercepted", async () => {
  const { call, queries, aclCalls } = setup();
  for (const path of ["workforce/staff-registration-requests", "workforce/staff-registration-requests/" + requestId, "workforce/staff-records"]) {
    assert.equal(await call(get(path)), null);
  }
  assert.equal(queries.length, 0);
  assert.equal(aclCalls(), 0);
});

test("PAP-1406: empty pending drawer fails closed", async () => {
  const { call, queries } = setup({ rows: [] });
  await assert.rejects(call(get(root + "/" + requestId)), { httpStatus: 404 });
  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].params, [requestId, centerA]);
});
