import { describe, expect, it, vi } from "vitest";
import { StaffCurrentProfileReadService } from "../src/app/staff-current-profile-read-service";
import { createRequestContext } from "../src/app/request-context";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";

const id = <K extends string>(n: number) => parseCanonicalId<K>("018f0000-0000-7000-8000-" + String(n).padStart(12, "0"));
const staff = id<"staff_member">(1), center = id<"center">(2), person = id<"person">(3);
const principal: AccessPrincipal = { userId: id<"access_user">(4), staffMemberId: null, externalProvider: "cloudflare_access",
  externalSubject: "synthetic", email: "actor@example.invalid" };
const at = "2026-12-01T09:00:00Z";
const row = {
  staff_id: staff, status: "active", display_label: "Synthetic directory label", email: "staff@example.invalid",
  legal_address: "Synthetic address", staff_updated_at: at, membership_id: id<"staff_center_membership">(5), membership_version: 1,
  linked_person_id: person, person_id: person, full_name: "Synthetic canonical name", mobile: "+84900000000",
  gender: "FEMALE", birth_precision: "YEAR_ONLY", birth_year: 2000, birth_month: null, birth_day: null, person_version: 7,
  government_id: "excluded-test-value", password_hash: "excluded-test-value", bank_account_number: "excluded-test-value",
  staff_gender: "MALE",
};
function fixture() {
  const first = vi.fn().mockResolvedValue(row);
  const run = vi.fn().mockResolvedValue({ success: true });
  const readBind = vi.fn().mockReturnValue({ first });
  const auditBind = vi.fn().mockReturnValue({ run });
  const prepare = vi.fn((sql: string) => ({ bind: sql.includes("INSERT INTO audit_events") ? auditBind : readBind }));
  const access = { validatePrincipal: vi.fn().mockResolvedValue(principal), authorizeSurface: vi.fn().mockResolvedValue(undefined),
    authorize: vi.fn().mockResolvedValue(undefined) };
  return { service: new StaffCurrentProfileReadService({ prepare } as unknown as D1Database, access, () => new Date(at)),
    first, run, readBind, auditBind, prepare, access };
}
const context = () => createRequestContext("development");

