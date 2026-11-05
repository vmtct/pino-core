// PAP-1406 / PAP-220: strict Founder link path/method and auth preflight.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dispatchFounderStaffCenterRegistrationLink } from "../src/transport/ho/staff-center-registration-link-transport.ts";

const center = "01912345-6789-7abc-8def-0123456789ab";
const root = "workforce/staff-center-registration-links/" + center;
const deniedActor = { actorType: "founder", subject: "invalid-actor" };
const noReadEnv = { DB: { prepare() { throw new Error("Never read D1 before Founder guard"); } } };
const call = (method, path, actor = deniedActor) =>
  dispatchFounderStaffCenterRegistrationLink(noReadEnv, { method, path }, actor);

test("PAP-1406: unrecognized Founder paths never enter link domain", async () => {
  for (const p of [
    "billing/bills",
    "workforce/staff-registration-settings",
    "workforce/staff-center-registration-requests",
    "workforce/staff-center-registration-links",
  ]) assert.equal(await call("GET", p), null);
});

test("PAP-1406: malformed Center path and unsupported suffix are rejected before D1", async () => {
  for (const p of [
    "workforce/staff-center-registration-links/forged",
    root + "/approve",
    root + "/status/extra",
    root + "/status?centerId=forged",
  ]) await assert.rejects(call("GET", p), { httpStatus: 400 });
});

test("PAP-1406: read/write contract is method-specific and closed", async () => {
  for (const [method, p] of [
    ["POST", root], ["PUT", root + "/status"], ["GET", root + "/status"], ["DELETE", root],
  ]) await assert.rejects(call(method, p), { httpStatus: 405 });
});

test("PAP-1406: invalid Founder actor is rejected before D1 or token derivation", async () => {
  await assert.rejects(call("GET", root), { httpStatus: 403 });
  await assert.rejects(call("POST", root + "/status"), { httpStatus: 403 });
});
