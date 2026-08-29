import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext,type FounderActorContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal,VerifiedAccessIdentity} from "../src/modules/access-control/domain/types";
import {PinoriaTvPresentationService} from "../src/modules/pinoria/application/pinoria-tv-presentation-service";
import {PinoriaWishTvRevealService} from "../src/modules/wish/application/pinoria-wish-tv-reveal-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeFounderRequest,type FounderRequest} from "../src/transport/founder/founder-transport";
import {executeTosLearningRequest,type TosLearningRequest} from "../src/transport/tos/tos-transport";

const db=env.DB,at="2026-08-29T08:00:00.000Z",claimAt="2026-08-29T08:05:00.000Z";
const founderActor:FounderActorContext={actorType:"founder",subject:"companion-founder",email:"founder@pino.invalid"};
let access:AccessService,founder:AccessPrincipal,center:CanonicalId<"center">,learner:CanonicalId<"student_profile">;
let visitId:CanonicalId<"student_visit">,speciesId:CanonicalId<"pinoria_companion_species">,activityId:CanonicalId<"pinoria_activity_definition">;
let operator:Awaited<ReturnType<typeof staffUser>>;

beforeAll(async()=>{
  const bootstrap=await ensureFounderBootstrap(db,createRequestContext("development"),"companion-founder@pino.invalid");
  await ensurePermissionRegistry(db,createRequestContext("development"));
  access=new AccessService(db);founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"cloudflare_access",externalSubject:"founder",email:bootstrap.normalizedEmail};
  center=await seedCenter("companion-center");learner=await seedLearner("Mori Hatch Learner");visitId=await seedVisit(learner,center);await seedCharacter(learner);
  operator=await staffUser("companion-operator",["pinoria.activity.view","pinoria.companion.hatch"],center);
});
describe("Pinoria Companion Hatch runtime",()=>{
  it("publishes ACTIVE Species and immutable EGG_HATCH Activity from Founder config",async()=>{
    const created=await founderCall({method:"POST",path:"pinoria/companions/species",body:speciesBody("mori-water")});
    expect(created.status).toBe(201);const species=data<{id:CanonicalId<"pinoria_companion_species">;status:string;version:number}>(created);speciesId=species.id;
    expect(species).toMatchObject({status:"DRAFT",version:1});
    const draft=await founderCall({method:"POST",path:"pinoria/activities",body:activityBody(speciesId)});
    activityId=data<{id:CanonicalId<"pinoria_activity_definition">}>(draft).id;
    const invalid=await founderCall({method:"GET",path:`pinoria/activities/${activityId}/validation`});
    expect(data<{valid:boolean;issues:string[]}>(invalid)).toMatchObject({valid:false});
    expect(data<{issues:string[]}>(invalid).issues.join(" ")).toContain("must be ACTIVE");
    const activatedSpecies=await founderCall({method:"POST",path:`pinoria/companions/species/${speciesId}/activate`,body:{expectedVersion:1}});
    expect(data<Record<string,unknown>>(activatedSpecies)).toMatchObject({status:"ACTIVE",version:2});
    const validation=await founderCall({method:"GET",path:`pinoria/activities/${activityId}/validation`});expect(data<Record<string,unknown>>(validation)).toMatchObject({valid:true,snapshot:{config:{speciesId}}});
    const scheduled=await founderCall({method:"POST",path:`pinoria/activities/${activityId}/schedule`,body:{expectedVersion:1}});expect(data<Record<string,unknown>>(scheduled)).toMatchObject({status:"SCHEDULED",version:2});
    const activated=await founderCall({method:"POST",path:`pinoria/activities/${activityId}/activate`,body:{expectedVersion:2}});expect(data<Record<string,unknown>>(activated)).toMatchObject({status:"ACTIVE",version:3});
    await expect(db.prepare(`UPDATE pinoria_activity_definitions SET staff_name='MUTATED',version=version+1 WHERE id=?`).bind(activityId).run()).rejects.toThrow("PINORIA_ACTIVITY_ACTIVE_IMMUTABLE");
  });

  it("grants a ready Egg and surfaces EGG_HATCH through generic Available Activities",async()=>{
    const egg=await founderCall({method:"POST",path:"pinoria/companions/eggs",body:{studentProfileId:learner,speciesId,readyAt:at,sourceKey:"TEST_READY_EGG"}});
    expect(egg.status).toBe(201);expect(data<Record<string,unknown>>(egg)).toMatchObject({studentProfileId:learner,speciesId,status:"READY"});
    const available=await tosCall(operator,{method:"GET",path:"pinoria/activities/available",body:{centerId:center,studentProfileId:learner}});
    expect(available.status).toBe(200);
    const activities=data<Array<{activityId:string;handlerKey:string;eligible:boolean;actions:Array<{key:string;enabled:boolean}>;context:{egg:{assetKey:string};species:{displayName:string}}}>>(available);
    const hatch=activities.find((item)=>item.activityId===activityId);expect(hatch).toMatchObject({handlerKey:"EGG_HATCH",eligible:true,context:{egg:{assetKey:"pinoria/Companion/Egg-water.png"},species:{displayName:"Mori"}}});
    expect(hatch?.actions).toContainEqual(expect.objectContaining({key:"HATCH",enabled:true}));
  });
  it("hatches idempotently and publishes one immutable Egg presentation",async()=>{
    const request={method:"POST",path:"pinoria/activities/execute",idempotencyKey:"companion-hatch-1",body:{centerId:center,studentProfileId:learner,activityId,actionKey:"HATCH"}} satisfies TosLearningRequest;
    const first=await tosCall(operator,request),replay=await tosCall(operator,request);
    expect(first.status).toBe(201);expect(replay.body).toEqual(first.body);
    const result=data<{companionId:string;eggId:string;presentationId:string;projection:{experience:{profileKey:string}}}>(first);
    expect(result.projection.experience.profileKey).toBe("egg-water-v1");
    const state=await db.prepare(`SELECT e.status,e.hatch_visit_id,c.id companion_id FROM pinoria_companion_eggs e JOIN pinoria_companions c ON c.hatched_from_egg_id=e.id WHERE e.id=?`).bind(result.eggId).first<{status:string;hatch_visit_id:string;companion_id:string}>();
    expect(state).toMatchObject({status:"HATCHED",hatch_visit_id:visitId,companion_id:result.companionId});
    const relay=new PinoriaTvPresentationService(db,()=>new Date(claimAt));const claimed=await relay.claim(center),reconnect=await relay.claim(center);
    expect(claimed).toMatchObject({id:result.presentationId,kind:"EGG_HATCH",projection:{companion:{displayName:"Mori"},experience:{profileKey:"egg-water-v1"}}});expect(reconnect).toEqual(claimed);
    const completed=await relay.complete(center,result.presentationId),completedReplay=await relay.complete(center,result.presentationId);expect(completedReplay).toEqual(completed);expect(await relay.claim(center)).toBeNull();
    const after=await tosCall(operator,{method:"GET",path:"pinoria/activities/available",body:{centerId:center,studentProfileId:learner}});
    const hatch=data<Array<{activityId:string;eligible:boolean;reason:{code:string}|null}>>(after).find((item)=>item.activityId===activityId);expect(hatch).toMatchObject({eligible:false,reason:{code:"COMPANION_ALREADY_OWNED"}});
    const archive=await founderCall({method:"POST",path:`pinoria/companions/species/${speciesId}/archive`,body:{expectedVersion:2}});expect(archive.status).toBe(409);
  });

  it("keeps Egg ahead of Wish in the unified FIFO and prevents legacy Wish from skipping it",async()=>{
    const center2=await seedCenter("mixed-fifo-center"),student2=await seedLearner("Mixed FIFO Learner"),visit2=await seedVisit(student2,center2);
    const eggId=createCanonicalId<"pinoria_tv_presentation_event">(),wishId=createCanonicalId<"pinoria_wish_outbox_event">(),drawId=createCanonicalId<"pinoria_wish_draw">();
    const eggProjection={schemaVersion:1,presentationId:eggId,centerId:center2,visitId:visit2,subject:{studentProfileId:student2},egg:{assetKey:"egg"},companion:{displayName:"Mori"},experience:{profileKey:"egg-water-v1"}};
    const wishProjection={schemaVersion:1,revealId:wishId,drawId,centerId:center2,visitId:visit2,subject:{studentProfileId:student2},banner:{displayName:"FIFO Wish"},pulls:[]};
    await db.batch([
      db.prepare(`INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at) VALUES(?,?,?,?,'EGG_HATCH',?,?)`).bind(eggId,center2,student2,visit2,JSON.stringify({kind:"EGG_HATCH",projection:eggProjection}),at),
      db.prepare(`INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at) VALUES(?,?,?,?,'WISH_REVEAL',?,?)`).bind(wishId,center2,student2,visit2,JSON.stringify({kind:"WISH_REVEAL",projection:wishProjection}),at),
    ]);
    const legacy=new PinoriaWishTvRevealService(db,()=>new Date(claimAt));expect(await legacy.claim(center2)).toBeNull();
    const generic=new PinoriaTvPresentationService(db,()=>new Date(claimAt));const first=await generic.claim(center2);expect(first).toMatchObject({id:eggId,kind:"EGG_HATCH"});await generic.complete(center2,eggId);
    const wish=await legacy.claim(center2),wishReconnect=await legacy.claim(center2);expect(wish?.reveal.revealId).toBe(wishId);expect(wishReconnect).toEqual(wish);
    await legacy.complete(center2,wishId);expect(await generic.claim(center2)).toBeNull();
  });
});

