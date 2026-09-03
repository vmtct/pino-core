import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal,VerifiedAccessIdentity} from "../src/modules/access-control/domain/types";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeBoAccessRequest} from "../src/transport/bo/bo-transport";

const db=env.DB,at="2026-09-03T00:00:00.000Z";
let access:AccessService,founder:AccessPrincipal;

beforeAll(async()=>{
  const bootstrap=await ensureFounderBootstrap(db,createRequestContext("development"),"f4a-founder@pino.invalid");
  await ensurePermissionRegistry(db,createRequestContext("development"));
  access=new AccessService(db);
  founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"cloudflare_access",externalSubject:"f4a-founder",email:bootstrap.normalizedEmail};
});

describe("PLT-BO F4a Student Companion routine actions",()=>{
  it("feeds through canonical Pinoria command, audits, and replays safely",async()=>{
    const f=await fixture("f4a-feed",1);
    const operator=await boUser("f4a-operator",["team.bo.access","student.profile.view","pinoria.companion.feed"]);
    const request={method:"POST",path:`students/${f.studentId}/pinoria/companions/${f.companionId}/feed`,idempotencyKey:"f4a-feed-once",body:{}};
    const first=await executeBoAccessRequest(env,request,operator.identity),again=await executeBoAccessRequest(env,request,operator.identity);
    expect(first.status).toBe(201);expect(again.body).toEqual(first.body);
    expect(data(first)).toMatchObject({companionId:f.companionId,fruitBalanceAfter:0,stageFeedCount:1,state:"GROWING"});
    const audit=await db.prepare(`SELECT action FROM audit_events WHERE subject_type='pinoria_companion_feed_event' AND action='PINORIA_COMPANION_FRUIT_FED' ORDER BY occurred_at DESC LIMIT 1`).first<{action:string}>();
    expect(audit?.action).toBe("PINORIA_COMPANION_FRUIT_FED");
  });

  it("requires Companion feed authority and fails closed without one unambiguous OPEN Visit",async()=>{
    const deniedFixture=await fixture("f4a-denied",1),reader=await boUser("f4a-reader",["team.bo.access","student.profile.view"]);
    expect((await executeBoAccessRequest(env,{method:"POST",path:`students/${deniedFixture.studentId}/pinoria/companions/${deniedFixture.companionId}/feed`,idempotencyKey:"denied",body:{}},reader.identity)).status).toBe(403);

    const operator=await boUser("f4a-context",["team.bo.access","student.profile.view","pinoria.companion.feed"]);
    const noVisit=await fixture("f4a-no-visit",1);await db.prepare(`UPDATE student_visits SET checked_out_at=?,checked_out_by_user_id=?,checkout_reason=?,updated_at=?,version=version+1 WHERE id=?`).bind("2026-09-03T00:05:00.000Z",operator.userId,"F4a test checkout","2026-09-03T00:05:00.000Z",noVisit.visitId).run();
    expect((await executeBoAccessRequest(env,{method:"POST",path:`students/${noVisit.studentId}/pinoria/companions/${noVisit.companionId}/feed`,idempotencyKey:"no-visit",body:{}},operator.identity)).status).toBe(409);

    const ambiguous=await fixture("f4a-ambiguous",1),otherCenter=await seedCenter("f4a-other-center");await seedVisit(ambiguous.studentId,otherCenter);
    expect((await executeBoAccessRequest(env,{method:"POST",path:`students/${ambiguous.studentId}/pinoria/companions/${ambiguous.companionId}/feed`,idempotencyKey:"ambiguous",body:{}},operator.identity)).status).toBe(409);
  });

  it("projects domain availability plus caller Feed authority without making UI authoritative",async()=>{
    const f=await fixture("f4a-projection",1),reader=await boUser("f4a-projection-reader",["team.bo.access","student.profile.view"]);
    const readOnly=await executeBoAccessRequest(env,{method:"GET",path:`students/${f.studentId}/pinoria`},reader.identity);
    expect(readOnly.status).toBe(200);
    expect(data(readOnly)).toMatchObject({fruitBalance:1,operationContext:{visitState:"OPEN",feedAuthorized:false,openVisit:{centerId:f.centerId}},companions:[{companionId:f.companionId,actions:{feed:{available:false,reason:"NOT_AUTHORIZED"}}}]});
    const operator=await boUser("f4a-projection-operator",["team.bo.access","student.profile.view","pinoria.companion.feed"]);
    const operational=await executeBoAccessRequest(env,{method:"GET",path:`students/${f.studentId}/pinoria`},operator.identity);
    expect(operational.status).toBe(200);
    expect(data(operational)).toMatchObject({operationContext:{visitState:"OPEN",feedAuthorized:true,openVisit:{centerId:f.centerId}},companions:[{companionId:f.companionId,actions:{feed:{available:true,reason:null}}}]});
  });
});

