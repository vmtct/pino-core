import { describe, expect, it } from "vitest";
import { classroomDirectory, type ClassroomCandidate } from "../src/modules/participation/domain/classroom-directory";

const student = {
  kind: "STUDENT", studentProfileId: "s1", personId: "p1", name: "Đặng Bảo An",
  age: 11, gender: null,
} as const;
const guest = {
  kind: "MYTIME", guestProfileId: "g1", personId: "p1", name: "An MyTime",
  age: null, gender: null,
} as const;
const lead = {
  kind: "LEAD", memberId: "p1", name: student.name, age: null, gender: null,
} as const;
const rows: ClassroomCandidate[] = [guest, lead, student];

describe("PAP-2917 classroom directory projection", () => {
  it("matches Vietnamese names, including decomposed marks and repeated spaces", () => {
    for (const query of ["DANG  BAO an", " Đặng Bảo ".normalize("NFD")]) {
      expect(classroomDirectory(rows, [], query)).toHaveLength(2);
    }
    expect(classroomDirectory(rows, [], "  ")).toEqual([]);
    expect(classroomDirectory(rows, [], "other")).toEqual([]);
  });

  it("resolves aliases in either order and blocks duplicate admission across profiles", () => {
    for (const input of [rows, [...rows].reverse()]) {
      expect(classroomDirectory(input, [guest], "mytime")).toEqual([
        { kind: "STUDENT", id: "s1", name: student.name, age: 11, gender: null, canAdd: false },
      ]);
    }
    expect(classroomDirectory([guest], [student], "an")[0]?.canAdd).toBe(false);
  });

  it("keeps namesakes distinct, deduplicates source rows and hides internal fields", () => {
    const extra = { ...lead, phone: "hidden" };
    const result = classroomDirectory([extra, lead, student], [lead], "bao");
    expect(result).toEqual([
      { kind: "LEAD", id: "p1", name: lead.name, age: null, gender: null, canAdd: false },
      { kind: "STUDENT", id: "s1", name: student.name, age: 11, gender: null, canAdd: true },
    ]);
  });

  it("rejects missing identity instead of merging unrelated records", () => {
    expect(() => classroomDirectory([{ ...guest, personId: "" }], [], "an")).toThrow();
  });
});