function speciesBody(key:string){return{key,displayName:"Mori",eggAssetKey:"pinoria/Companion/Egg-water.png",companionAssetKey:"pinoria/Companion/mori-sleep.png",sigilAssetKey:"pinoria/Companion/Sigil-mori.png",presentationProfileKey:"egg-water-v1",metadata:{element:"water"}};}
function activityBody(id:CanonicalId<"pinoria_companion_species">){return{key:`egg-hatch-${id.slice(-8)}`,handlerKey:"EGG_HATCH",staffName:"Ấp nở Companion",learnerName:"Mori sắp thức giấc",iconAssetKey:"pinoria/Companion/Egg-water.png",centerId:center,presentationProfileKey:"egg-water-v1",config:{speciesId:id},startsAt:"2026-08-01T00:00:00.000Z",endsAt:"2026-10-01T00:00:00.000Z"};}
async function founderCall(request:FounderRequest){return executeFounderRequest(env,request,founderActor);}
async function tosCall(staff:Awaited<ReturnType<typeof staffUser>>,request:TosLearningRequest){return executeTosLearningRequest(env,request,staff.identity);}
function data<T>(response:{body:unknown}):T{return(response.body as{data:T}).data;}
async function seedCenter(prefix:string){const id=createCanonicalId<"center">();await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(id,`${prefix}-${id.slice(-6)}`,prefix,at,at).run();return id;}
async function seedLearner(name:string){const id=createCanonicalId<"student_profile">();await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(id,name,at,at).run();return id;}
async function seedVisit(studentProfileId:CanonicalId<"student_profile">,centerId:CanonicalId<"center">){const id=createCanonicalId<"student_visit">();await db.prepare(`INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)`).bind(id,studentProfileId,centerId,at,at,at).run();return id;}
async function seedCharacter(studentProfileId:CanonicalId<"student_profile">){const id=createCanonicalId<"pinoria_character">();await db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version) VALUES(?,?,'019c0000-0001-7000-8000-000000000001',?,?,?,1)`).bind(id,studentProfileId,JSON.stringify({hair:"mori-hair",face:"mori-face",outfit:"mori-outfit"}),at,at).run();return id;}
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