function data(response:Awaited<ReturnType<typeof executeBoAccessRequest>>){return(response.body as{data:unknown}).data;}
async function fixture(prefix:string,fruit:number){
  const centerId=await seedCenter(prefix),studentId=await seedStudent(prefix),visitId=await seedVisit(studentId,centerId);
  const speciesId=createCanonicalId<"pinoria_companion_species">(),eggId=createCanonicalId<"pinoria_companion_egg">(),companionId=createCanonicalId<"pinoria_companion">();
  await db.batch([
    db.prepare(`INSERT INTO pinoria_companion_species(id,species_key,display_name,egg_asset_key,companion_asset_key,sigil_asset_key,presentation_profile_key,metadata_json,status,created_at,updated_at,version) VALUES(?,?,?,'egg.png','companion.png',NULL,'f4a','{}','ACTIVE',?,?,1)`).bind(speciesId,`${prefix}-${speciesId.slice(-6)}`,`${prefix} Companion`,at,at),
    db.prepare(`INSERT INTO pinoria_companion_eggs(id,student_profile_id,species_id,status,granted_at,ready_at,hatched_at,hatch_visit_id,source_key,version) VALUES(?,?,?,'HATCHED',?,?,?,?,'F4A_TEST',2)`).bind(eggId,studentId,speciesId,at,at,at,visitId),
    db.prepare(`INSERT INTO pinoria_companions(id,student_profile_id,species_id,hatched_from_egg_id,acquired_at,status) VALUES(?,?,?,?,?,'ACTIVE')`).bind(companionId,studentId,speciesId,eggId,at),
    db.prepare(`INSERT INTO pinoria_companion_progression(companion_id,materialization_level,state,stage_feed_count,readiness_rule_key,updated_at,version) VALUES(?,1,'GROWING',0,NULL,?,1)`).bind(companionId,at),
    db.prepare(`INSERT INTO pinoria_resource_wallets(student_profile_id,resource_type,balance,version,last_mutation_id,created_at,updated_at) VALUES(?,'FRUIT',?,1,NULL,?,?)`).bind(studentId,fruit,at,at),
  ]);
  return{centerId,studentId,visitId,companionId};
}
async function seedStudent(name:string){const id=createCanonicalId<"student_profile">();await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(id,name,at,at).run();return id;}
async function seedCenter(prefix:string){const id=createCanonicalId<"center">();await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(id,`${prefix}-${id.slice(-6)}`,prefix,at,at).run();return id;}
async function seedVisit(studentId:CanonicalId<"student_profile">,centerId:CanonicalId<"center">){const id=createCanonicalId<"student_visit">();await db.prepare(`INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)`).bind(id,studentId,centerId,at,at,at).run();return id;}
async function boUser(prefix:string,permissionKeys:string[]){
  const userId=createCanonicalId<"access_user">(),identityId=createCanonicalId<"access_external_identity">(),subject=`${prefix}-${userId}`,email=`${prefix}-${userId.slice(-8)}@pino.invalid`;
  await db.batch([
    db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(userId,at,at),
    db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`).bind(identityId,userId,subject,email,at,at),
  ]);
  const roleId=await access.createRole(createRequestContext("development"),founder,{roleKey:`${prefix}-${userId.slice(-8)}`,displayName:prefix,permissionKeys});
  await access.assignRole(createRequestContext("development"),founder,{userId,roleId,scopeType:"GLOBAL",scopeId:null});
  return{userId,identity:identity(subject,email)};
}
function identity(subject:string,email:string):VerifiedAccessIdentity{return{provider:"cloudflare_access",subject,email,issuer:"https://pino.cloudflareaccess.com",audience:["bo"],expiresAt:4_102_444_800};}
