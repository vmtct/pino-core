import assert from "node:assert/strict";
import test from "node:test";
import { validateStagingInitialCenterBootstrapOutput } from "./staging-initial-center-bootstrap-result.mjs";

const sha = "a".repeat(40);
const issue = 588;
const base = {
  status: "PASS",
  transition: "CREATED",
  centerId: "01a0795f-ec44-7f89-b789-c24b736fcedd",
  centerKey: "can-tho",
  displayName: "Cần Thơ",
  timeZone: "Asia/Ho_Chi_Minh",
  centerStatus: "active",
  coreSha: sha,
  founderIssueNumber: issue,
  idempotencyKeyHash: "b".repeat(64),
};
const expected = { coreSha: sha, founderIssueNumber: issue };

function raw(value = base, prelude = "wrangler proxy ready\nremote bindings connected") {
  return `${prelude}\n${JSON.stringify(value)}\n`;
}
function reject(value, code) {
  assert.throws(() => validateStagingInitialCenterBootstrapOutput(value, expected), (error) => error?.code === code);
}

test("accepts noisy Wrangler stdout when the final non-empty line is exact governed JSON", () => {
  assert.deepEqual(validateStagingInitialCenterBootstrapOutput(raw(), expected), base);
});

test("accepts a non-mutating EXISTING result only without a receipt hash", () => {
  const value = { ...base, transition: "EXISTING", idempotencyKeyHash: null };
  assert.deepEqual(validateStagingInitialCenterBootstrapOutput(raw(value), expected), value);
  reject(raw({ ...value, idempotencyKeyHash: "b".repeat(64) }), "RESULT_EXISTING_RECEIPT_INVALID");
});

test("fails closed when the final operator line is not JSON", () => {
  reject(`${JSON.stringify(base)}\ntrailing diagnostic\n`, "RESULT_JSON_INVALID");
});

test("fails closed on authorization identity mismatch", () => {
  reject(raw({ ...base, coreSha: "c".repeat(40) }), "RESULT_CORE_SHA_MISMATCH");
  reject(raw({ ...base, founderIssueNumber: issue + 1 }), "RESULT_ISSUE_MISMATCH");
});

test("fails closed on canonical Center or transition drift", () => {
  reject(raw({ ...base, displayName: "Other Center" }), "RESULT_CENTER_MEANING_INVALID");
  reject(raw({ ...base, transition: "UPDATED" }), "RESULT_TRANSITION_INVALID");
});
