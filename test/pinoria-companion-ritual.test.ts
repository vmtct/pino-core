import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext,type FounderActorContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal,VerifiedAccessIdentity} from "../src/modules/access-control/domain/types";
import {PinoriaTvPresentationService} from "../src/modules/pinoria/application/pinoria-tv-presentation-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeFounderRequest,type FounderRequest} from "../src/transport/founder/founder-transport";
import {executeTosLearningRequest,type TosLearningRequest} from "../src/transport/tos/tos-transport";

const db=env.DB,at="2026-08-30T00:00:00.000Z",claimAt="2026-08-30T00:05:00.000Z";
const founderActor:FounderActorContext={actorType:"founder",subject:"ritual-founder",email:"founder@pino.invalid"};
let access:AccessService,founder:AccessPrincipal,center:CanonicalId<"center">,learner:CanonicalId<"student_profile">;
let visitId:CanonicalId<"student_visit">,speciesId:CanonicalId<"pinoria_companion_species">,activityId:CanonicalId<"pinoria_activity_definition">,companionId:CanonicalId<"pinoria_companion">;
let operator:Awaited<ReturnType<typeof staffUser>>;

beforeAll(async()=>{
  const bootstrap=await ensureFounderBootstrap(db,createRequestContext("development"),"ritual-founder@pino.invalid");
  await ensurePermissionRegistry(db,createRequestContext("development"));
  access=new AccessService(db);founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"cloudflare_access",externalSubject:"founder",email:bootstrap.normalizedEmail};
  center=await seedCenter("ritual-center");learner=await seedLearner("Mori Ritual Learner");visitId=await seedVisit(learner,center);await seedCharacter(learner);
  operator=await staffUser("ritual-operator",["pinoria.activity.view","pinoria.companion.ritual"],center);
  const created=await founderCall({method:"POST",path:"pinoria/companions/species",body:speciesBody("mori-ritual-water")});
  speciesId=data<{id:CanonicalId<"pinoria_companion_species">}>(created).id;
  await founderCall({method:"POST",path:`pinoria/companions/species/${speciesId}/activate`,body:{expectedVersion:1}});
  companionId=await seedReadyCompanion(learner,speciesId,visitId);
});

