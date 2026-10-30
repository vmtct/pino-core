import { describe, expect, it } from "vitest";
import { publicViewModulePolicy, validViewConfig } from "../src/modules/bo-shared-views/domain/public-view-policy";

const studentColumns = ["id", "name", "birth", "paths", "learning", "member", "attention"];
const config = (fields: string[]) => ({
  search: "", sort: null, filters: [], logic: "and", groupBy: null,
  hideEmptyGroups: false, columns: { order: fields, visible: fields },
});

describe("PAP-886 Students shared views fail-closed policy", () => {
  it("requires canonical student profile READ, not write or generic BO access", () => {
    expect(publicViewModulePolicy("students")).toEqual({
      readPermission: "student.profile.view", allowedColumns: studentColumns,
    });
  });
  it("admits only public table columns", () => {
    expect(validViewConfig(config(studentColumns), "students").columns.visible).toEqual(studentColumns);
    expect(() => validViewConfig(config([...studentColumns, "guardianEmail"]), "students")).toThrow();
  });
  it("keeps Classes under its separate governed read permission", () => {
    expect(publicViewModulePolicy("classes").readPermission).toBe("delivery.schedule.view");
  });
});
