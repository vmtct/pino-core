import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {OpenStudioCenterAuthorityService} from "../src/modules/open-studio/application/open-studio-center-authority-service";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal,AccessResourceContext} from "../src/modules/access-control/domain/types";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {dispatchPinoriaOnboardingTransport} from "../src/transport/bo/pinoria-onboarding-transport";

const db=env.DB;
const at="2026-08-20T10:00:00.000Z";
const recordedAt="2026-08-20T10:30:00.000Z";
const endAt="2026-08-20T11:00:00.000Z";
const hash=(value:string)=>value.charCodeAt(0).toString(16).padStart(2,"0").repeat(32);
const ctx=()=>createRequestContext("development");

async function seed(label:string){
  const user=createCanonicalId<"access_user">(),center=createCanonicalId<"center">(),student=createCanonicalId<"student_profile">(),house=createCanonicalId<"house_membership">(),path=createCanonicalId<"path_program">(),session=createCanonicalId<"session">(),participation=createCanonicalId<"session_participation">(),attendance=createCanonicalId<"attendance">();
  await db.batch([
    db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(user,at,at),
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(center,`${label}-${center.slice(-8)}`,label,at,at),
    db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(student,label,at,at),
    db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`).bind(path,`${label}-${path.slice(-8)}`,label,at,at),
    db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,calendar_provenance_json,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,'2026-08-20','2026-08-20T10:00','2026-08-20T11:00','2026-08-20T03:00:00.000Z','2026-08-20T04:00:00.000Z','Asia/Ho_Chi_Minh','[]','SCHEDULED',1,?,?,?)`).bind(session,center,path,user,at,at),
  ]);
  await db.batch([
    db.prepare(`INSERT INTO session_participations(id,student_profile_id,session_id,participation_basis,commercial_consequence,authorized_by_user_id,authorization_reason,settled_at,created_at) VALUES(?,?,?,'AUTHORIZED_EXCEPTION','NO_SERVICE_UNIT',?,'PAP481 fixture','2026-08-20T04:00:00.000Z',?)`).bind(participation,student,session,user,at),
    db.prepare(`INSERT INTO attendance_records(id,session_participation_id,status,recorded_at,recorded_by_user_id,created_at,updated_at,version) VALUES(?,?,'PRESENT','2026-08-20T04:00:00.000Z',?,?,?,1)`).bind(attendance,participation,user,at,at),
  ]);
  await db.prepare(`INSERT INTO house_memberships(id,student_id,joined_at,source_attendance_id,created_at) VALUES(?,?,?,?,?)`).bind(house,student,at,attendance,at).run();
  return{user,center,student,house,path};
}

function assign(f:Awaited<ReturnType<typeof seed>>,key:string,fingerprint:string,path=false){
  return{houseMembershipId:f.house,centerId:f.center,effectiveFrom:at,idempotencyKeyHash:hash(key),requestFingerprint:hash(fingerprint),...(path?{pathProgramId:f.path}:{})};
}

