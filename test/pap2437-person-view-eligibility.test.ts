import { describe, expect, it, vi } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { PersonViewEligibilityService, parsePersonViewSelection, type PersonViewSelection, type PersonViewAuthorityProof, type PersonViewReadScope } from "../src/modules/access-control/application/person-view-eligibility";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";

const actor: AccessPrincipal = { userId: createCanonicalId<"access_user">(), staffMemberId: null, externalProvider: "local_password", externalSubject: "synthetic", email: "synthetic@pino.invalid" };
const personId = createCanonicalId<"person">();
const studentId = createCanonicalId<"student_profile">();
const student = parsePersonViewSelection({personId, actorId: studentId, actorKind:"STUDENT", surface:"PINER", program:"AFTERSCHOOL", studentId});
const guest = parsePersonViewSelection({personId, actorId:createCanonicalId<"guest">(), actorKind:"GUEST", surface:"PINER", program:"MYTIME", studentId:null});
const parent = parsePersonViewSelection({personId, actorId:createCanonicalId<"parent_user">(), actorKind:"PARENT", surface:"PINER", program:"AFTERSCHOOL", studentId});
const manager = parsePersonViewSelection({personId, actorId:createCanonicalId<"staff_member">(), actorKind:"MANAGER", surface:"BO", centerId:createCanonicalId<"center">()});
const proof = (selection: PersonViewSelection): PersonViewAuthorityProof => {
  const readScope: PersonViewReadScope = selection.surface === "TOS" ? {kind:"TOS_SELF_PROFILE"} :
    selection.surface === "BO" ? {kind:"BO_CENTER_STAFF_DIRECTORY",centerId:selection.centerId} :
    selection.program === "AFTERSCHOOL" ? {kind:"PINER_PRIVATE_PORTFOLIO",program:"AFTERSCHOOL",subjectPersonId:selection.personId,studentId:selection.studentId} :
    {kind:"PINER_PRIVATE_PORTFOLIO",program:"MYTIME",subjectPersonId:selection.personId,studentId:null};
  return {selection,readScope,activeActor:true,activeAccount:true,canonicalReadEntitlement:true,protectedSubject:false,subjectAccessUserId:null};
};

describe("PAP-2437 Founder decision B, isolated eligibility contract", () => {
  it("does not require subject login readiness and always calls the current server-owned provider", async () => {
    const founder = {authorizeFounderHo: vi.fn(()=>Promise.resolve()),authorize: vi.fn(()=>Promise.resolve())};
    let current = true;
    const piner = {readCurrent:vi.fn((selection: PersonViewSelection)=>Promise.resolve(current?proof(selection):null))};
    const service = new PersonViewEligibilityService(founder,{readCurrent:()=>Promise.resolve(null)},piner);
    for (const selection of [student, guest, parent]) await expect(service.requireEligible(actor,selection)).resolves.toMatchObject({selection});
    current=false;
    await expect(service.requireEligible(actor,student)).rejects.toMatchObject({code:"ACCESS_SUPPORT_SESSION_DENIED"});
    expect(piner.readCurrent).toHaveBeenCalledTimes(4);
    expect(founder.authorize).toHaveBeenCalledWith(actor,"access.support.impersonate",{});
  });
  it("denies absence, mismatched subject, inactive account or actor, absent authority and protected target", async () => {
    const founder = {authorizeFounderHo:()=>Promise.resolve(),authorize:()=>Promise.resolve()};
    const team = {readCurrent:()=>Promise.resolve(null)};
    await expect(new PersonViewEligibilityService(founder,team,null).requireEligible(actor,guest)).rejects.toThrow();
    for (const result of [
      {...proof(student),activeAccount:false},
      {...proof(student),activeActor:false},
      {...proof(student),canonicalReadEntitlement:false},
      {...proof(student),protectedSubject:true},
      {...proof(student),subjectAccessUserId:actor.userId},
      proof(guest),
      {...proof(student),readScope:proof(guest).readScope},
    ]) {
      await expect(new PersonViewEligibilityService(founder,team,{readCurrent:()=>Promise.resolve(result)}).requireEligible(actor,student)).rejects.toThrow();
    }
    const readCurrent=vi.fn(()=>Promise.resolve(proof(student)));
    const deniedFounder={...founder,authorizeFounderHo:()=>Promise.reject(new Error("denied"))};
    await expect(new PersonViewEligibilityService(deniedFounder,team,{readCurrent}).requireEligible(actor,student)).rejects.toThrow();
    await expect(new PersonViewEligibilityService(founder,team,{readCurrent}).requireEligible({...actor,externalProvider:"support"},student)).rejects.toThrow();
    expect(readCurrent).not.toHaveBeenCalled();
  });
  it("rejects arbitrary context, extra claims, cross-student selection and forged Team proof", async () => {
    for (const input of [
      {...student,studentId:createCanonicalId<"student_profile">()},
      {...student,mode:"ACT"},
      {...guest,program:"AFTERSCHOOL",studentId},
      {...manager,centerId:null},
      {...manager,actorKind:"STAFF"},
      {...student,loginReady:true},
    ]) expect(()=>parsePersonViewSelection(input)).toThrow();
    const founder = {authorizeFounderHo:()=>Promise.resolve(),authorize:()=>Promise.resolve()};
    const service=new PersonViewEligibilityService(founder,{readCurrent:()=>Promise.resolve(proof(manager))},null);
    await expect(service.requireEligible(actor,manager)).rejects.toThrow();
  });
});
