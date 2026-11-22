import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import "./helpers/enable-legacy-person-actor-fixture-views";
import {createRequestContext} from "../src/app/request-context";
import {ParticipationSettlementService} from "../src/modules/participation/application/participation-settlement-service";
import {SessionLearningOwnerService} from "../src/modules/participation/application/session-learning-owner-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";

const db=env.DB,clock=()=>new Date("2026-08-28T05:00:00.000Z"),context=()=>createRequestContext("development");
let sequence=1;

describe("Session Learning Owner authority",()=>{
  it("assigns once, replays, changes with version/reason, and synchronizes Diary snapshots",async()=>{
    const f=await fixture("owner-change"),owners=new SessionLearningOwnerService(db,clock),settlements=new ParticipationSettlementService(db,clock);
    const assign={...replay(),staffMemberId:f.staffA,actorUserId:f.userId},first=await owners.assign(context(),f.sessionId,assign),again=await owners.assign(context(),f.sessionId,assign);
    expect(first).toMatchObject({sessionId:f.sessionId,staffMemberId:f.staffA,version:1});expect(again).toEqual(first);
    const settled=await settlements.settleWithDiary(context(),{...replay(),studentProfileId:f.studentId,sessionId:f.sessionId,basis:"AUTHORIZED_EXCEPTION",attendanceStatus:"PRESENT",recordedAt:"2026-09-02T04:00:00.000Z",recordedByUserId:f.userId,authorizedByUserId:f.userId,authorizationReason:"Authority fixture",authorizedConsequence:"NO_SERVICE_UNIT",diary:{syllabusId:f.syllabusId,learningOwnerStaffId:f.staffA,learningNote:"Before owner change"}});
    const changed=await owners.assign(context(),f.sessionId,{...replay(),staffMemberId:f.staffB,actorUserId:f.userId,expectedVersion:1,reason:"Mentor handoff"});
    expect(changed).toMatchObject({staffMemberId:f.staffB,version:2,changeReason:"Mentor handoff"});
    const diary=await db.prepare(`SELECT learning_owner_staff_id,version,correction_reason FROM classroom_diaries WHERE id=?`).bind(settled.diary.id).first<{learning_owner_staff_id:string;version:number;correction_reason:string|null}>();
    expect(diary).toEqual({learning_owner_staff_id:f.staffB,version:2,correction_reason:"Mentor handoff"});
    await expect(db.prepare(`UPDATE classroom_diaries SET learning_owner_staff_id=? WHERE id=?`).bind(f.staffA,settled.diary.id).run()).rejects.toThrow(/DIARY_LEARNING_OWNER_MISMATCH/);
    await expect(owners.assign(context(),f.sessionId,{...replay(),staffMemberId:f.staffA,actorUserId:f.userId,expectedVersion:1,reason:"Stale handoff"})).rejects.toMatchObject({code:"LEARNING_OWNER_STALE_VERSION"});
    expect(await auditCount("learning.learning_owner_assigned",f.sessionId)).toBe(1);expect(await auditCount("learning.learning_owner_changed",f.sessionId)).toBe(1);
  });
  it("serializes competing owner changes and converges exact concurrent replay",async()=>{
    const f=await fixture("owner-race"),owners=new SessionLearningOwnerService(db,clock),staffC=createCanonicalId<"staff_member">(),at=clock().toISOString();
    await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Race C','active',?,?)`).bind(staffC,at,at).run();
    await owners.assign(context(),f.sessionId,{...replay(),staffMemberId:f.staffA,actorUserId:f.userId});
    const changeB={...replay(),staffMemberId:f.staffB,actorUserId:f.userId,expectedVersion:1,reason:"Race B"},changeC={...replay(),staffMemberId:staffC,actorUserId:f.userId,expectedVersion:1,reason:"Race C"};
    const raced=await Promise.allSettled([owners.assign(context(),f.sessionId,changeB),owners.assign(context(),f.sessionId,changeC)]);
    expect(raced.filter(result=>result.status==="fulfilled")).toHaveLength(1);expect(raced.filter(result=>result.status==="rejected")).toHaveLength(1);
    expect((raced.find(result=>result.status==="rejected") as PromiseRejectedResult).reason).toMatchObject({code:"LEARNING_OWNER_STALE_VERSION"});
    const current=await owners.get(f.sessionId);expect(current?.version).toBe(2);expect([f.staffB,staffC]).toContain(current?.staffMemberId);expect(await auditCount("learning.learning_owner_changed",f.sessionId)).toBe(1);expect(await receiptCount(f.sessionId)).toBe(2);
    const nextStaff=current?.staffMemberId===f.staffB?staffC:f.staffB,exact={...replay(),staffMemberId:nextStaff,actorUserId:f.userId,expectedVersion:2,reason:"Exact concurrent replay"};
    const [one,two]=await Promise.all([owners.assign(context(),f.sessionId,exact),owners.assign(context(),f.sessionId,exact)]);expect(two).toEqual(one);expect(one).toMatchObject({staffMemberId:nextStaff,version:3});expect(await auditCount("learning.learning_owner_changed",f.sessionId)).toBe(2);expect(await receiptCount(f.sessionId)).toBe(3);
  });
  it("rejects PRESENT without a Session owner and refuses inactive owner assignment",async()=>{
    const f=await fixture("owner-guards"),owners=new SessionLearningOwnerService(db,clock),settlements=new ParticipationSettlementService(db,clock),inactive=createCanonicalId<"staff_member">(),at=clock().toISOString();
    await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Inactive owner','inactive',?,?)`).bind(inactive,at,at).run();
    await expect(settlements.settleWithDiary(context(),{...replay(),studentProfileId:f.studentId,sessionId:f.sessionId,basis:"AUTHORIZED_EXCEPTION",attendanceStatus:"PRESENT",recordedAt:"2026-09-02T04:00:00.000Z",authorizedByUserId:f.userId,authorizationReason:"Guard fixture",authorizedConsequence:"NO_SERVICE_UNIT",diary:{syllabusId:f.syllabusId,learningOwnerStaffId:f.staffA}})).rejects.toMatchObject({code:"LEARNING_OWNER_NOT_ASSIGNED"});
    expect(await countWhere("session_participations","session_id",f.sessionId)).toBe(0);
    await expect(owners.assign(context(),f.sessionId,{...replay(),staffMemberId:inactive,actorUserId:f.userId})).rejects.toMatchObject({code:"WORKFORCE_STAFF_MEMBER_INACTIVE"});
    expect(await owners.get(f.sessionId)).toBeNull();
  });
});

