import { describe, expect, it } from "vitest";
import { STAFF_FOUNDATION_ROLE, isReservedStaffFoundationKey, matchesStaffFoundationRole, staffFoundationRegistryMatches } from "../src/modules/access-control/domain/staff-foundation-role";

describe("PAP-2385 Staff foundation identity", () => {
  it("uses exactly the approved existing TOS self-read permissions", () => {
    expect(staffFoundationRegistryMatches()).toBe(true);
    expect(STAFF_FOUNDATION_ROLE.permissionKeys).toEqual(["staff.profile.view_self", "staff.schedule.view_self"]);
    expect(matchesStaffFoundationRole(STAFF_FOUNDATION_ROLE)).toBe(true);
    expect(matchesStaffFoundationRole({...STAFF_FOUNDATION_ROLE, permissionKeys: [...STAFF_FOUNDATION_ROLE.permissionKeys].reverse()})).toBe(true);
  });

  it("reserves the exact canonical key, including normalized custom attempts", () => {
    for (const key of ["staff", "STAFF", " Staff "]) expect(isReservedStaffFoundationKey(key)).toBe(true);
    for (const key of ["staff-assistant", "founder", "manager", ""]) expect(isReservedStaffFoundationKey(key)).toBe(false);
  });

  it("rejects a custom collision, inactive role, duplicate, missing or expanded grants", () => {
    for (const role of [
      {...STAFF_FOUNDATION_ROLE, roleType:"custom"},
      {...STAFF_FOUNDATION_ROLE, roleKey:"Staff"},
      {...STAFF_FOUNDATION_ROLE, status:"archived"},
      {...STAFF_FOUNDATION_ROLE, permissionKeys:["staff.profile.view_self"]},
      {...STAFF_FOUNDATION_ROLE, permissionKeys:["staff.profile.view_self","staff.profile.view_self"]},
      {...STAFF_FOUNDATION_ROLE, permissionKeys:[...STAFF_FOUNDATION_ROLE.permissionKeys,"staff.profile.update_self"]},
      {...STAFF_FOUNDATION_ROLE, permissionKeys:["staff.schedule.view_self","team.bo.access"]},
    ]) expect(matchesStaffFoundationRole(role)).toBe(false);
  });
});
