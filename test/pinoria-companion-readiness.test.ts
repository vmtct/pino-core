import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {ParticipationSettlementService} from "../src/modules/participation/application/participation-settlement-service";
import {PinoriaCompanionReadinessService} from "../src/modules/pinoria/application/pinoria-companion-readiness-service";
import {PinoriaCompanionRitualService} from "../src/modules/pinoria/application/pinoria-companion-ritual-service";
import {PinoriaLearningEvidenceProvider} from "../src/modules/participation/application/pinoria-learning-evidence-provider";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeTosLearningAsPrincipal,type TosLearningRequest} from "../src/transport/tos/tos-transport";

const db=env.DB,now="2026-08-30T06:30:00.000Z",clock=()=>new Date(now),ctx=()=>createRequestContext("development"),settlements=new ParticipationSettlementService(db,clock);
let access:AccessService,founder:AccessPrincipal,sequence=10_000;
const permissions=["pinoria.activity.view","pinoria.reward.grant","pinoria.competency.award","pinoria.companion.feed","pinoria.companion.ritual"];

beforeAll(async()=>{const bootstrap=await ensureFounderBootstrap(db,ctx(),"readiness-founder@pino.invalid");await ensurePermissionRegistry(db,ctx());access=new AccessService(db);founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider: "local_password",externalSubject:"readiness-founder",email:bootstrap.normalizedEmail};});

