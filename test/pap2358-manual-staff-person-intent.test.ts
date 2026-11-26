// PAP-2358 · HO Manual Staff Creation / WFM-STAFF. Synthetic reconciliation boundary.
import { describe, expect, it } from "vitest";
import { normalizeManualStaffProfile } from "../src/app/manual-staff-profile";
import { resolveManualStaffPersonIntent, type ManualStaffPersonSnapshot } from "../src/app/manual-staff-person-intent";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";

const centerId = "018f0000-0000-7000-8000-000000000001";
const personId = parseCanonicalId<"person">("018f0000-0000-7000-8000-000000000002");
const input = { name: "Synthetic Staff", phone: "0912345678", email: "staff@example.invalid", centerId, gender: "Nữ", birthDate: "2000-02-29" };
const explicit = normalizeManualStaffProfile({ ...input, existingPersonId: personId });
const snapshot: ManualStaffPersonSnapshot = { person: { id: personId, mobile: "+84912345678", fullName: "Synthetic Staff", gender: "FEMALE", birthYear: 2000, birthMonth: 2, birthDay: 29, birthPrecision: "FULL_DATE", version: 4 }, hasStaffLink: false };
function reject(value: ManualStaffPersonSnapshot | null) {
  expect(() => resolveManualStaffPersonIntent(explicit, value)).toThrowError(expect.objectContaining({ httpStatus: 409, code: "PLATFORM_CONFLICT" }));
}
describe("PAP-2358 explicit Person intent", () => {
  it("creates only if no existing Person was explicitly selected or found", () => {
    const profile = normalizeManualStaffProfile(input);
    expect(resolveManualStaffPersonIntent(profile, null)).toEqual({ kind: "CREATE_NEW" });
    expect(() => resolveManualStaffPersonIntent(profile, snapshot)).toThrowError(expect.objectContaining({ httpStatus: 409 }));
  });
  it("returns an explicit matching identity and CAS version", () => {
    expect(resolveManualStaffPersonIntent(explicit, snapshot)).toEqual({ kind: "LINK_EXISTING", personId, expectedVersion: 4 });
  });
  it("rejects absent Person and existing Staff link", () => {
    reject(null);
    reject({ ...snapshot, hasStaffLink: true });
  });
  it.each([
    { id: parseCanonicalId<"person">("018f0000-0000-7000-8000-000000000003") },
    { mobile: null }, { mobile: "+84900000000" }, { fullName: "Different name" },
    { gender: "MALE" as const }, { birthYear: 2001 }, { birthMonth: 3 }, { birthDay: 28 },
    { version: 0 }, { version: 1.5 },
  ])("rejects a conflicting identity or invalid version: %j", patch => {
    reject({ ...snapshot, person: { ...snapshot.person, ...patch } });
  });
  it("does not overwrite incomplete existing demographics", () => {
    const incomplete = { ...snapshot, person: { ...snapshot.person, fullName: null, gender: null, birthYear: null, birthMonth: null, birthDay: null, birthPrecision: "UNKNOWN" as const } };
    expect(resolveManualStaffPersonIntent(explicit, incomplete)).toEqual({ kind: "LINK_EXISTING", personId, expectedVersion: 4 });
    expect(incomplete.person.fullName).toBeNull();
  });
  it("does not infer canonical gender from Staff-only Khac", () => {
    const profile = normalizeManualStaffProfile({ ...input, gender: "Khác", existingPersonId: personId });
    expect(resolveManualStaffPersonIntent(profile, snapshot)).toEqual({ kind: "LINK_EXISTING", personId, expectedVersion: 4 });
  });
});
