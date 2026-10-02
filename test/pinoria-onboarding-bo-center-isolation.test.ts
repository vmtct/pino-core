import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal,AccessResourceContext} from "../src/modules/access-control/domain/types";
import {DomainError} from "../src/platform/errors/domain-error";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {dispatchPinoriaOnboardingTransport} from "../src/transport/bo/pinoria-onboarding-transport";

const db=env.DB,at="2026-10-02T03:30:00.000Z";
const actorUserId=createCanonicalId<"access_user">();
const centerA=createCanonicalId<"center">(),centerB=createCanonicalId<"center">();
const principal:AccessPrincipal={userId:actorUserId,staffMemberId:null,externalProvider:"cloudflare_access",externalSubject:"center-a-manager",email:"manager-a@test.invalid"};
const context={...createRequestContext("development"),actor:{actorType:"user" as const,actorId:actorUserId,subject:"center-a-manager",email:"manager-a@test.invalid"}};
const access={
  authorizeSurface:(_principal:AccessPrincipal,_surface:"BO",resource:AccessResourceContext):Promise<void>=>{expect(resource.centerId).toBe(centerA);return Promise.resolve();},
  authorize:(_principal:AccessPrincipal,permission:string,resource:AccessResourceContext):Promise<void>=>{expect(permission).toBe("pinoria.onboarding.manage");expect(resource.centerId).toBe(centerA);return Promise.resolve();},
} as unknown as AccessService;

beforeAll(async()=>{
  await db.batch([
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(actorUserId,at,at),
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'onb-iso-a','Onboarding A','Asia/Ho_Chi_Minh','active',?,?)`).bind(centerA,at,at),
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'onb-iso-b','Onboarding B','Asia/Ho_Chi_Minh','active',?,?)`).bind(centerB,at,at),
  ]);
});

async function expectDenied(kind:"students"|"staff",targetId:string){
  for(const request of [
    {method:"GET",path:`pinoria/onboarding/${kind}/${targetId}`,body:{centerId:centerA}},
    {method:"POST",path:`pinoria/onboarding/${kind}/${targetId}/grant`,body:{centerId:centerA}},
    {method:"DELETE",path:`pinoria/onboarding/${kind}/${targetId}/grant`,body:{centerId:centerA}},
  ]){
    await expect(dispatchPinoriaOnboardingTransport(env,context,access,principal,request)).rejects.toMatchObject({httpStatus:403});
  }
}

describe("PNR-ONB BO recipient Center isolation",()=>{
  it("rejects a cross-Center Student before Person/PinoriaSelf provisioning",async()=>{
    const studentId=createCanonicalId<"student_profile">(),visitId=createCanonicalId<"student_visit">();
    await db.batch([
      db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Cross Center Student',2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(studentId,at,at),
      db.prepare(`INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,source_registration_id,recorded_by_user_id,check_in_reason,created_at,updated_at,version) VALUES(?,?,?,?,NULL,?,NULL,?,?,1)`).bind(visitId,studentId,centerB,at,actorUserId,at,at),
    ]);
    await expectDenied("students",studentId);
    expect((await db.prepare(`SELECT COUNT(*) count FROM person_student_profile_links WHERE student_profile_id=?`).bind(studentId).first<{count:number}>())?.count).toBe(0);
    expect((await db.prepare(`SELECT COUNT(*) count FROM pinoria_onboarding_grants g JOIN person_student_profile_links l ON l.person_id=(SELECT person_id FROM pinoria_selfs WHERE id=g.pinoria_self_id) WHERE l.student_profile_id=?`).bind(studentId).first<{count:number}>())?.count).toBe(0);
  });

  it("rejects a cross-Center Staff before Person/PinoriaSelf provisioning",async()=>{
    const staffId=createCanonicalId<"staff_member">(),sessionId=createCanonicalId<"timekeeping_session">();
    await db.batch([
      db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,'Cross Center Staff','active',?,?,?)`).bind(staffId,`${staffId.slice(-8)}@pino.invalid`,at,at),
      db.prepare(`INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at) VALUES(?,?,?,NULL,'2026-10-02','OPEN',?,NULL,NULL,?,?)`).bind(sessionId,staffId,centerB,at,at,at),
    ]);
    await expectDenied("staff",staffId);
    expect((await db.prepare(`SELECT COUNT(*) count FROM person_staff_member_links WHERE staff_member_id=?`).bind(staffId).first<{count:number}>())?.count).toBe(0);
  });

  it("uses forbidden domain errors for target-Center mismatch",async()=>{
    const studentId=createCanonicalId<"student_profile">();
    await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'No Center Student',2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(studentId,at,at).run();
    try{await dispatchPinoriaOnboardingTransport(env,context,access,principal,{method:"GET",path:`pinoria/onboarding/students/${studentId}`,body:{centerId:centerA}});throw new Error("expected denial");}
    catch(error){expect(error).toBeInstanceOf(DomainError);expect((error as DomainError).httpStatus).toBe(403);}
  });
});

[executed on device: DESKTOP-ISRDREN (d9956ae3-c39c-46f7-84a5-f2b429143f23)]