describe("Pinoria Companion readiness",()=>{
  it("grants Fruit once per ACTIVE Diary, replays, denies bad evidence/permission, and serializes concurrent grants",async()=>{
    const f=await fixture("readiness-grant"),d1=await diary(f),request=grantRequest(f,d1,"grant-once"),first=await tos(f,request),again=await tos(f,request);
    expect(first.status).toBe(201);expect(again.body).toEqual(first.body);expect(data<{fruitBalanceAfter:number}>(first).fruitBalanceAfter).toBe(1);
    const semanticReplay=await tos(f,{...request,idempotencyKey:"grant-same-diary-new-key"});expect(semanticReplay.status).toBe(201);expect(data<{grantEventId:string}>(semanticReplay).grantEventId).toBe(data<{grantEventId:string}>(first).grantEventId);
    const d2=await diary(f),changed=await tos(f,{...grantRequest(f,d2,"grant-once")});expect(changed.status).toBe(409);
    const other=await seedLearner("wrong-evidence"),mismatch=await tos(f,{...grantRequest(f,d1,"grant-wrong-learner"),body:{centerId:f.centerId,studentProfileId:other,classroomDiaryId:d1}});expect(mismatch.status).toBe(409);
    const otherCenter=await seedCenter("wrong-evidence-center"),otherCenterStaff=await staffUser("wrong-center-grant",["pinoria.reward.grant"],otherCenter),wrongCenter=await executeTosLearningAsPrincipal(env,{...grantRequest(f,d1,"grant-wrong-center"),body:{centerId:otherCenter,studentProfileId:f.studentId,classroomDiaryId:d1}},otherCenterStaff.principal);expect(wrongCenter.status).toBe(409);
    const inactiveDiary=await diary(f),attendance=await attendanceForDiary(inactiveDiary);await settlements.correctAttendanceOutcome(ctx(),attendance.id,{...replay(),expectedAttendanceVersion:attendance.version,status:"ABSENT",expectedDiaryVersion:1,correctedByUserId:f.userId,reason:"Void readiness evidence"});const inactive=await tos(f,grantRequest(f,inactiveDiary,"grant-inactive-diary"));expect(inactive.status).toBe(409);
    const limited=await staffUser("readiness-limited",["pinoria.activity.view"],f.centerId),denied=await executeTosLearningAsPrincipal(env,grantRequest(f,d2,"grant-denied"),limited.principal);expect(denied.status).toBe(403);
    const d3=await diary(f),d4=await diary(f),[c1,c2]=await Promise.all([tos(f,grantRequest(f,d3,"grant-concurrent-a")),tos(f,grantRequest(f,d4,"grant-concurrent-b"))]);expect([c1.status,c2.status]).toEqual([201,201]);
    const state=await new PinoriaCompanionReadinessService(db,new PinoriaLearningEvidenceProvider(db),clock).state(f.studentId);expect(state.fruitBalance).toBe(3);expect(await count(`pinoria_fruit_grant_events`,`student_profile_id=?`,f.studentId)).toBe(3);
  });
  it("feeds only the selected Companion, reaches Lv1 readiness, and creates TV state only through Ritual",async()=>{
    const f=await fixture("readiness-lv1"),other=await seedCompanion(f,"other",1,0),d1=await diary(f),d2=await diary(f);await tos(f,grantRequest(f,d1,"lv1-fruit-1"));await tos(f,grantRequest(f,d2,"lv1-fruit-2"));
    const feed1=feedRequest(f,f.companionId,"lv1-feed-1"),first=await tos(f,feed1),replayed=await tos(f,feed1);expect(first.status).toBe(201);expect(replayed.body).toEqual(first.body);expect(data<Record<string,unknown>>(first)).toMatchObject({companionId:f.companionId,fruitBalanceAfter:1,materializationLevel:1,stageFeedCount:1,state:"GROWING",readinessRuleKey:null});
    expect(await progression(other.companionId)).toMatchObject({materialization_level:1,stage_feed_count:0,state:"GROWING"});expect(await count(`pinoria_tv_presentation_events`,`student_profile_id=?`,f.studentId)).toBe(0);
    const second=await tos(f,feedRequest(f,f.companionId,"lv1-feed-2"));expect(data<Record<string,unknown>>(second)).toMatchObject({fruitBalanceAfter:0,stageFeedCount:2,state:"READY_FOR_RITUAL",readinessRuleKey:"FEED_2"});expect(await count(`pinoria_tv_presentation_events`,`student_profile_id=?`,f.studentId)).toBe(0);
    const ritual=await new PinoriaCompanionRitualService(db,clock).advance(ctx(),{...replay(),studentProfileId:f.studentId,centerId:f.centerId,speciesId:f.speciesId,presentationProfileKey:"companion-ritual-v1"});expect(ritual).toMatchObject({companionId:f.companionId,fromLevel:1,toLevel:2});expect(await progression(f.companionId)).toMatchObject({materialization_level:2,stage_feed_count:0,state:"GROWING",readiness_rule_key:null});
    const tv=(await db.prepare(`SELECT event_kind FROM pinoria_tv_presentation_events WHERE student_profile_id=? ORDER BY sequence`).bind(f.studentId).all<{event_kind:string}>()).results;expect(tv.map(row=>row.event_kind)).toEqual(["COMPANION_RITUAL"]);
  });

  it("requires five new Lv2 feeds plus persistent Water Sigil and hard-blocks undefined Lv3",async()=>{
    const f=await fixture("readiness-lv2",2,0),diaries=[] as CanonicalId<"classroom_diary">[];for(let i=0;i<5;i++){const d=await diary(f);diaries.push(d);expect((await tos(f,grantRequest(f,d,`lv2-fruit-${i}`))).status).toBe(201);}
    for(let i=0;i<5;i++){const response=await tos(f,feedRequest(f,f.companionId,`lv2-feed-${i}`));expect(response.status).toBe(201);}expect(await progression(f.companionId)).toMatchObject({materialization_level:2,stage_feed_count:5,state:"GROWING",readiness_rule_key:null});
    const award=awardRequest(f,diaries[0]!,"lv2-sigil"),first=await tos(f,award),again=await tos(f,award),semantic=await tos(f,{...award,idempotencyKey:"lv2-sigil-semantic-replay"});expect(first.status).toBe(201);expect(again.body).toEqual(first.body);expect(semantic.status).toBe(201);expect(data<{credentialId:string}>(semantic).credentialId).toBe(data<{credentialId:string}>(first).credentialId);expect(await progression(f.companionId)).toMatchObject({materialization_level:2,stage_feed_count:5,state:"READY_FOR_RITUAL",readiness_rule_key:"FEED_5_AND_WATER_SIGIL"});
    await new PinoriaCompanionRitualService(db,clock).advance(ctx(),{...replay(),studentProfileId:f.studentId,centerId:f.centerId,speciesId:f.speciesId,presentationProfileKey:"companion-ritual-v1"});const state=await new PinoriaCompanionReadinessService(db,new PinoriaLearningEvidenceProvider(db),clock).state(f.studentId);expect(state.waterSigil).not.toBeNull();expect(await progression(f.companionId)).toMatchObject({materialization_level:3,stage_feed_count:0,state:"GROWING"});
    const blocked=await tos(f,feedRequest(f,f.companionId,"lv3-feed"));expect(blocked.status).toBe(409);expect((blocked.body as{error:{code:string}}).error.code).toBe("PINORIA_COMPANION_READINESS_UNDEFINED");
  });
  it("makes feed 5 READY when Sigil already exists and converges feed5 versus Sigil award races",async()=>{
    const before=await fixture("readiness-sigil-first",2,4),d=await diary(before);await tos(before,grantRequest(before,d,"sigil-first-fruit"));expect((await tos(before,awardRequest(before,d,"sigil-first-award"))).status).toBe(201);const fifth=await tos(before,feedRequest(before,before.companionId,"sigil-first-feed5"));expect(fifth.status).toBe(201);expect(await progression(before.companionId)).toMatchObject({stage_feed_count:5,state:"READY_FOR_RITUAL",readiness_rule_key:"FEED_5_AND_WATER_SIGIL"});
    const race=await fixture("readiness-sigil-race",2,4),fruitDiary=await diary(race),sigilDiary=await diary(race);await tos(race,grantRequest(race,fruitDiary,"race-fruit"));const [feed,award]=await Promise.all([tos(race,feedRequest(race,race.companionId,"race-feed5")),tos(race,awardRequest(race,sigilDiary,"race-award"))]);expect([feed.status,award.status].sort()).toEqual([201,201]);expect(await progression(race.companionId)).toMatchObject({stage_feed_count:5,state:"READY_FOR_RITUAL",readiness_rule_key:"FEED_5_AND_WATER_SIGIL"});
  });

  it("cannot overspend one Fruit across concurrent feeds",async()=>{
    const f=await fixture("readiness-feed-race"),other=await seedCompanion(f,"race-other",1,0),d=await diary(f);await tos(f,grantRequest(f,d,"feed-race-fruit"));const [a,b]=await Promise.all([tos(f,feedRequest(f,f.companionId,"feed-race-a")),tos(f,feedRequest(f,other.companionId,"feed-race-b"))]);expect([a.status,b.status].sort()).toEqual([201,409]);const state=await new PinoriaCompanionReadinessService(db,new PinoriaLearningEvidenceProvider(db),clock).state(f.studentId);expect(state.fruitBalance).toBe(0);expect(await count(`pinoria_companion_feed_events`,`student_profile_id=?`,f.studentId)).toBe(1);const total=(await progression(f.companionId)).stage_feed_count+(await progression(other.companionId)).stage_feed_count;expect(total).toBe(1);
  });

  it("atomically rejects Feed when a second OPEN Visit appears after pre-read",async()=>{
    const f=await fixture("readiness-visit-race"),d=await diary(f);await tos(f,grantRequest(f,d,"visit-race-fruit"));const otherCenter=await seedCenter("visit-race-other"),otherVisit=createCanonicalId<"student_visit">();let injected=false;
    const raceDb={
      prepare:(sql:string)=>db.prepare(sql),
      batch:async(statements:D1PreparedStatement[])=>{
        if(!injected){injected=true;await db.prepare(`INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)`).bind(otherVisit,f.studentId,otherCenter,now,now,now).run();}
        return db.batch(statements);
      },
    } as unknown as D1Database;
    const service=new PinoriaCompanionReadinessService(raceDb,new PinoriaLearningEvidenceProvider(db),clock);
    await expect(service.feedCompanion(ctx(),{...replay(),studentProfileId:f.studentId,centerId:f.centerId,companionId:f.companionId})).rejects.toMatchObject({code:"PINORIA_COMPANION_READINESS_CONFLICT"});
    expect((await service.state(f.studentId)).fruitBalance).toBe(1);expect(await count(`pinoria_companion_feed_events`,`student_profile_id=?`,f.studentId)).toBe(0);expect((await progression(f.companionId)).stage_feed_count).toBe(0);
  });
});

