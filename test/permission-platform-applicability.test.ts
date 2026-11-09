import { describe, expect, it } from "vitest";
import {
  applicablePlatformsForKey,
  projectPermissionCatalog,
  verifiedPlatformCatalogKeys,
} from "../src/modules/access-control/application/permission-platform-applicability";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import { FOUNDER_APPROVED_PLATFORMS } from "../src/modules/access-control/application/permission-platform-founder-approved";

describe("PAP-1506 / PLT-ACCESS platform catalog projection", () => {
  it("covers 86/86 Founder decisions exactly, no overlap with 77 source-attributed keys", () => {
    const approved = Object.entries(FOUNDER_APPROVED_PLATFORMS);
    expect(approved).toHaveLength(86);
    const known = new Set(PERMISSION_REGISTRY.map((definition) => definition.key));
    const source = new Set(Object.values(verifiedPlatformCatalogKeys()).flat());
    for (const [key, platforms] of approved) {
      expect(known.has(key), key).toBe(true);
      expect(source.has(key), "overlapping source provenance: " + key).toBe(false);
      expect(new Set(platforms).size, key).toBe(platforms.length);
      expect(platforms.every((p) => p === "HO" || p === "BO" || p === "TOS")).toBe(true);
    }
    expect(approved.filter(([, p]) => p.join("+") === "HO")).toHaveLength(34);
    expect(approved.filter(([, p]) => p.join("+") === "BO")).toHaveLength(41);
    expect(approved.filter(([, p]) => p.join("+") === "HO+BO")).toHaveLength(5);
    expect(approved.filter(([, p]) => p.join("+") === "TOS")).toHaveLength(4);
    expect(approved.filter(([, p]) => p.join("+") === "BO+TOS")).toHaveLength(1);
    expect(approved.filter(([, p]) => p.length === 0)).toHaveLength(1);
    const catalog = projectPermissionCatalog(PERMISSION_REGISTRY);
    expect(catalog).toHaveLength(164);
    expect(catalog.find((p) => p.key === "pinoria.self.create")?.applicablePlatforms).toEqual(["BO"]);
    // PAP-1763 / SCH-PARENTS-GUARDIANS: Core name-only writer exists, but
    // BO inline-edit consumer is not shipped yet. Preserve truthful null
    // rather than misclassifying an unverified UI permission as BO.
    expect(catalog.filter((p) => p.applicablePlatforms === null).map((p) => p.key)).toEqual(["identity.parent.edit"]);
    expect(catalog.filter((p) => p.applicablePlatforms?.length === 0)).toHaveLength(1);
  });

  it("only classifies verified canonical permission keys with no duplicates", () => {
    const known = new Set(PERMISSION_REGISTRY.map((definition) => definition.key));
    for (const [platform, keys] of Object.entries(verifiedPlatformCatalogKeys())) {
      expect(new Set(keys).size, platform).toBe(keys.length);
      for (const key of keys) expect(known.has(key), platform + ":" + key).toBe(true);
    }
  });

  it("separates HO UI applicability from Core BO/TOS authorization surface", () => {
    expect(applicablePlatformsForKey("pinoria.item.manage")).toEqual(["HO"]);
    expect(applicablePlatformsForKey("access.role.edit")).toEqual(["HO"]);
    expect(applicablePlatformsForKey("access.staff_password.reset")).toEqual(["HO", "BO"]);
    expect(applicablePlatformsForKey("open_studio.walkin_pass.manage")).toEqual(["HO", "BO"]);
    expect(applicablePlatformsForKey("tv.launch")).toEqual(["TOS"]);
    expect(applicablePlatformsForKey("student.arrival.manage")).toEqual(["TOS"]);
    expect(applicablePlatformsForKey("pinoria.presentation.view")).toEqual(["TOS"]);
    expect(applicablePlatformsForKey("staff.profile.view_self")).toEqual(["TOS"]);
    expect(applicablePlatformsForKey("workforce.training.view_self")).toEqual(["TOS"]);
    expect(applicablePlatformsForKey("payroll.income.view_own")).toEqual(["TOS"]);
    expect(applicablePlatformsForKey("student.profile.view")).toEqual(["BO", "TOS"]);
    expect(applicablePlatformsForKey("billing.manage")).toEqual(["BO", "TOS"]);
    expect(applicablePlatformsForKey("identity.parent.create")).toEqual(["BO"]);
    expect(applicablePlatformsForKey("access.role.create")).toEqual(["HO"]);
    expect(applicablePlatformsForKey("access.support.impersonate")).toEqual(["HO"]);
    expect(applicablePlatformsForKey("identity.staging_affiliation_fixture.manage")).toEqual([]);
    expect(applicablePlatformsForKey("unknown.permission")).toBeNull();
  });

  it("adds read-only metadata without rewriting keys, grants, scopes or registry definitions", () => {
    const before = JSON.stringify(PERMISSION_REGISTRY);
    const catalog = projectPermissionCatalog(PERMISSION_REGISTRY);
    expect(catalog).toHaveLength(PERMISSION_REGISTRY.length);
    expect(catalog.map((row) => row.key)).toEqual(PERMISSION_REGISTRY.map((row) => row.key));
    expect(catalog.find((row) => row.key === "pinoria.item.manage")).toMatchObject({
      surfaceApplicability: "BO",
      applicablePlatforms: ["HO"],
    });
    const classifiedNone = catalog.find((row) => row.key === "identity.staging_affiliation_fixture.manage");
    expect(classifiedNone?.applicablePlatforms).toEqual([]);
    expect(catalog.filter((row) => row.applicablePlatforms === null).map((row) => row.key)).toEqual(["identity.parent.edit"]);
    expect(catalog.find((row) => row.key === "access.support.impersonate")).toMatchObject({
      surfaceApplicability: "BO",
      applicablePlatforms: ["HO"],
    });
    expect(JSON.stringify(PERMISSION_REGISTRY)).toEqual(before);
    expect(catalog[0]?.allowedScopes).toEqual(PERMISSION_REGISTRY[0]?.allowedScopes);
    expect(catalog[0]?.allowedScopes).not.toBe(PERMISSION_REGISTRY[0]?.allowedScopes);
  });
});