describe("Pinoria Companion Ritual runtime",()=>{
  it("publishes COMPANION_RITUAL through Founder config and generic Available Activities",async()=>{
    const draft=await founderCall({method:"POST",path:"pinoria/activities",body:activityBody(speciesId)});
    expect(draft.status).toBe(201);activityId=data<{id:CanonicalId<"pinoria_activity_definition">}>(draft).id;
    const validation=await founderCall({method:"GET",path:`pinoria/activities/${activityId}/validation`});
    expect(data<Record<string,unknown>>(validation)).toMatchObject({valid:true,snapshot:{activity:{handlerKey:"COMPANION_RITUAL"},config:{speciesId}}});
    const scheduled=await founderCall({method:"POST",path:`pinoria/activities/${activityId}/schedule`,body:{expectedVersion:1}});expect(data<Record<string,unknown>>(scheduled)).toMatchObject({status:"SCHEDULED",version:2});
    const activated=await founderCall({method:"POST",path:`pinoria/activities/${activityId}/activate`,body:{expectedVersion:2}});expect(data<Record<string,unknown>>(activated)).toMatchObject({status:"ACTIVE",version:3});
    const available=await tosCall(operator,{method:"GET",path:"pinoria/activities/available",body:{centerId:center,studentProfileId:learner}});
    expect(available.status).toBe(200);
    const ritual=data<Array<{activityId:string;handlerKey:string;eligible:boolean;actions:Array<{key:string;enabled:boolean}>;context:{companion:{id:string};progression:{materializationLevel:number;state:string;readinessRuleKey:string}}}>>(available).find(item=>item.activityId===activityId);
    expect(ritual).toMatchObject({handlerKey:"COMPANION_RITUAL",eligible:true,context:{companion:{id:companionId},progression:{materializationLevel:1,state:"READY_FOR_RITUAL",readinessRuleKey:"FEED_2"}}});
    expect(ritual?.actions).toContainEqual(expect.objectContaining({key:"ADVANCE_COMPANION_MATERIALIZATION",enabled:true}));
  });

  it("advances idempotently before TV playback and resets stage-scoped progress",async()=>{
    const request={method:"POST",path:"pinoria/activities/execute",idempotencyKey:"ritual-advance-1",body:{centerId:center,studentProfileId:learner,activityId,actionKey:"ADVANCE_COMPANION_MATERIALIZATION"}} satisfies TosLearningRequest;
    const first=await tosCall(operator,request),replay=await tosCall(operator,request);
    expect(first.status).toBe(201);expect(replay.body).toEqual(first.body);
    const result=data<{companionId:string;fromLevel:number;toLevel:number;presentationId:string}>(first);
    expect(result).toMatchObject({companionId,fromLevel:1,toLevel:2});
    const progression=await db.prepare(`SELECT materialization_level,state,stage_feed_count,readiness_rule_key FROM pinoria_companion_progression WHERE companion_id=?`).bind(companionId).first<{materialization_level:number;state:string;stage_feed_count:number;readiness_rule_key:string|null}>();
    expect(progression).toEqual({materialization_level:2,state:"GROWING",stage_feed_count:0,readiness_rule_key:null});
    const history=await db.prepare(`SELECT COUNT(*) count FROM pinoria_companion_materialization_events WHERE companion_id=? AND from_level=1 AND to_level=2`).bind(companionId).first<{count:number}>();expect(history?.count).toBe(1);
    const relay=new PinoriaTvPresentationService(db,()=>new Date(claimAt)),claimed=await relay.claim(center),reconnect=await relay.claim(center);
    expect(claimed).toMatchObject({id:result.presentationId,kind:"COMPANION_RITUAL",projection:{companion:{id:companionId,fromLevel:1,toLevel:2},experience:{profileKey:"companion-ritual-v1"}}});expect(reconnect).toEqual(claimed);
    const during=await db.prepare(`SELECT materialization_level,state,stage_feed_count FROM pinoria_companion_progression WHERE companion_id=?`).bind(companionId).first();expect(during).toEqual({materialization_level:2,state:"GROWING",stage_feed_count:0});
    await relay.complete(center,result.presentationId);
    const after=await db.prepare(`SELECT materialization_level,state,stage_feed_count FROM pinoria_companion_progression WHERE companion_id=?`).bind(companionId).first();expect(after).toEqual(during);
  });

  it("supports the defined Lv2 rule then hard-stops at undefined Lv3 to Lv4",async()=>{
    await db.prepare(`UPDATE pinoria_companion_progression SET state='READY_FOR_RITUAL',stage_feed_count=5,readiness_rule_key='FEED_5_AND_WATER_SIGIL',updated_at=?,version=version+1 WHERE companion_id=? AND materialization_level=2`).bind(at,companionId).run();
    const request={method:"POST",path:"pinoria/activities/execute",idempotencyKey:"ritual-advance-2",body:{centerId:center,studentProfileId:learner,activityId,actionKey:"ADVANCE_COMPANION_MATERIALIZATION"}} satisfies TosLearningRequest;
    const response=await tosCall(operator,request);expect(response.status).toBe(201);expect(data<{fromLevel:number;toLevel:number}>(response)).toMatchObject({fromLevel:2,toLevel:3});
    const available=await tosCall(operator,{method:"GET",path:"pinoria/activities/available",body:{centerId:center,studentProfileId:learner}});
    const ritual=data<Array<{activityId:string;eligible:boolean;reason:{code:string}|null}>>(available).find(item=>item.activityId===activityId);
    expect(ritual).toMatchObject({eligible:false,reason:{code:"NEXT_MATERIALIZATION_RULE_UNDEFINED"}});
    const forbidden={method:"POST",path:"pinoria/activities/execute",idempotencyKey:"ritual-advance-3",body:{centerId:center,studentProfileId:learner,activityId,actionKey:"ADVANCE_COMPANION_MATERIALIZATION"}} satisfies TosLearningRequest;
    const blocked=await tosCall(operator,forbidden);expect(blocked.status).toBe(409);
    const progression=await db.prepare(`SELECT materialization_level,state,stage_feed_count,readiness_rule_key FROM pinoria_companion_progression WHERE companion_id=?`).bind(companionId).first();expect(progression).toEqual({materialization_level:3,state:"GROWING",stage_feed_count:0,readiness_rule_key:null});
  });
});