interface Fixture{userId:CanonicalId<"access_user">;staffA:CanonicalId<"staff_member">;staffB:CanonicalId<"staff_member">;studentId:CanonicalId<"student_profile">;sessionId:CanonicalId<"session">;syllabusId:CanonicalId<"syllabus">}
async function fixture(seed:string):Promise<Fixture>{
  const userId=createCanonicalId<"access_user">(),staffA=createCanonicalId<"staff_member">(),staffB=createCanonicalId<"staff_member">(),centerId=createCanonicalId<"center">(),pathId=createCanonicalId<"path_program">(),studentId=createCanonicalId<"student_profile">(),sessionId=createCanonicalId<"session">(),syllabusId=createCanonicalId<"syllabus">(),at=clock().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(userId,at,at),
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staffA,`${seed} A`,at,at),
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staffB,`${seed} B`,at,at),
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId,`${seed}-${centerId.slice(-6)}`,seed,at,at),
    db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`).bind(pathId,`${seed}-${pathId.slice(-6)}`,seed,at,at),
    db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,6,'YEAR_MONTH','ACTIVE',?,?,1)`).bind(studentId,seed,at,at),
    db.prepare(`INSERT INTO syllabi(id,path_program_id,title,publication_status,sort_order,version,created_at,updated_at) VALUES(?,?,?,'PUBLISHED',0,1,?,?)`).bind(syllabusId,pathId,seed,at,at),
    db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,calendar_provenance_json,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,'2026-09-02','2026-09-02T09:00','2026-09-02T11:00','2026-09-02T02:00:00.000Z','2026-09-02T04:00:00.000Z','Asia/Ho_Chi_Minh','{}','SCHEDULED',1,?,?,?)`).bind(sessionId,centerId,pathId,userId,at,at),
  ]);
  return{userId,staffA,staffB,studentId,sessionId,syllabusId};
}
function replay(){return{idempotencyKeyHash:(sequence++).toString(16).padStart(64,"0"),requestFingerprint:(sequence++).toString(16).padStart(64,"0")};}
async function auditCount(action:string,subjectId:string){return Number((await db.prepare(`SELECT count(*) count FROM audit_events WHERE action=? AND subject_id=?`).bind(action,subjectId).first<{count:number}>())?.count??0);}
async function receiptCount(subjectId:string){return Number((await db.prepare(`SELECT count(*) count FROM command_receipts WHERE command_scope='participation.session_learning_owner.assign' AND subject_id=?`).bind(subjectId).first<{count:number}>())?.count??0);}
async function countWhere(table:string,column:string,value:string){return Number((await db.prepare(`SELECT count(*) count FROM ${table} WHERE ${column}=?`).bind(value).first<{count:number}>())?.count??0);}
