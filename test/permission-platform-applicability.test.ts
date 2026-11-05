import { describe, expect, it } from "vitest";
import {
  applicablePlatformsForKey,
  projectPermissionCatalog,
  verifiedPlatformCatalogKeys,
} from "../src/modules/access-control/application/permission-platform-applicability";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";

describe("PAP-1506 / PLT-ACCESS platform catalog projection", () => {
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
    expect(applicablePlatformsForKey("access.role.create")).toBeNull();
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
    const unresolved = catalog.find((row) => row.key === "access.role.create");
    expect(unresolved?.applicablePlatforms).toBeNull();
    expect(JSON.stringify(PERMISSION_REGISTRY)).toEqual(before);
    expect(catalog[0]?.allowedScopes).toEqual(PERMISSION_REGISTRY[0]?.allowedScopes);
    expect(catalog[0]?.allowedScopes).not.toBe(PERMISSION_REGISTRY[0]?.allowedScopes);
  });
});
