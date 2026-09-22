import { describe, expect, it } from "vitest";
import { parseParentPinIssue } from "./piner-open-studio-live-staging-guards";

describe("Piner Open Studio live staging guards", () => {
  it("accepts only a created Parent PIN receipt with bounded fields", () => {
    expect(parseParentPinIssue({
      status: 201,
      body: { data: { temporaryPin: "123456", expiresAt: "2026-09-25T03:00:00.000Z", credentialVersion: 1 } },
    })).toEqual({ temporaryPin: "123456", expiresAt: "2026-09-25T03:00:00.000Z", credentialVersion: 1 });
  });

  it("rejects failed or malformed Parent PIN receipts", () => {
    expect(() => parseParentPinIssue({ status: 403, body: {} })).toThrow("PINER_STAGING_PARENT_PIN_ISSUE_FAILED_403");
    expect(() => parseParentPinIssue({ status: 201, body: { data: { temporaryPin: "12345", expiresAt: "bad", credentialVersion: 0 } } }))
      .toThrow("PINER_STAGING_PARENT_PIN_INVALID");
  });
});
