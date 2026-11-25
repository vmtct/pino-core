import { describe, expect, it } from "vitest";
import { eligibleRelationshipTarget, canReadLeadAggregate, expectedLeadVersion, leadContactDeclaration, leadMemberDeclaration, leadRelationshipDeclaration } from "../src/modules/acquisition/domain/lead-household";
const at = new Date("2026-11-25T00:00:00Z");
const seed = { displayName: "Candidate", intendedRoles: ["STUDENT"] };
const id = (n: number) => "019abf00-1111-7000-8000-" + String(n).padStart(12, "0");

describe("PAP-2287 Lead household declarations", () => {
  it("normalizes a contact without inferring Person or member", () => {
    expect(leadContactDeclaration({ phone: "+84 901 234 567", contactDisplayName: " Candidate " })).toEqual({ phone: "0901234567", contactDisplayName: "Candidate" });
    expect(leadContactDeclaration({ phone: "0901234567" }).contactDisplayName).toBeNull();
    expect(() => leadContactDeclaration({ phone: "0901234567", personId: id(3) })).toThrow();
  });
  it("preserves nullable demographics and canonical multi-role intent", () => {
    const m = leadMemberDeclaration({ ...seed, intendedRoles: ["GUEST", "PARENT", "STUDENT"] }, at);
    expect(m).toMatchObject({ intendedRoles: ["PARENT", "STUDENT", "GUEST"], gender: null, birthPrecision: "UNKNOWN", birthYear: null, birthMonth: null, birthDay: null, reportedAge: null, ageObservedAt: null });
  });
  it.each([[], ["STUDENT", "STUDENT"], ["MANAGER"], ["Parent"], null].map(roles => ({ roles })))("rejects invalid or duplicate roles %j", ({ roles }) => {
    expect(() => leadMemberDeclaration({ ...seed, intendedRoles: roles }, at)).toThrow();
  });
  it("stores reported age without fabricating birth date; observation time is server-owned", () => {
    expect(leadMemberDeclaration({ ...seed, reportedAge: 8 }, at)).toMatchObject({ reportedAge: 8, ageObservedAt: at.toISOString(), birthYear: null, birthPrecision: "UNKNOWN" });
    expect(() => leadMemberDeclaration({ ...seed, reportedAge: 8, ageObservedAt: at.toISOString() }, at)).toThrow();
  });
  it("accepts actual supplied date precision", () => {
    expect(leadMemberDeclaration({ ...seed, birthPrecision: "YEAR", birthYear: 2018 }, at)).toMatchObject({ birthYear: 2018, birthMonth: null, birthDay: null });
    expect(leadMemberDeclaration({ ...seed, birthPrecision: "FULL", birthYear: 2020, birthMonth: 2, birthDay: 29 }, at).birthDay).toBe(29);
  });
  it.each([
    { reportedAge: -1 }, { reportedAge: 1.5 }, { birthYear: 2018 },
    { birthPrecision: "MONTH", birthYear: 2018 }, { birthPrecision: "FULL", birthYear: 2021, birthMonth: 2, birthDay: 29 },
    { birthPrecision: "FULL", birthYear: 2026, birthMonth: 12, birthDay: 1 },
    { birthPrecision: "YEAR", birthYear: 2018, reportedAge: 8 }, { interestKinds: ["ART"] }, { createdBy: id(1) }, { centerId: id(1) }
  ])("rejects inconsistent or client-owned fields %j", extra => {
    expect(() => leadMemberDeclaration({ ...seed, ...extra }, at)).toThrow();
  });
  it("records interests separately from actual submissions", () => {
    expect(leadMemberDeclaration({ ...seed, interestKinds: ["MYTIME_PIANO","AFTERSCHOOL_ART"] }, at)).toMatchObject({ interestKinds: ["AFTERSCHOOL_ART","MYTIME_PIANO"] });
    expect(()=>leadMemberDeclaration({...seed,interestKinds:["MYTIME_PIANO","MYTIME_PIANO"]},at)).toThrow();
  });
  it("requires aggregate CAS version", () => {
    expect(expectedLeadVersion(3)).toBe(3);
    for (const v of [undefined, null, 0, -1, 2.5, "3"]) expect(() => expectedLeadVersion(v)).toThrow();
  });
  it("creates only directed declarations for active same-Lead endpoints", () => {
    const student=leadMemberDeclaration(seed,at);const parent=leadMemberDeclaration({...seed,intendedRoles:["PARENT"]},at);
    const members = [{...parent, id: id(2), leadId: id(1), status: "ACTIVE" as const }, {...student, id: id(3), leadId: id(1), status: "ACTIVE" as const }, {...student, id: id(4), leadId: id(5), status: "ACTIVE" as const }, {...student, id: id(6), leadId: id(1), status: "RETIRED" as const }];
    const r = { fromMemberId: id(2), toMemberId: id(3), relationLabel: "Parent" };
    expect(leadRelationshipDeclaration(r, id(1), members)).toEqual({ ...r, status: "DECLARED" });
    for (const toMemberId of [id(2), id(4), id(6), id(7), "MEM-MOCK-001"]) expect(() => leadRelationshipDeclaration({ ...r, toMemberId }, id(1), members)).toThrow();
    expect(() => leadRelationshipDeclaration({ ...r, status: "CONFIRMED" }, id(1), members)).toThrow();
    for(const extra of [{reportedAge:18},{},{birthPrecision:"YEAR",birthYear:2008}]){const guest=leadMemberDeclaration({...seed,intendedRoles:["GUEST"],...extra},at);expect(()=>leadRelationshipDeclaration(r,id(1),[members[0]!,{...members[1]!,...guest}],at)).toThrow();}
    const minor=leadMemberDeclaration({...seed,intendedRoles:["GUEST"],reportedAge:8},at);expect(leadRelationshipDeclaration(r,id(1),[members[0]!,{...members[1]!,...minor}],at).status).toBe("DECLARED");
  });
  it("uses conservative calendar bounds for full and partial Guest DOB and observed age",()=>{
    const guest=(extra:Record<string,unknown>)=>leadMemberDeclaration({...seed,intendedRoles:["GUEST"],...extra},at);
    expect(eligibleRelationshipTarget(guest({birthPrecision:"FULL",birthYear:2008,birthMonth:11,birthDay:25}),at)).toBe(false);
    expect(eligibleRelationshipTarget(guest({birthPrecision:"FULL",birthYear:2008,birthMonth:11,birthDay:26}),at)).toBe(true);
    expect(eligibleRelationshipTarget(guest({birthPrecision:"MONTH",birthYear:2008,birthMonth:11}),at)).toBe(false);
    expect(eligibleRelationshipTarget(guest({birthPrecision:"YEAR",birthYear:2009}),at)).toBe(true);
    expect(eligibleRelationshipTarget(guest({reportedAge:17}),new Date("2026-11-26T00:00:00Z"))).toBe(false);
    expect(eligibleRelationshipTarget(guest({birthPrecision:"FULL",birthYear:2012,birthMonth:2,birthDay:29}),new Date("2030-02-28T00:00:00Z"))).toBe(false);
  });
  it("fails closed for unassigned, mixed and unauthorized Center aggregates", () => {
    const scope = { global: false, centerIds: [id(1)] };
    expect(canReadLeadAggregate(scope, [id(1), id(1)])).toBe(true);
    for (const centers of [[], [null], [id(2)], [id(1), null], [id(1), id(2)]]) expect(canReadLeadAggregate(scope, centers)).toBe(false);
    expect(canReadLeadAggregate({ global: false, centerIds: [id(1), id(2)] }, [id(1), id(2)])).toBe(false);
    expect(canReadLeadAggregate({ global: true, centerIds: [] }, [null, id(2)])).toBe(true);
    expect(canReadLeadAggregate({ global: false, centerIds: [] }, [id(1)])).toBe(false);
  });
});