function speciesBody(key:string){return{key,displayName:"Mori",eggAssetKey:"pinoria/Companion/Egg-water.png",companionAssetKey:"pinoria/Companion/mori-sleep.png",sigilAssetKey:"pinoria/Companion/Sigil-mori.png",presentationProfileKey:"egg-water-v1",metadata:{element:"water"}};}
function activityBody(id:CanonicalId<"pinoria_companion_species">){return{key:`companion-ritual-${id.slice(-8)}`,handlerKey:"COMPANION_RITUAL",staffName:"Nghi thức Tiến hóa",learnerName:"Mori sắp tiến hóa",iconAssetKey:"pinoria/Companion/Sigil-mori.png",centerId:center,presentationProfileKey:"companion-ritual-v1",config:{speciesId:id},startsAt:"2026-08-01T00:00:00.000Z",endsAt:"2026-10-01T00:00:00.000Z"};}
async function founderCall(request:FounderRequest){return executeFounderRequest(env,request,founderActor);}
async function tosCall(staff:Awaited<ReturnType<typeof staffUser>>,request:TosLearningRequest){return executeTosLearningRequest(env,request,staff.identity);}
function data<T>(response:{body:unknown}):T{return(response.body as{data:T}).data;}
async function seedCenter(prefix:string){const id=createCanonicalId<"center">();await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(id,`${prefix}-${id.slice(-6)}`,prefix,at,at).run();return id;}
async function seedLearner(name:string){const id=createCanonicalId<"student_profile">();await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(id,name,at,at).run();return id;}
async function seedVisit(studentProfileId:CanonicalId<"student_profile">,centerId:CanonicalId<"center">){const id=createCanonicalId<"student_visit">();await db.prepare(`INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)`).bind(id,studentProfileId,centerId,at,at,at).run();return id;}
async function seedCharacter(studentProfileId:CanonicalId<"student_profile">){const id=createCanonicalId<"pinoria_character">();await db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version) VALUES(?,?,'019c0000-0001-7000-8000-000000000001',?,?,?,1)`).bind(id,studentProfileId,JSON.stringify({hair:"mori-hair",face:"mori-face",outfit:"mori-outfit"}),at,at).run();return id;}
async function seedReadyCompanion(studentProfileId:CanonicalId<"student_profile">,species:CanonicalId<"pinoria_companion_species">,visit:CanonicalId<"student_visit">){
  const eggId=createCanonicalId<"pinoria_companion_egg">(),id=createCanonicalId<"pinoria_companion">();
  await db.batch([
    db.prepare(`INSERT INTO pinoria_companion_eggs(id,student_profile_id,species_id,status,granted_at,ready_at,hatched_at,hatch_visit_id,source_key,version) VALUES(?,?,?,'HATCHED',?,?,?,?,?,'TEST_RITUAL_READY',2)`).bind(eggId,studentProfileId,species,at,at,at,visit),
    db.prepare(`INSERT INTO pinoria_companions(id,student_profile_id,species_id,hatched_from_egg_id,acquired_at,status) VALUES(?,?,?,?,?,'ACTIVE')`).bind(id,studentProfileId,species,eggId,at),
    db.prepare(`INSERT INTO pinoria_companion_progression(companion_id,materialization_level,state,stage_feed_count,readiness_rule_key,updated_at,version) VALUES(?,1,'READY_FOR_RITUAL',2,'FEED_2',?,1)`).bind(id,at),
  ]);return id;
}
async function staffUser(prefix:string,permissionKeys:string[],scopeId:CanonicalId<"center">){
  const staffId=createCanonicalId<"staff_member">(),userId=createCanonicalId<"access_user">(),identityId=createCanonicalId<"access_external_identity">();
  const subject=`${prefix}-${userId}`,email=`${prefix}-${userId.slice(-8)}@pino.invalid`;
  await db.batch([
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(staffId,prefix,email,at,at),
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId,staffId,at,at),
    db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`).bind(identityId,userId,subject,email,at,at),
  ]);
  const roleId=await access.createRole(createRequestContext("development"),founder,{roleKey:`${prefix}-${userId.slice(-8)}`,displayName:prefix,permissionKeys});
  await access.assignRole(createRequestContext("development"),founder,{userId,roleId,scopeType:"CENTER",scopeId});
  return{userId,identity:identity(subject,email)};
}
function identity(subject:string,email:string):VerifiedAccessIdentity{return{provider:"cloudflare_access",subject,email,issuer:"https://pino.cloudflareaccess.com",audience:["tos"],expiresAt:4_102_444_800};}
