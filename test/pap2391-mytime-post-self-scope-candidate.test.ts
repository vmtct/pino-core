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
  post: { id: postId, subjectPersonId: person, centerId: center, programKey: "MYTIME", studentId: null },
});
describe("PAP-2391 v2.2 unmounted Person ownership consistency", () => {
  it("projects own Post without Guest, affiliation, enrollment or purchase facts", () => {
    const result = projectMyTimeSelfScopeCandidate(facts());
    expect(result).toEqual({ programKey: "MYTIME", personId: person, centerId: center, postId });
    expect(Object.isFrozen(result)).toBe(true);
  });
  it("preserves stored historical Center and exact Post after transfer", () => {
    const f = facts();
    expect(projectMyTimeSelfScopeCandidate({ ...f, post: { ...f.post, centerId: other, id: id(7) } }))
      .toEqual({ programKey: "MYTIME", personId: person, centerId: other, postId: id(7) });
  });
  it("rejects another Person even with identical Center", () => {
    const f = facts();
    expect(projectMyTimeSelfScopeCandidate({ ...f, post: { ...f.post, subjectPersonId: other } })).toBeNull();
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
  it("rejects malformed stored provenance and canonical identifiers", () => {
    const f = facts();
    for (const key of ["id", "subjectPersonId", "centerId"] as const) {
      expect(projectMyTimeSelfScopeCandidate({ ...f, post: { ...f.post, [key]: "bad" } })).toBeNull();
    }
    expect(projectMyTimeSelfScopeCandidate({ ...f, principal: { ...f.principal, parentUserId: "bad" } })).toBeNull();
    expect(projectMyTimeSelfScopeCandidate({ ...f, parentPersonRows: [{ ...f.parentPersonRows[0]!, personId: "bad" }] })).toBeNull();
  });
  it("never carries prior identity proof after fresh revocation or reassociation", () => {
    const f = facts();
    expect(projectMyTimeSelfScopeCandidate(f)).not.toBeNull();
    expect(projectMyTimeSelfScopeCandidate({ ...f, parentPersonRows: [] })).toBeNull();
    expect(projectMyTimeSelfScopeCandidate({ ...f, parentPersonRows: [{ ...f.parentPersonRows[0]!, personId: other }] })).toBeNull();
  });
});
