// PAP-2358 · HO Manual Staff Creation / WFM-STAFF. Synthetic pure boundary tests.
import assert from "node:assert/strict";
import { test } from "vitest";
import { normalizeManualStaffProfile } from "../src/app/manual-staff-profile";
import { DomainError } from "../src/platform/errors/domain-error";

const centerId = "018f0000-0000-7000-8000-000000000001";
const personId = "018f0000-0000-7000-8000-000000000002";
const valid = { name: "  Synthetic Staff  ", phone: "091 234 5678", email: "  STAFF@EXAMPLE.INVALID ", centerId };
test("canonicalizes accepted UI basic info without inferring Person or role", () => {
  const result = normalizeManualStaffProfile(valid);
  assert.equal(result.displayLabel, "Synthetic Staff");
  assert.equal(result.mobile, "+84912345678");
  assert.equal(result.email, "staff@example.invalid");
  assert.equal(result.centerId, centerId);
  assert.equal(result.existingPersonId, null);
  assert.deepEqual(result.personDemographics, { fullName: "Synthetic Staff", gender: null, birthYear: null, birthMonth: null, birthDay: null, birthPrecision: "UNKNOWN" });
});
test("preserves Staff-only Khac, does not fabricate canonical Person gender", () => {
  const result = normalizeManualStaffProfile({ ...valid, gender: "Khác", birthDate: "2000-02-29", existingPersonId: personId });
  assert.equal(result.gender, "Khác");
  assert.equal(result.existingPersonId, personId);
  assert.deepEqual(result.personDemographics, { fullName: "Synthetic Staff", gender: null, birthYear: 2000, birthMonth: 2, birthDay: 29, birthPrecision: "FULL_DATE" });
});
test("maps male and female without changing Staff label", () => {
  for (const [gender, canonical] of [["Nam", "MALE"], ["Nữ", "FEMALE"]] as const) {
    const result = normalizeManualStaffProfile({ ...valid, gender });
    assert.equal(result.gender, gender);
    assert.equal(result.personDemographics.gender, canonical);
  }
});
test("equivalent VN telephone inputs normalize identically", () => {
  assert.equal(normalizeManualStaffProfile({ ...valid, phone: "+84 (91) 234-5678" }).mobile, normalizeManualStaffProfile(valid).mobile);
});
for (const [field, value] of [
  ["name", ""], ["name", 5], ["name", "x".repeat(161)], ["phone", ""], ["phone", "123"], ["phone", "0000000000"], ["email", ""], ["email", "not-email"], ["email", 7],
  ["centerId", ""], ["centerId", null], ["existingPersonId", "invalid"], ["gender", "UNKNOWN"], ["birthDate", "2023-02-29"], ["birthDate", "2000-2-9"], ["birthDate", "0000-01-01"], ["birthDate", "1899-12-31"], ["birthDate", "2101-01-01"],
] as const) {
  test("rejects invalid " + field + " without reflecting supplied value", () => {
    assert.throws(() => normalizeManualStaffProfile({ ...valid, [field]: value }), (e: unknown) => e instanceof DomainError && e.httpStatus === 400 && e.details?.field === field);
  });
}
test("rejects non-profile input including role/status/account fields", () => {
  for (const input of [null, [], "profile", { ...valid, role: "founder" }, { ...valid, status: "active" }, { ...valid, login: {} }]) {
    assert.throws(() => normalizeManualStaffProfile(input), (e: unknown) => e instanceof DomainError && e.httpStatus === 400 && e.details?.field === "profile");
  }
});