describe("PAP-2488 current Staff profile (internal synthetic boundary)", () => {
  it("reads exact current record and Person with ordinary authority only and records metadata audit", async () => {
    const f = fixture();
    const result = await f.service.get(context(), principal, staff, center);
    expect(result).toEqual({ staffMemberId: staff, selectedCenterId: center, status: "active",
      directoryLabel: row.display_label, email: row.email, currentAddress: row.legal_address, staffUpdatedAt: at,
      person: { personId: person, fullName: row.full_name, mobile: row.mobile, gender: "FEMALE",
        birthPrecision: "YEAR_ONLY", birthYear: 2000, birthMonth: null, birthDay: null, version: 7 } });
    expect(f.access.authorize.mock.calls).toEqual(Array.from({ length: 5 }, () =>
      [principal, "staff.record.view", { centerId: center, targetStaffMemberId: staff }]));
    expect(f.access.authorizeSurface).toHaveBeenCalledWith(principal, "BO", { centerId: center });
    expect(f.readBind.mock.calls).toEqual([[staff, center], [staff, center], [staff, center]]);
    const sql = f.prepare.mock.calls[0]?.[0] ?? "";
    expect(sql).toContain("m.status='ACTIVE'");
    expect(sql).toContain("c.status='active'");
    expect(sql).toContain("l.staff_member_id=w.id");
    expect(sql).not.toMatch(/w\.gender|w\.date_of_birth|password|government_id|bank_account/);
    expect(f.run).toHaveBeenCalledTimes(1);
    expect(f.auditBind.mock.calls[0]?.[10]).toBe(JSON.stringify({ centerId: center, personLinked: true,
      categories: ["staff_record", "canonical_person_demographics"] }));
  });
  it("preserves an absent Person link and never infers demographics from the Staff row", async () => {
    const f = fixture();
    f.first.mockResolvedValue({ ...row, linked_person_id: null, person_id: null, full_name: null, mobile: null, gender: null,
      birth_precision: null, birth_year: null, person_version: null });
    expect((await f.service.get(context(), principal, staff, center)).person).toBeNull();
  });
  it("rejects unsupported environment, missing IDs, support mode and initial denial before data reads", async () => {
    const f = fixture();
    await expect(f.service.get(createRequestContext("production"), principal, staff, center)).rejects.toMatchObject({ httpStatus: 404 });
    await expect(f.service.get(context(), principal, staff, undefined)).rejects.toMatchObject({ httpStatus: 400 });
    await expect(f.service.get(context(), { ...principal, externalProvider: "support" }, staff, center)).rejects.toMatchObject({ httpStatus: 403 });
    f.access.authorize.mockRejectedValueOnce(new Error("denied"));
    await expect(f.service.get(context(), principal, staff, center)).rejects.toThrow("denied");
    expect(f.first).not.toHaveBeenCalled();
    expect(f.run).not.toHaveBeenCalled();
  });
  it("denies missing or foreign record and broken Person link without success audit", async () => {
    for (const [raw, status] of [[null, 403], [{ ...row, staff_id: id<"staff_member">(9) }, 403],
      [{ ...row, person_id: id<"person">(9) }, 409], [{ ...row, birth_precision: "FULL_DATE", birth_month: 2, birth_day: 30 }, 409],
      [{ ...row, person_version: 0 }, 409]] as const) {
      const f = fixture();
      f.first.mockResolvedValue(raw);
      await expect(f.service.get(context(), principal, staff, center)).rejects.toMatchObject({ httpStatus: status });
      expect(f.run).not.toHaveBeenCalled();
    }
  });
  it("rejects authority or exact-record loss during the asynchronous audit", async () => {
    const revoked = fixture();
    revoked.run.mockImplementationOnce(() => {
      revoked.access.authorize.mockRejectedValueOnce(new Error("revoked during audit"));
      return Promise.resolve({ success: true });
    });
    await expect(revoked.service.get(context(), principal, staff, center)).rejects.toThrow("revoked during audit");
    expect(revoked.first).toHaveBeenCalledTimes(2);
    for (const [changed, status] of [[null, 403],
      [{ ...row, membership_version: 2 }, 409],
      [{ ...row, person_version: 8 }, 409],
      [{ ...row, legal_address: "Changed after audit" }, 409]] as const) {
      const f = fixture();
      f.run.mockImplementationOnce(() => {
        f.first.mockResolvedValue(changed);
        return Promise.resolve({ success: true });
      });
      await expect(f.service.get(context(), principal, staff, center)).rejects.toMatchObject({ httpStatus: status });
      expect(f.first).toHaveBeenCalledTimes(3);
      expect(f.run).toHaveBeenCalledTimes(1);
    }
    const revokedAfterRead = fixture();
    revokedAfterRead.access.authorize.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("revoked after read"));
    await expect(revokedAfterRead.service.get(context(), principal, staff, center)).rejects.toThrow("revoked after read");
    expect(revokedAfterRead.first).toHaveBeenCalledTimes(3);
    expect(revokedAfterRead.run).toHaveBeenCalledTimes(1);
  });
  it("rejects late permission loss, membership replacement, or Person change before return", async () => {
    const revoked = fixture();
    revoked.access.authorize.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("revoked"));
    await expect(revoked.service.get(context(), principal, staff, center)).rejects.toThrow("revoked");
    expect(revoked.run).not.toHaveBeenCalled();
    for (const changed of [{ ...row, membership_id: id<"staff_center_membership">(8) }, { ...row, person_version: 8 }, { ...row, legal_address: "Changed synthetic" }]) {
      const f = fixture();
      f.first.mockResolvedValueOnce(row).mockResolvedValueOnce(changed);
      await expect(f.service.get(context(), principal, staff, center)).rejects.toMatchObject({ httpStatus: 409 });
      expect(f.run).not.toHaveBeenCalled();
    }
  });
});