describe("PAP-481 remediation",()=>{
  it("persists end provenance only for the winning mutation across stale-read and same-key races",async()=>{
    for(const kind of ["member","path"] as const){
      const isPath=kind==="path",f=await seed(`stale-${kind}`),winner=new OpenStudioCenterAuthorityService(db,()=>new Date(recordedAt));
      const assignment=isPath
        ?await winner.assignMemberPathCenter(ctx(),assign(f,"m","n",true) as ReturnType<typeof assign>&{pathProgramId:CanonicalId<"path_program">})
        :await winner.assignMemberCenter(ctx(),assign(f,"o","p"));
      const base={houseMembershipId:f.house,centerId:f.center,effectiveUntilExclusive:endAt,endedByUserId:f.user,reason:"Concurrent cleanup"};
      const winnerInput={...base,idempotencyKeyHash:hash("q"),requestFingerprint:hash("r")};
      if(isPath)await winner.endMemberPathCenter(ctx(),{...winnerInput,pathProgramId:f.path});else await winner.endMemberCenter(ctx(),winnerInput);
      const stale=new OpenStudioCenterAuthorityService(db,()=>new Date(recordedAt)),override=stale as unknown as {find:()=>Promise<typeof assignment>};
      override.find=()=>Promise.resolve(assignment);
      const loserInput={...base,idempotencyKeyHash:hash("s"),requestFingerprint:hash("t")};
      await expect(isPath?stale.endMemberPathCenter(ctx(),{...loserInput,pathProgramId:f.path}):stale.endMemberCenter(ctx(),loserInput)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
      const scope=isPath?"open_studio.member_path_center.end":"open_studio.member_center.end",action=isPath?"open_studio.member_path_center_ended":"open_studio.member_center_ended";
      expect(Number((await db.prepare(`SELECT count(*) count FROM command_receipts WHERE command_scope=? AND subject_id=?`).bind(scope,assignment.id).first<{count:number}>())?.count??0)).toBe(1);
      expect(Number((await db.prepare(`SELECT count(*) count FROM audit_events WHERE action=? AND subject_id=?`).bind(action,assignment.id).first<{count:number}>())?.count??0)).toBe(1);

      const same=await seed(`same-${kind}`),service=new OpenStudioCenterAuthorityService(db,()=>new Date(recordedAt));
      const sameAssignment=isPath
        ?await service.assignMemberPathCenter(ctx(),assign(same,"u","v",true) as ReturnType<typeof assign>&{pathProgramId:CanonicalId<"path_program">})
        :await service.assignMemberCenter(ctx(),assign(same,"w","x"));
      const sameBase={houseMembershipId:same.house,centerId:same.center,effectiveUntilExclusive:endAt,endedByUserId:same.user,reason:"Same-key cleanup",idempotencyKeyHash:hash("y"),requestFingerprint:hash("z")};
      const sameCall=()=>isPath?service.endMemberPathCenter(ctx(),{...sameBase,pathProgramId:same.path}):service.endMemberCenter(ctx(),sameBase);
      await Promise.allSettled([sameCall(),sameCall()]);
      await expect(sameCall()).resolves.toMatchObject({id:sameAssignment.id});
      expect(Number((await db.prepare(`SELECT count(*) count FROM command_receipts WHERE command_scope=? AND subject_id=?`).bind(scope,sameAssignment.id).first<{count:number}>())?.count??0)).toBe(1);
      expect(Number((await db.prepare(`SELECT count(*) count FROM audit_events WHERE action=? AND subject_id=?`).bind(action,sameAssignment.id).first<{count:number}>())?.count??0)).toBe(1);
    }
  });

  it("denies onboarding GET, grant, and revoke after member Center authority ends",async()=>{
    const f=await seed(`onboarding-ended-${createCanonicalId().slice(-8)}`),now=Date.now(),from=new Date(now-60_000).toISOString(),until=new Date(now-1_000).toISOString(),assignmentId=createCanonicalId<"open_studio_center_assignment">();
    await db.prepare(`INSERT INTO open_studio_member_center_assignments(id,house_membership_id,center_id,effective_from,effective_until_exclusive,assigned_at,assigned_by_user_id,assignment_reason,ended_at,ended_by_user_id,end_reason,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(assignmentId,f.house,f.center,from,until,from,f.user,"Onboarding scope",until,f.user,"Ended",from).run();
    const principal:AccessPrincipal={userId:f.user,staffMemberId:null,externalProvider:"cloudflare_access",externalSubject:"pap481-manager",email:"manager@test.invalid"};
    const access={authorizeSurface:(_p:AccessPrincipal,_s:"BO",resource:AccessResourceContext)=>{expect(resource.centerId).toBe(f.center);return Promise.resolve();},authorize:(_p:AccessPrincipal,permission:string,resource:AccessResourceContext)=>{expect(permission).toBe("pinoria.onboarding.manage");expect(resource.centerId).toBe(f.center);return Promise.resolve();}} as unknown as AccessService;
    const context={...ctx(),actor:{actorType:"user" as const,actorId:f.user,subject:"pap481-manager",email:"manager@test.invalid"}};
    for(const request of [
      {method:"GET",path:`pinoria/onboarding/students/${f.student}`,body:{centerId:f.center}},
      {method:"POST",path:`pinoria/onboarding/students/${f.student}/grant`,body:{centerId:f.center}},
      {method:"DELETE",path:`pinoria/onboarding/students/${f.student}/grant`,body:{centerId:f.center}},
    ])await expect(dispatchPinoriaOnboardingTransport(env,context,access,principal,request)).rejects.toMatchObject({httpStatus:403});
  });
});
