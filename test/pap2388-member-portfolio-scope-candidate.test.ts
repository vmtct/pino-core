import { describe, expect, it } from "vitest";
import {
  projectAfterschoolScopeCandidate,
  type AfterschoolScopeFacts,
} from "../src/modules/piner-post/application/member-portfolio-scope-candidate";

const id = (n: number) => "00000000-0000-7000-8000-" + String(n).padStart(12, "0");
const parent = id(1), student = id(2), person = id(3), center = id(4);
const otherStudent = id(5), otherPerson = id(6), otherCenter = id(7), otherParent = id(8);

function sample(): AfterschoolScopeFacts {
  return {
    principal: { principalType: "PARENT_USER", parentUserId: parent },
    memberStudents: {
      parentUserId: parent,
      students: [
        { id: student, centers: [{ id: center }] },
        { id: otherStudent, centers: [{ id: otherCenter }] },
      ],
    },
    studentPersonRows: [
      { studentId: student, personId: person, status: "ACTIVE" },
      { studentId: otherStudent, personId: otherPerson, status: "ACTIVE" },
    ],
    selection: { studentId: student, centerId: center },
  };
}
describe("PAP-2388 unmounted Afterschool scope projection", () => {
  it("projects only exact Student Person Center facts, without identity or media payload", () => {
    const value = projectAfterschoolScopeCandidate(sample());
    expect(value).toEqual({ programKey: "AFTERSCHOOL", studentId: student, personId: person, centerId: center });
    expect(Object.isFrozen(value)).toBe(true);
  });
  it("keeps another authorized selected Student in its own Person and Center scope", () => {
    expect(projectAfterschoolScopeCandidate({ ...sample(), selection: { studentId: otherStudent, centerId: otherCenter } }))
      .toEqual({ programKey: "AFTERSCHOOL", studentId: otherStudent, personId: otherPerson, centerId: otherCenter });
  });
  it("rejects a cross-Student Center selection", () => {
    expect(projectAfterschoolScopeCandidate({ ...sample(), selection: { studentId: student, centerId: otherCenter } })).toBeNull();
  });
  it("rejects an unknown Student", () => {
    expect(projectAfterschoolScopeCandidate({ ...sample(), selection: { studentId: id(9), centerId: center } })).toBeNull();
  });
  it("rejects facts obtained for another Parent", () => {
    const f = sample();
    expect(projectAfterschoolScopeCandidate({ ...f, memberStudents: { ...f.memberStudents, parentUserId: otherParent } })).toBeNull();
  });
  it("rejects a non-member principal kind", () => {
    expect(projectAfterschoolScopeCandidate({ ...sample(), principal: { principalType: "STAFF", parentUserId: parent } })).toBeNull();
  });
  it("rejects malformed IDs", () => {
    expect(projectAfterschoolScopeCandidate({ ...sample(), selection: { studentId: student, centerId: "invalid" } })).toBeNull();
    expect(projectAfterschoolScopeCandidate({ ...sample(), principal: { principalType: "PARENT_USER", parentUserId: "invalid" } })).toBeNull();
  });
  it("rejects missing or inactive Person projection", () => {
    expect(projectAfterschoolScopeCandidate({ ...sample(), studentPersonRows: [] })).toBeNull();
    expect(projectAfterschoolScopeCandidate({ ...sample(), studentPersonRows: [{ studentId: student, personId: person, status: "INACTIVE" }] })).toBeNull();
  });
  it("rejects ambiguous Student Person links, including duplicate rows", () => {
    const f = sample();
    for (const duplicate of [person, otherPerson]) {
      expect(projectAfterschoolScopeCandidate({
        ...f,
        studentPersonRows: [...f.studentPersonRows, { studentId: student, personId: duplicate, status: "ACTIVE" }],
      })).toBeNull();
    }
  });
  it("rejects duplicate member rows and duplicate or malformed Center facts", () => {
    const f = sample();
    expect(projectAfterschoolScopeCandidate({
      ...f, memberStudents: { ...f.memberStudents, students: [...f.memberStudents.students, f.memberStudents.students[0]!] },
    })).toBeNull();
    for (const duplicate of [center, "invalid"]) {
      expect(projectAfterschoolScopeCandidate({
        ...f, memberStudents: { parentUserId: parent, students: [{ id: student, centers: [{ id: center }, { id: duplicate }] }] },
      })).toBeNull();
    }
  });
  it("does not preserve a prior candidate after fresh member facts lose that Center", () => {
    const f = sample();
    expect(projectAfterschoolScopeCandidate(f)).not.toBeNull();
    expect(projectAfterschoolScopeCandidate({
      ...f, memberStudents: { parentUserId: parent, students: [{ id: student, centers: [] }] },
    })).toBeNull();
  });
});
