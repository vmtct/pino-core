import { describe, expect, it } from "vitest";
import { publicViewModulePolicy, validViewConfig } from "../src/modules/bo-shared-views/domain/public-view-policy";

const base = {
  search: "", sort: null, filters: [], logic: "and", groupBy: null,
  hideEmptyGroups: true, columns: { order: ["name", "status", "center"], visible: ["name", "status", "center"] },
};
const withFreeze = (frozenThrough: unknown) => ({ ...base, columns: { ...base.columns, frozenThrough } });

describe("PAP-1107 optional Shared Views freeze boundary", () => {
  it("preserves missing, explicit null and a visible ordered boundary distinctly", () => {
    expect(validViewConfig(base, "staff")).toEqual(base);
    expect(validViewConfig(base, "staff").columns).not.toHaveProperty("frozenThrough");
    for (const boundary of [null, "status", "center"]) {
      expect(validViewConfig(withFreeze(boundary), "staff")).toEqual(withFreeze(boundary));
    }
  });

  it.each(["unknown", "privateBank", "salary", "quickView", "identity", "id", "name", "", " status", 1, false, [], ["status"], {}, undefined])(
    "rejects unregistered, protected or malformed boundary %j", boundary => {
      expect(() => validViewConfig(withFreeze(boundary), "staff")).toThrow();
    },
  );

  it("rejects hidden/missing targets and hidden/reordered protected Identity", () => {
    for (const columns of [
      { order: ["name", "status"], visible: ["name"], frozenThrough: "status" },
      { order: ["name"], visible: ["name"], frozenThrough: "status" },
      { order: ["name", "status"], visible: ["status"], frozenThrough: "status" },
      { order: ["status", "name"], visible: ["name", "status"], frozenThrough: "status" },
      { order: ["name", "status", "status"], visible: ["name", "status"], frozenThrough: "status" },
    ]) expect(() => validViewConfig({ ...base, columns }, "staff")).toThrow();
  });

  it("keeps legacy column layouts valid without an optional freeze", () => {
    const legacy = { ...base, columns: { order: ["status"], visible: ["status"] } };
    expect(validViewConfig(legacy, "staff")).toEqual(legacy);
    expect(validViewConfig({ ...legacy, columns: { ...legacy.columns, frozenThrough: null } }, "staff").columns.frozenThrough).toBeNull();
  });

  it("uses each module's declared Identity and allowlist, without accepting a client override", () => {
    for (const module of ["students", "classes", "staff", "training-library", "training-register", "audit", "world", "effects", "web-cms"]) {
      const fields = [...publicViewModulePolicy(module).allowedColumns];
      const identity = fields[1]!;
      const target = fields[2]!;
      const config = { ...base, columns: { order: fields, visible: fields, frozenThrough: target } };
      expect(validViewConfig(config, module).columns.frozenThrough).toBe(target);
      expect(() => validViewConfig({ ...config, columns: { ...config.columns, frozenThrough: identity } }, module)).toThrow();
    }
    expect(() => validViewConfig({ ...withFreeze("status"), identity: "status" }, "staff")).toThrow();
  });

  it("retains the serialized config bound with the new field included", () => {
    const filters = Array.from({ length: 40 }, () => ({ field: "status", operator: "is", value: "x".repeat(500), end: "x".repeat(500) }));
    expect(() => validViewConfig({ ...withFreeze("status"), filters }, "staff")).toThrow("too large");
  });
});