interface Fixture{centerId:CanonicalId<"center">;studentId:CanonicalId<"student_profile">;pathId:CanonicalId<"path_program">;syllabusId:CanonicalId<"syllabus">;staffId:CanonicalId<"staff_member">;userId:CanonicalId<"access_user">;principal:AccessPrincipal;visitId:CanonicalId<"student_visit">;speciesId:CanonicalId<"pinoria_companion_species">;companionId:CanonicalId<"pinoria_companion">;}
async function fixture(prefix:string,level=1,feedCount=0):Promise<Fixture>{const centerId=await seedCenter(prefix),studentId=await seedLearner(prefix),pathId=await seedPath(prefix),operator=await staffUser(prefix,permissions,centerId),syllabusId=await seedSyllabus(pathId,prefix),visitId=await seedVisit(studentId,centerId);await seedCharacter(studentId);const base={centerId,studentId,pathId,syllabusId,staffId:operator.staffId,userId:operator.userId,principal:operator.principal,visitId} as Omit<Fixture,"speciesId"|"companionId">,companion=await seedCompanion(base,prefix,level,feedCount);return{...base,...companion};}
async function diary(f:Fixture){
  const sessionId=createCanonicalId<"session">(),at=clock().toISOString(),local="2026-08-30";
  await db.batch([
    db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,calendar_provenance_json,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,?,'2026-08-30T10:00','2026-08-30T11:00','2026-08-30T03:00:00.000Z','2026-08-30T04:00:00.000Z','Asia/Ho_Chi_Minh','{}','SCHEDULED',1,?,?,?)`).bind(sessionId,f.centerId,f.pathId,local,f.userId,at,at),
    db.prepare(`INSERT INTO session_learning_owners(session_id,staff_member_id,assigned_at,assigned_by_user_id,assignment_source,updated_at,version) VALUES(?,?,?,?,'OPERATOR',?,1)`).bind(sessionId,f.staffId,at,f.userId,at),
  ]);
  const result=await settlements.settleWithDiary(ctx(),{...replay(),studentProfileId:f.studentId,sessionId,basis:"AUTHORIZED_EXCEPTION",attendanceStatus:"PRESENT",recordedAt:now,recordedByUserId:f.userId,authorizedByUserId:f.userId,authorizationReason:"Pinoria readiness evidence",authorizedConsequence:"NO_SERVICE_UNIT",diary:{syllabusId:f.syllabusId,learningOwnerStaffId:f.staffId}});
  return result.diary.id;
}
async function attendanceForDiary(diaryId:CanonicalId<"classroom_diary">){const row=await db.prepare(`SELECT a.id,a.version FROM classroom_diaries d JOIN session_participations p ON p.id=d.session_participation_id JOIN attendance_records a ON a.session_participation_id=p.id WHERE d.id=?`).bind(diaryId).first<{id:string;version:number}>();if(!row)throw new Error("Diary attendance fixture missing");return{id:parseCanonicalId<"attendance">(row.id),version:row.version};}
async function seedCompanion(f:Pick<Fixture,"studentId"|"visitId">,prefix:string,level:number,feedCount:number){const speciesId=createCanonicalId<"pinoria_companion_species">(),eggId=createCanonicalId<"pinoria_companion_egg">(),companionId=createCanonicalId<"pinoria_companion">(),key=`${prefix}-${speciesId.slice(-8)}`.toLowerCase();await db.batch([
  db.prepare(`INSERT INTO pinoria_companion_species(id,species_key,display_name,egg_asset_key,companion_asset_key,sigil_asset_key,presentation_profile_key,metadata_json,status,created_at,updated_at,version) VALUES(?,?,?,'pinoria/egg.png','pinoria/companion.png','pinoria/sigil.png','egg-water-v1','{}','ACTIVE',?,?,1)`).bind(speciesId,key,`${prefix} Companion`,now,now),
  db.prepare(`INSERT INTO pinoria_companion_eggs(id,student_profile_id,species_id,status,granted_at,ready_at,hatched_at,hatch_visit_id,source_key,version) VALUES(?,?,?,'HATCHED',?,?,?,?,?,2)`).bind(eggId,f.studentId,speciesId,now,now,now,f.visitId,`test-${key}`),
  db.prepare(`INSERT INTO pinoria_companions(id,student_profile_id,species_id,hatched_from_egg_id,acquired_at,status) VALUES(?,?,?,?,?,'ACTIVE')`).bind(companionId,f.studentId,speciesId,eggId,now),
  db.prepare(`INSERT INTO pinoria_companion_progression(companion_id,materialization_level,state,stage_feed_count,readiness_rule_key,updated_at,version) VALUES(?,?,'GROWING',?,NULL,?,1)`).bind(companionId,level,feedCount,now),
]);return{speciesId,companionId};}
async function seedCenter(prefix:string){const id=createCanonicalId<"center">();await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(id,unique(prefix),prefix,now,now).run();return id;}
async function seedLearner(prefix:string){const id=createCanonicalId<"student_profile">();await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(id,prefix,now,now).run();return id;}
async function seedPath(prefix:string){const id=createCanonicalId<"path_program">();await db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`).bind(id,unique(prefix),prefix,now,now).run();return id;}
async function seedSyllabus(pathId:CanonicalId<"path_program">,prefix:string){const id=createCanonicalId<"syllabus">();await db.prepare(`INSERT INTO syllabi(id,path_program_id,title,publication_status,sort_order,version,created_at,updated_at) VALUES(?,?,?,'PUBLISHED',0,1,?,?)`).bind(id,pathId,`${prefix} syllabus`,now,now).run();return id;}
async function seedVisit(studentId:CanonicalId<"student_profile">,centerId:CanonicalId<"center">){const id=createCanonicalId<"student_visit">();await db.prepare(`INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)`).bind(id,studentId,centerId,now,now,now).run();return id;}
async function seedCharacter(studentId:CanonicalId<"student_profile">){const id=createCanonicalId<"pinoria_character">();await db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version) VALUES(?,?,'019c0000-0001-7000-8000-000000000001',?,?,?,1)`).bind(id,studentId,JSON.stringify({hair:"mori-hair",face:"mori-face",outfit:"mori-outfit"}),now,now).run();return id;}
async function staffUser(prefix:string,permissionKeys:string[],centerId:CanonicalId<"center">){const staffId=createCanonicalId<"staff_member">(),userId=createCanonicalId<"access_user">(),email=`${prefix}-${userId.slice(-8)}@pino.invalid`;await db.batch([
  db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(staffId,prefix,email,now,now),
  db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId,staffId,now,now),
]);const roleId=await access.createRole(ctx(),founder,{roleKey:unique(prefix),displayName:prefix,permissionKeys});await access.assignRole(ctx(),founder,{userId,roleId,scopeType:"CENTER",scopeId:centerId});return{staffId,userId,principal:{userId,staffMemberId:staffId,externalProvider:"local_password",externalSubject:`local-password:${userId}`,email} satisfies AccessPrincipal};}

function grantRequest(f:Fixture,diaryId:CanonicalId<"classroom_diary">,key:string):TosLearningRequest{return{method:"POST",path:"pinoria/rewards/fruit/grant",idempotencyKey:key,body:{centerId:f.centerId,studentProfileId:f.studentId,classroomDiaryId:diaryId}};}
function awardRequest(f:Fixture,diaryId:CanonicalId<"classroom_diary">,key:string):TosLearningRequest{return{method:"POST",path:"pinoria/competencies/water-sigil/award",idempotencyKey:key,body:{centerId:f.centerId,studentProfileId:f.studentId,classroomDiaryId:diaryId,assessmentNote:"Water competency observed"}};}
function feedRequest(f:Fixture,companionId:CanonicalId<"pinoria_companion">,key:string):TosLearningRequest{return{method:"POST",path:"pinoria/companions/feed",idempotencyKey:key,body:{centerId:f.centerId,studentProfileId:f.studentId,companionId}};}
async function tos(f:Fixture,request:TosLearningRequest){return executeTosLearningAsPrincipal(env,request,f.principal);}
function data<T>(response:{body:unknown}):T{return(response.body as{data:T}).data;}
function replay(){return{idempotencyKeyHash:(sequence++).toString(16).padStart(64,"0"),requestFingerprint:(sequence++).toString(16).padStart(64,"0")};}
function unique(prefix:string){return`${prefix}-${createCanonicalId().slice(-8)}`.toLowerCase();}
async function progression(id:CanonicalId<"pinoria_companion">){return(await db.prepare(`SELECT materialization_level,state,stage_feed_count,readiness_rule_key,version FROM pinoria_companion_progression WHERE companion_id=?`).bind(id).first<{materialization_level:number;state:string;stage_feed_count:number;readiness_rule_key:string|null;version:number}>())!;}
async function count(table:string,where:string,...values:unknown[]){return Number((await db.prepare(`SELECT count(*) count FROM ${table} WHERE ${where}`).bind(...values).first<{count:number}>())?.count??0);}
