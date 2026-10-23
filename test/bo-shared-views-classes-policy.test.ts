import { describe, expect, it } from "vitest";
import { publicViewModulePolicy, validViewConfig } from "../src/modules/bo-shared-views/domain/public-view-policy";

const columns = ["id", "class", "program", "pattern", "capacity", "status"];
const config = (fields: string[]) => ({
  search: "", sort: null, filters: [], logic: "and", groupBy: null,
  hideEmptyGroups: false, columns: { order: fields, visible: fields },
});

describe("PAP-886 Classes shared views admission", () => {
  it("uses dedicated delivery READ, never manage mutation authority", () => {
    expect(publicViewModulePolicy("classes")).toEqual({ readPermission: "delivery.schedule.view", allowedColumns: columns });
  });
  it("rejects unregistered sensitive fields", () => {
    expect(validViewConfig(config(columns), "classes").columns.visible).toEqual(columns);
    expect(() => validViewConfig(config([...columns, "teacherSalary"]), "classes")).toThrow();
  });
});
