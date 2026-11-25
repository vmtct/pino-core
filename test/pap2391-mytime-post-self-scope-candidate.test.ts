import { describe, expect, it } from "vitest";
import {
  projectMyTimeSelfScopeCandidate,
  type MyTimeSelfScopeFacts,
} from "../src/modules/identity/application/mytime-post-self-scope-candidate";

const id = (n: number) => "00000000-0000-7000-8000-" + String(n).padStart(12, "0");
const parent = id(1), person = id(2), center = id(3), postId = id(4), other = id(5);
const facts = (): MyTimeSelfScopeFacts => ({
  principal: { principalType: "PARENT_USER", parentUserId: parent },
  parentPersonRows: [{ parentUserId: parent, personId: person, parentStatus: "ACTIVE" }],
  verifiedCenterRows: [{ personId: person, centerId: center, centerStatus: "active" }],
  post: { id: postId, subjectPersonId: person, centerId: center, programKey: "MYTIME", studentId: null },
});
describe("PAP-2391 unmounted self-scope consistency", () => {
  it("projects only exact self and Center; no purchase or workshop inputs", () => {
    const result = projectMyTimeSelfScopeCandidate(facts());
    expect(result).toEqual({ programKey: "MYTIME", personId: person, centerId: center, postId });
    expect(Object.isFrozen(result)).toBe(true);
  });
  it("rejects another Person even at same Center", () => {
    const f = facts();
    expect(projectMyTimeSelfScopeCandidate({ ...f, post: { ...f.post, subjectPersonId: other } })).toBeNull();
  });
  it("rejects cross-Center and another Person's Center facts", () => {
    const f = facts();
    expect(projectMyTimeSelfScopeCandidate({ ...f, post: { ...f.post, centerId: other } })).toBeNull();
    expect(projectMyTimeSelfScopeCandidate({ ...f, verifiedCenterRows: [{ personId: other, centerId: center, centerStatus: "active" }] })).toBeNull();
  });
  it("rejects other programs and Student-bearing Post", () => {
    const f = facts();
    expect(projectMyTimeSelfScopeCandidate({ ...f, post: { ...f.post, programKey: "AFTERSCHOOL" } })).toBeNull();
    expect(projectMyTimeSelfScopeCandidate({ ...f, post: { ...f.post, studentId: other } })).toBeNull();
  });
  it("rejects unsupported principal and absent canonical relation", () => {
    const f = facts();
    expect(projectMyTimeSelfScopeCandidate({ ...f, principal: { ...f.principal, principalType: "STAFF" } })).toBeNull();
    expect(projectMyTimeSelfScopeCandidate({ ...f, parentPersonRows: [] })).toBeNull();
    expect(projectMyTimeSelfScopeCandidate({ ...f, principal: { ...f.principal, parentUserId: other } })).toBeNull();
  });
  it("rejects inactive Parent and ambiguous identity", () => {
    const f = facts();
    expect(projectMyTimeSelfScopeCandidate({ ...f, parentPersonRows: [{ ...f.parentPersonRows[0]!, parentStatus: "INACTIVE" }] })).toBeNull();
    expect(projectMyTimeSelfScopeCandidate({ ...f, parentPersonRows: [...f.parentPersonRows, { ...f.parentPersonRows[0]!, personId: other }] })).toBeNull();
    expect(projectMyTimeSelfScopeCandidate({ ...f, parentPersonRows: [...f.parentPersonRows, ...f.parentPersonRows] })).toBeNull();
  });
  it("rejects missing, inactive, duplicate or malformed Center facts", () => {
    const f = facts();
    expect(projectMyTimeSelfScopeCandidate({ ...f, verifiedCenterRows: [] })).toBeNull();
    expect(projectMyTimeSelfScopeCandidate({ ...f, verifiedCenterRows: [{ ...f.verifiedCenterRows[0]!, centerStatus: "inactive" }] })).toBeNull();
    expect(projectMyTimeSelfScopeCandidate({ ...f, verifiedCenterRows: [...f.verifiedCenterRows, ...f.verifiedCenterRows] })).toBeNull();
    expect(projectMyTimeSelfScopeCandidate({ ...f, verifiedCenterRows: [...f.verifiedCenterRows, { personId: person, centerId: "bad", centerStatus: "active" }] })).toBeNull();
  });
  it("rejects malformed canonical identifiers", () => {
    const f = facts();
    for (const key of ["id", "subjectPersonId", "centerId"] as const) {
      expect(projectMyTimeSelfScopeCandidate({ ...f, post: { ...f.post, [key]: "bad" } })).toBeNull();
    }
    expect(projectMyTimeSelfScopeCandidate({ ...f, principal: { ...f.principal, parentUserId: "bad" } })).toBeNull();
  });
  it("does not persist scope across fresh facts after Center revocation", () => {
    const f = facts();
    expect(projectMyTimeSelfScopeCandidate(f)).not.toBeNull();
    expect(projectMyTimeSelfScopeCandidate({ ...f, verifiedCenterRows: [] })).toBeNull();
  });
});
