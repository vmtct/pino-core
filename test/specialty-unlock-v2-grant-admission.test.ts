import { describe, expect, it } from "vitest";
import {
  admitStudentSpecialtyGrant,
  SpecialtyGrantAdmissionError,
  type SpecialtyGrantCreateInput,
  type VerifiedBoGrantContext,
  type V2SpecialtyGrantCatalogFact,
  type AuthorizedPrerequisiteEvidence,
} from "../src/modules/catalog/domain/specialty-unlock-v2-grant-admission";

const command: SpecialtyGrantCreateInput = {
  studentId: "student-A", centerId: "center-A",
  specialtyId: "anime", startDate: "2026-11-05",
};
const actor: VerifiedBoGrantContext = {
  actorRole: "MANAGER", authorizedCenterIds: new Set(["center-A"]),
  centerId: "center-A", studentId: "student-A",
  studentCenterId: "center-A", studentStatus: "ACTIVE",
  studentPathProgramId: "art", currentLocalDate: "2026-11-05",
};
const catalog: V2SpecialtyGrantCatalogFact = {
  id: "anime", pathProgramId: "art", status: "ACTIVE", prerequisiteSpecialtyIds: [],
};
const results: AuthorizedPrerequisiteEvidence = {
  sourceAvailable: false, completedSpecialtyIdsForVerifiedStudent: new Set(),
};
function denied(code: string, args: {
  command?: SpecialtyGrantCreateInput;
  actor?: VerifiedBoGrantContext;
  catalog?: V2SpecialtyGrantCatalogFact;
  results?: AuthorizedPrerequisiteEvidence;
} = {}) {
  try {
    admitStudentSpecialtyGrant(args.command ?? command,args.actor ?? actor,args.catalog ?? catalog,args.results ?? results);
    return "NO_DENIAL";
  } catch (error) {
    expect(error).toBeInstanceOf(SpecialtyGrantAdmissionError);
    const actual = (error as SpecialtyGrantAdmissionError).code;
    expect(actual).toBe(code);
    return actual;
  }
}
describe("PAP-1518 / SPEC-UNLOCK BO grant create-only admission", () => {
  it("admits a today start for an active enrolled Student with zero prerequisites", () => {
    expect(admitStudentSpecialtyGrant(command,actor,catalog,results)).toEqual({
      studentId:"student-A",centerId:"center-A",specialtyId:"anime",
      startDate:"2026-11-05",effectiveNow:true,
    });
  });
  it("permits future start but does not mark it effective now", () => {
    const result = admitStudentSpecialtyGrant({...command,startDate:"2026-11-06"},actor,catalog,results);
    expect(result.effectiveNow).toBe(false);
  });
  it("rejects older start date until Founder determines historical grant policy", () => {
    denied("HISTORICAL_START_UNDECIDED",{command:{...command,startDate:"2026-11-04"}});
  });
  it("rejects malformed calendar dates including Feb 30", () => {
    denied("DATE_INVALID",{command:{...command,startDate:"2026-02-30"}});
  });
  it("never promotes HO Founder or TOS Staff to BO Manager", () => {
    denied("ACTOR_NOT_MANAGER",{actor:{...actor,actorRole:"FOUNDER"}});
    denied("ACTOR_NOT_MANAGER",{actor:{...actor,actorRole:"STAFF"}});
  });
  it("denies a forged request Center and nonassigned Center", () => {
    denied("CENTER_UNAUTHORIZED",{command:{...command,centerId:"center-B"}});
    denied("CENTER_UNAUTHORIZED",{actor:{...actor,authorizedCenterIds:new Set(["center-B"])}});
  });
  it("rejects other Student, wrong canonical enrollment Center, inactive Student", () => {
    denied("STUDENT_CENTER_MISMATCH",{command:{...command,studentId:"student-B"}});
    denied("STUDENT_CENTER_MISMATCH",{actor:{...actor,studentCenterId:"center-B"}});
    denied("STUDENT_INACTIVE",{actor:{...actor,studentStatus:"INACTIVE"}});
  });
  it("denies draft Specialty, missing catalog identity and unresolved cross Path", () => {
    denied("SPECIALTY_INACTIVE",{catalog:{...catalog,status:"DRAFT"}});
    denied("SPECIALTY_INACTIVE",{command:{...command,specialtyId:"fake-specialty"}});
    denied("PATH_MISMATCH",{catalog:{...catalog,pathProgramId:"piano"}});
  });
  it("does not infer prerequisite completion from an unlock or unverified Diary", () => {
    const withPrereq = {...catalog,prerequisiteSpecialtyIds:["intro","colors"]};
    denied("PREREQUISITE_RESULT_UNAVAILABLE",{catalog:withPrereq});
    denied("PREREQUISITE_SPECIALTY_INCOMPLETE",{
      catalog:withPrereq,
      results:{sourceAvailable:true,completedSpecialtyIdsForVerifiedStudent:new Set(["intro"])},
    });
    const yes = admitStudentSpecialtyGrant(command,actor,withPrereq,{
      sourceAvailable:true,completedSpecialtyIdsForVerifiedStudent:new Set(["intro","colors"]),
    });
    expect(yes.specialtyId).toBe("anime");
  });
  it("preserves input and cannot create a durable grant by itself", () => {
    admitStudentSpecialtyGrant(command,actor,catalog,results);
    expect(command).toEqual({
      studentId:"student-A",centerId:"center-A",specialtyId:"anime",startDate:"2026-11-05",
    });
    expect([...actor.authorizedCenterIds]).toEqual(["center-A"]);
  });
});
