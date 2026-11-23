import "./helpers/enable-legacy-person-actor-fixture-views";
import {env,SELF} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {FounderPinoriaActivityService} from "../src/modules/pinoria/application/founder-pinoria-activity-service";
import {EnergySeedLedgerService} from "../src/modules/wish/application/energy-seed-ledger-service";
import {FounderWishBannerService} from "../src/modules/wish/application/founder-wish-banner-service";
import {FounderWishReleasePhaseService} from "../src/modules/wish/application/founder-wish-release-phase-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeTosLearningAsPrincipal,type TosLearningRequest} from "../src/transport/tos/tos-transport";

const db=env.DB,at="2026-08-29T00:00:00.000Z";
let access:AccessService,founder:AccessPrincipal;
let center:CanonicalId<"center">,otherCenter:CanonicalId<"center">;
let learner:CanonicalId<"student_profile">,bannerId:CanonicalId<"pinoria_wish_banner">,secondBannerId:CanonicalId<"pinoria_wish_banner">;
let bearerId:CanonicalId<"pinoria_wish_bearer">,setId:CanonicalId<"pinoria_wearable_set">,secondBearerId:CanonicalId<"pinoria_wish_bearer">,secondSetId:CanonicalId<"pinoria_wearable_set">;
let activityId:CanonicalId<"pinoria_activity_definition">,activityLearner:CanonicalId<"student_profile">,selectionLearner:CanonicalId<"student_profile">,closedActivityLearner:CanonicalId<"student_profile">;

beforeAll(async()=>{
  const bootstrap=await ensureFounderBootstrap(db,createRequestContext("development"),"wish-tos-founder@pino.invalid");
  await ensurePermissionRegistry(db,createRequestContext("development"));
  access=new AccessService(db);
  founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider: "local_password",externalSubject:"founder",email:bootstrap.normalizedEmail};
  center=await seedCenter("wish-center");otherCenter=await seedCenter("wish-other");
  learner=createCanonicalId<"student_profile">();
  await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version)
    VALUES(?,'Wish TOS Learner',2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(learner,at,at).run();
  await seedBanner();
  await seedCharacter(learner);
  await seedVisit(learner,center,null);
  const activityService=new FounderPinoriaActivityService(db,()=>new Date(at));
  const activity=await activityService.createDraft(createRequestContext("development"),{key:"wish-activity-tos",handlerKey:"WISH_DRAW",staffName:"Gieo Hạt Năng Lượng",learnerName:"Dư Âm của Aerin",iconAssetKey:null,centerId:center,presentationProfileKey:"wish-reveal-v1",config:{familyKey:"LIMITED_WARDROBE"},startsAt:"2026-08-01T00:00:00.000Z",endsAt:"2099-10-01T00:00:00.000Z"});
  activityId=activity.id;await activityService.schedule(createRequestContext("development"),activityId,1);await activityService.activate(createRequestContext("development"),activityId,2);
  activityLearner=await seedActivityLearner("Activity Learner",true);selectionLearner=await seedActivityLearner("Selection Learner",true);closedActivityLearner=await seedActivityLearner("Closed Activity Learner",false);
  const seeds=new EnergySeedLedgerService(db,()=>new Date(at));
  await seeds.grant(createRequestContext("development"),{studentProfileId:activityLearner,amount:6,reason:"ATTENDANCE",referenceType:"TEST_ATTENDANCE",referenceId:"activity-seeds"});
  await seeds.grant(createRequestContext("development"),{studentProfileId:selectionLearner,amount:6,reason:"ATTENDANCE",referenceType:"TEST_ATTENDANCE",referenceId:"selection-seeds"});
});
describe("Pinoria Wish private TOS transport",()=>{
  it("lists character presets for Center-scoped arrival staff",async()=>{
    const operator=await staffUser("preset-center",["student.arrival.manage"],center);
    const response=await call(operator,{method:"GET",path:"pinoria/presets",body:{centerId:center}});
    expect(response.status).toBe(200);expect(data<unknown[]>(response)).toHaveLength(10);
    expect(await call(operator,{method:"GET",path:"pinoria/presets",body:{centerId:otherCenter}})).toMatchObject({status:403,body:{error:{code:"ACCESS_PERMISSION_DENIED"}}});
  });
  it("keeps Wish off public fetch and scopes banner reads to the assigned Center",async()=>{
    expect((await SELF.fetch("https://core.test/v1/pinoria/wish/banners/active")).status).toBe(404);
    const operator=await staffUser("wish-view",["pinoria.wish.view"],center);
    const response=await call(operator,{method:"GET",path:"pinoria/wish/banners/active",body:{centerId:center}});
    expect(response.status).toBe(200);
    const banners=data<Array<{id:string;displayName:string;storyHook:string;heroAssetKey:string;regionKey:string;signatureSet:{pieces:unknown[]};pool:{offBannerMythic:unknown[];rare:unknown[];common:unknown[]}}>>(response);
    expect(banners).toHaveLength(2);
    expect(banners[0]).toMatchObject({id:bannerId,displayName:"D\u01b0 \u00c2m c\u1ee7a Aerin",storyHook:"Memory returns.",heroAssetKey:"pinoria/wish/aerin-tos-banner/hero/v001",regionKey:"sky-garden"});
    expect(banners[0]!.signatureSet.pieces).toHaveLength(3);
    expect(banners[0]!.pool.offBannerMythic).toHaveLength(1);expect(banners[0]!.pool.rare).toHaveLength(1);expect(banners[0]!.pool.common).toHaveLength(1);
    const denied=await call(operator,{method:"GET",path:"pinoria/wish/banners/active",body:{centerId:otherCenter}});
    expect(denied).toMatchObject({status:403,body:{error:{code:"ACCESS_PERMISSION_DENIED"}}});
  });

  it("projects staff Wish state with Energy Seeds but no unrelated private balances",async()=>{
    await new EnergySeedLedgerService(db,()=>new Date(at)).grant(createRequestContext("development"),{
      studentProfileId:learner,amount:5,reason:"ATTENDANCE",referenceType:"TEST_ATTENDANCE",referenceId:"tos-wish-seeds",
    });
    const operator=await staffUser("wish-state",["pinoria.wish.view"],center);
    const response=await call(operator,{method:"GET",path:"pinoria/wish/state",body:{centerId:center,studentProfileId:learner,bannerId}});
    expect(response.status).toBe(200);
    expect(data<Record<string,unknown>>(response)).toMatchObject({energySeedBalance:5,canDrawOne:true,canDrawFive:true,bearer:{id:bearerId,resonanceLevel:-1},signatureSet:{progress:{owned:0,total:3}}});
    const serialized=JSON.stringify(response.body);
    expect(serialized).not.toContain('"pls"');expect(serialized).not.toContain('"fruit"');expect(serialized).not.toContain("ECHO_COMMON");
  });
  it("draws idempotently and returns reveal-safe projection without RNG audit",async()=>{
    const operator=await staffUser("wish-draw",["pinoria.wish.draw","pinoria.wish.view"],center);
    const request={method:"POST",path:"pinoria/wish/draw",idempotencyKey:"wish-tos-draw-1",body:{centerId:center,studentProfileId:learner,bannerId,count:1}} satisfies TosLearningRequest;
    const first=await call(operator,request),replay=await call(operator,request);
    expect(first.status).toBe(201);expect(replay.body).toEqual(first.body);
    const result=data<{drawId:string;energySeedBalanceAfter:number;pulls:unknown[]}>(first);
    expect(result.energySeedBalanceAfter).toBe(4);expect(result.pulls).toHaveLength(1);
    const serialized=JSON.stringify(first.body);
    for(const forbidden of ["rarityRoll","rareRoll","featuredRoll","perfectMemoryRoll","rewardRoll","pityBefore","pityAfter","requestFingerprint"]){
      expect(serialized).not.toContain(forbidden);
    }
    const drawCount=await db.prepare(`SELECT count(*) total FROM pinoria_wish_draws WHERE student_profile_id=?`).bind(learner).first<{total:number}>();
    expect(drawCount?.total).toBe(1);
    const audit=await db.prepare(`SELECT actor_type,actor_id FROM audit_events WHERE action='PINORIA_WISH_DRAW_COMMITTED' AND subject_id=?`).bind(result.drawId).first<{actor_type:string;actor_id:string}>();
    expect(audit).toMatchObject({actor_type:"user",actor_id:operator.userId});
  });

  it("requires canonical Center Visit context and an open Visit for draw",async()=>{
    const outsider=createCanonicalId<"student_profile">();
    await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,'Wish Outside Learner',2019,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(outsider,at,at).run();
    const operator=await staffUser("wish-target-guard",["pinoria.wish.view","pinoria.wish.draw"],center);
    const stateRequest={method:"GET",path:"pinoria/wish/state",body:{centerId:center,studentProfileId:outsider,bannerId}} satisfies TosLearningRequest;
    expect(await call(operator,stateRequest)).toMatchObject({status:404,body:{error:{code:"PLATFORM_NOT_FOUND"}}});
    await seedVisit(outsider,center,"2026-08-28T02:00:00.000Z");
    expect((await call(operator,stateRequest)).status).toBe(200);
    expect((await call(operator,{method:"GET",path:"pinoria/wish/history",body:{centerId:center,studentProfileId:outsider}})).status).toBe(200);
    const draw=await call(operator,{method:"POST",path:"pinoria/wish/draw",idempotencyKey:"wish-closed-visit",body:{centerId:center,studentProfileId:outsider,bannerId,count:1}});
    expect(draw).toMatchObject({status:404,body:{error:{code:"PLATFORM_NOT_FOUND"}}});
  });

  it("returns bounded safe history and rejects unsupported draw counts",async()=>{
    const operator=await staffUser("wish-history",["pinoria.wish.view","pinoria.wish.draw"],center);
    const history=await call(operator,{method:"GET",path:"pinoria/wish/history",body:{centerId:center,studentProfileId:learner,limit:10}});
    expect(history.status).toBe(200);expect(data<unknown[]>(history)).toHaveLength(1);
    const serialized=JSON.stringify(history.body);
    for(const forbidden of ["audit","rarityRoll","pityBefore","pityAfter","balanceAfter","energySeedBalance"]){expect(serialized).not.toContain(forbidden);}
    const invalid=await call(operator,{method:"POST",path:"pinoria/wish/draw",idempotencyKey:"wish-invalid-count",body:{centerId:center,studentProfileId:learner,bannerId,count:2}});
    expect(invalid).toMatchObject({status:400,body:{error:{code:"PLATFORM_INVALID_INPUT"}}});
  });

  it("projects generic available activities from Core with OPEN Visit eligibility",async()=>{
    const operator=await staffUser("activity-view",["pinoria.activity.view","pinoria.wish.draw"],center);
    const response=await call(operator,{method:"GET",path:"pinoria/activities/available",body:{centerId:center,studentProfileId:activityLearner}});
    expect(response.status).toBe(200);
    const activities=data<Array<{activityId:string;eligible:boolean;presentationProfileKey:string;actions:Array<{key:string;enabled:boolean}>;context:{energySeedBalance:number;pity:{nextMythicPityPosition:number;mythicGuaranteedWithin:number;featuredGuarantee:boolean};banner:{id:string;rulesVersion:string;guarantees:{mythicBaseRate:number;featuredMythicRate:number}};choices:Array<{selectionKey:string;energySeedBalance:number;pity:{nextMythicPityPosition:number};banner:{id:string;releasePhase:{featuredSlot:number;releaseRole:string}};bearer:{id:string};signatureSet:{progress:{owned:number;total:number}}}>}}>>(response);
    expect(activities).toHaveLength(1);expect(activities[0]).toMatchObject({activityId,eligible:true,presentationProfileKey:"wish-reveal-v1",context:{energySeedBalance:6,pity:{nextMythicPityPosition:1,mythicGuaranteedWithin:16,featuredGuarantee:false},banner:{id:bannerId,rulesVersion:"pinoria-wish-v1-draft",guarantees:{mythicBaseRate:0.02,featuredMythicRate:0.5}}}});
    expect(activities[0]!.context.choices).toHaveLength(2);
    expect(activities[0]!.context.choices.map((choice)=>({id:choice.banner.id,slot:choice.banner.releasePhase.featuredSlot,role:choice.banner.releasePhase.releaseRole,balance:choice.energySeedBalance,pity:choice.pity.nextMythicPityPosition}))).toEqual([
      {id:bannerId,slot:1,role:"NEW",balance:6,pity:1},
      {id:secondBannerId,slot:2,role:"RERUN",balance:6,pity:1},
    ]);
    expect(activities[0]!.context.choices.map((choice)=>choice.bearer.id)).toEqual([bearerId,secondBearerId]);
    expect(activities[0]!.actions).toEqual(expect.arrayContaining([expect.objectContaining({key:"DRAW_ONE",enabled:true}),expect.objectContaining({key:"DRAW_FIVE",enabled:true})]));
    const closed=await call(operator,{method:"GET",path:"pinoria/activities/available",body:{centerId:center,studentProfileId:closedActivityLearner}});
    expect(data<Array<{eligible:boolean;reason:{code:string}}>>(closed)[0]).toMatchObject({eligible:false,reason:{code:"OPEN_VISIT_REQUIRED"}});
  });

  it("executes explicit slot-2 selection and rejects forged or replay-changed choices",async()=>{
    const operator=await staffUser("activity-selection",["pinoria.activity.view","pinoria.wish.draw"],center);
    const available=await call(operator,{method:"GET",path:"pinoria/activities/available",body:{centerId:center,studentProfileId:selectionLearner}});
    const activity=data<Array<{activityId:string;context:{choices:Array<{selectionKey:string;banner:{id:string}}>}}>>(available)[0]!;
    const [firstChoice,secondChoice]=activity.context.choices;
    expect(firstChoice?.banner.id).toBe(bannerId);expect(secondChoice?.banner.id).toBe(secondBannerId);
    const request={method:"POST",path:"pinoria/activities/execute",idempotencyKey:"activity-slot-2",body:{centerId:center,studentProfileId:selectionLearner,activityId,actionKey:"DRAW_ONE",selectionKey:secondChoice!.selectionKey}} satisfies TosLearningRequest;
    const first=await call(operator,request),replay=await call(operator,request);
    expect(first.status).toBe(201);expect(replay.body).toEqual(first.body);
    expect(data<{bannerId:string;energySeedBalanceAfter:number}>(first)).toMatchObject({bannerId:secondBannerId,energySeedBalanceAfter:5});
    const changed=await call(operator,{...request,body:{...request.body,selectionKey:firstChoice!.selectionKey}});
    expect(changed).toMatchObject({status:409});
    const forged=await call(operator,{method:"POST",path:"pinoria/activities/execute",idempotencyKey:"activity-forged-selection",body:{centerId:center,studentProfileId:selectionLearner,activityId,actionKey:"DRAW_ONE",selectionKey:`WISH_BANNER:${createCanonicalId<"pinoria_wish_banner">()}`}});
    expect(forged).toMatchObject({status:400,body:{error:{code:"PLATFORM_INVALID_INPUT"}}});
    const draws=await db.prepare(`SELECT banner_id FROM pinoria_wish_draws WHERE student_profile_id=? ORDER BY created_at,id`).bind(selectionLearner).all<{banner_id:string}>();
    expect(draws.results.map((row)=>row.banner_id)).toEqual([secondBannerId]);
  });

  it("executes Wish through the generic activity dispatcher idempotently",async()=>{
    const operator=await staffUser("activity-execute",["pinoria.activity.view","pinoria.wish.draw"],center);
    const request={method:"POST",path:"pinoria/activities/execute",idempotencyKey:"activity-draw-1",body:{centerId:center,studentProfileId:activityLearner,activityId,actionKey:"DRAW_ONE"}} satisfies TosLearningRequest;
    const first=await call(operator,request),replay=await call(operator,request);
    expect(first.status).toBe(201);expect(replay.body).toEqual(first.body);
    expect(data<{activityId:string;actionKey:string;energySeedBalanceAfter:number}>(first)).toMatchObject({activityId,actionKey:"DRAW_ONE",energySeedBalanceAfter:5});
    const count=await db.prepare(`SELECT count(*) total FROM pinoria_wish_draws WHERE student_profile_id=?`).bind(activityLearner).first<{total:number}>();expect(count?.total).toBe(1);
    await expect(db.prepare(`UPDATE pinoria_activity_definitions SET staff_name='MUTATED',version=version+1 WHERE id=?`).bind(activityId).run()).rejects.toThrow("PINORIA_ACTIVITY_ACTIVE_IMMUTABLE");
  });
  it("denies each Wardrobe capability when the Center-scoped permission is absent",async()=>{
    const denied=await staffUser("wardrobe-denied",["pinoria.wish.view"],center);
    const variantId=await seedWardrobeVariant("HEADWEAR");
    const selected:Record<string,string|null>={"HEAD/HAIR":null,FACE:null,HEADWEAR:variantId,OUTFIT:null,BACK:null};
    expect(await call(denied,{method:"GET",path:"pinoria/wardrobe",body:{centerId:center,studentProfileId:learner}})).toMatchObject({status:403,body:{error:{code:"ACCESS_PERMISSION_DENIED"}}});
    expect(await call(denied,{method:"POST",path:"pinoria/wardrobe/grants",idempotencyKey:"wardrobe-denied-grant",body:{centerId:center,studentProfileId:learner,variantId,provenance:"STAFF_GRANT",sourceReference:"denied"}})).toMatchObject({status:403,body:{error:{code:"ACCESS_PERMISSION_DENIED"}}});
    expect(await call(denied,{method:"POST",path:"pinoria/wardrobe/loadout",idempotencyKey:"wardrobe-denied-manage",body:{centerId:center,studentProfileId:learner,expectedVersion:0,slots:selected}})).toMatchObject({status:403,body:{error:{code:"ACCESS_PERMISSION_DENIED"}}});
  });
  it("enforces the canonical eight-slot Wardrobe wire contract",async()=>{
    const operator=await staffUser("wardrobe-eight-slot",["pinoria.wardrobe.view","pinoria.wardrobe.grant","pinoria.wardrobe.manage"],center);
    const selected:Record<string,string|null>={"HEAD/HAIR":null,FACE:null,HEADWEAR:null,OUTFIT:null,BACK:null,AURA_BACK:null,AURA_GROUND:null,PATH_MARK:null};
    for(const slot of ["HEAD/HAIR","FACE","HEADWEAR","OUTFIT","BACK","AURA_BACK","AURA_GROUND","PATH_MARK"] as const){
      const variantId=await seedWardrobeVariant(slot);selected[slot]=variantId;
      const granted=await call(operator,{method:"POST",path:"pinoria/wardrobe/grants",idempotencyKey:`wardrobe-grant-${slot}`,body:{centerId:center,studentProfileId:learner,variantId,provenance:"STAFF_GRANT",sourceReference:`transport-${slot}`}});
      expect(granted.status).toBe(201);
    }
    const applied=await call(operator,{method:"POST",path:"pinoria/wardrobe/loadout",idempotencyKey:"wardrobe-loadout-eight-slot",body:{centerId:center,studentProfileId:learner,expectedVersion:0,slots:selected}});
    expect(applied).toMatchObject({status:200,body:{data:{version:1,slots:selected}}});
    const missingFace={...selected};delete missingFace.FACE;
    expect(await call(operator,{method:"POST",path:"pinoria/wardrobe/loadout",idempotencyKey:"wardrobe-loadout-missing-face",body:{centerId:center,studentProfileId:learner,expectedVersion:1,slots:missingFace}})).toMatchObject({status:400,body:{error:{code:"PLATFORM_INVALID_INPUT"}}});
    expect(await call(operator,{method:"POST",path:"pinoria/wardrobe/loadout",idempotencyKey:"wardrobe-loadout-legacy-shape",body:{centerId:center,studentProfileId:learner,expectedVersion:1,headVariantId:selected.HEADWEAR,bodyVariantId:selected.OUTFIT,backVariantId:selected.BACK}})).toMatchObject({status:400,body:{error:{code:"PLATFORM_INVALID_INPUT"}}});
    expect(await call(operator,{method:"POST",path:"pinoria/wardrobe/loadout",idempotencyKey:"wardrobe-loadout-other-center",body:{centerId:otherCenter,studentProfileId:learner,expectedVersion:1,slots:selected}})).toMatchObject({status:403,body:{error:{code:"ACCESS_PERMISSION_DENIED"}}});
  });
});
async function seedBanner(){
  bearerId=createCanonicalId<"pinoria_wish_bearer">();setId=createCanonicalId<"pinoria_wearable_set">();secondBearerId=createCanonicalId<"pinoria_wish_bearer">();secondSetId=createCanonicalId<"pinoria_wearable_set">();
  const firstSignature=[[createCanonicalId<"pinoria_wearable_item">(),"wish-tos-crown","Crown of Mist","HEADWEAR"],[createCanonicalId<"pinoria_wearable_item">(),"wish-tos-wings","Skyveil Wings","BACK"],[createCanonicalId<"pinoria_wearable_item">(),"wish-tos-robe","Keeper Robe","OUTFIT"]] as const;
  const secondSignature=[[createCanonicalId<"pinoria_wearable_item">(),"wish-tos-moon-crown","Moon Crown","HEADWEAR"],[createCanonicalId<"pinoria_wearable_item">(),"wish-tos-moon-wings","Moon Wings","BACK"],[createCanonicalId<"pinoria_wearable_item">(),"wish-tos-moon-robe","Moon Robe","OUTFIT"]] as const;
  const off=createCanonicalId<"pinoria_wearable_item">(),rare=createCanonicalId<"pinoria_wearable_item">(),common=createCanonicalId<"pinoria_wearable_item">();
  await db.batch([db.prepare(`INSERT INTO pinoria_wish_bearers(id,bearer_key,display_name,title,status,created_at,updated_at,version) VALUES(?,'aerin-tos','Aerin','Skykeeper','ACTIVE',?,?,1)`).bind(bearerId,at,at),db.prepare(`INSERT INTO pinoria_wish_bearers(id,bearer_key,display_name,title,status,created_at,updated_at,version) VALUES(?,'luna-tos','Luna','Moonkeeper','ACTIVE',?,?,1)`).bind(secondBearerId,at,at),db.prepare(`INSERT INTO pinoria_wearable_sets(id,set_key,bearer_id,display_name,status,created_at,updated_at,version) VALUES(?,'aerin-skykeeper-tos',?,'Skykeeper Set','ACTIVE',?,?,1)`).bind(setId,bearerId,at,at),db.prepare(`INSERT INTO pinoria_wearable_sets(id,set_key,bearer_id,display_name,status,created_at,updated_at,version) VALUES(?,'luna-moonkeeper-tos',?,'Moonkeeper Set','ACTIVE',?,?,1)`).bind(secondSetId,secondBearerId,at,at),...firstSignature.flatMap(([id,key,name,slot])=>wishWearable(id,key,name,slot,"MYTHIC",setId)),...secondSignature.flatMap(([id,key,name,slot])=>wishWearable(id,key,name,slot,"MYTHIC",secondSetId)),...wishWearable(off,"wish-tos-off","Windglass Wings","BACK","MYTHIC",null),...wishWearable(rare,"wish-tos-rare","Dewdrop Mantle","OUTFIT","RARE",null),...wishWearable(common,"wish-tos-common","Cloud Pin","HEADWEAR","COMMON",null)]);
  const context=createRequestContext("development"),bannerService=new FounderWishBannerService(db,()=>new Date(at)),phaseService=new FounderWishReleasePhaseService(db,()=>new Date(at));
  const phase=await phaseService.createDraft(context,{phaseKey:"wish-tos-two-slot",familyKey:"LIMITED_WARDROBE",startsAt:"2026-08-01T00:00:00.000Z",endsAt:"2099-10-01T00:00:00.000Z",rulesVersion:"pinoria-wish-v1-draft",maxFeaturedSlots:2});const phaseId=phase.id as CanonicalId<"pinoria_wish_release_phase">;await phaseService.publish(context,phaseId,1);
  const draft=(key:string,bearer:CanonicalId<"pinoria_wish_bearer">,signatureSet:CanonicalId<"pinoria_wearable_set">,displayName:string)=>({bannerKey:key,familyKey:"LIMITED_WARDROBE",bearerId:bearer,signatureSetId:signatureSet,rulesVersion:"pinoria-wish-v1-draft",startsAt:"2026-08-01T00:00:00.000Z",endsAt:"2099-10-01T00:00:00.000Z",displayName,storyHook:"Memory returns.",heroAssetKey:`pinoria/wish/${key}/hero/v001`,regionKey:"sky-garden",pools:{offBannerMythic:[{wearableId:off}],rare:[{wearableId:rare}],common:[{wearableId:common}]}});
  const first=await bannerService.createDraft(context,draft("aerin-tos-banner",bearerId,setId,"D\u01b0 \u00c2m c\u1ee7a Aerin")),second=await bannerService.createDraft(context,draft("luna-tos-banner",secondBearerId,secondSetId,"Moon Echo of Luna"));bannerId=first.id as CanonicalId<"pinoria_wish_banner">;secondBannerId=second.id as CanonicalId<"pinoria_wish_banner">;
  await phaseService.assignBanner(context,phaseId,{bannerId,expectedBannerVersion:1,featuredSlot:1,releaseRole:"NEW"});await phaseService.assignBanner(context,phaseId,{bannerId:secondBannerId,expectedBannerVersion:1,featuredSlot:2,releaseRole:"RERUN"});
  for(const id of [bannerId,secondBannerId]){await bannerService.schedule(context,id,2);await bannerService.activate(context,id,3);}
}
async function seedWardrobeVariant(slot:"HEAD/HAIR"|"FACE"|"HEADWEAR"|"OUTFIT"|"BACK"|"AURA_BACK"|"AURA_GROUND"|"PATH_MARK"){
  const wearableId=createCanonicalId<"pinoria_wearable_item">(),variantId=createCanonicalId<"pinoria_wearable_variant">(),key=`wardrobe-tos-${slot.toLowerCase().replaceAll("/","-")}-${variantId.slice(-6)}`;
  await db.batch([wearable(wearableId,key,key,slot,"COMMON",null),db.prepare(`INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json) VALUES(?,?,?,?,'ACTIVE',?,?,?)`).bind(variantId,wearableId,`${key}-v1`,key,at,at,JSON.stringify({wardrobeMvpGrantable:true}))]);
  return variantId;
}
function wishWearable(id:CanonicalId<"pinoria_wearable_item">,key:string,name:string,slot:string,rarity:string,set:string|null){
  const variantId=createCanonicalId<"pinoria_wearable_variant">();
  return [
    wearable(id,key,name,slot,rarity,set),
    db.prepare(`INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json,render_mode,asset_key,poster_asset_key,render_metadata_json,asset_revision,asset_checksum) VALUES(?,?,?,?,'ACTIVE',?,?,'{}','LAYER',?,NULL,?,?,?)`).bind(variantId,id,`${key}-render-v1`,`${name} Render`,at,at,`pinoria/test/${key}.png`,JSON.stringify({anchor:"CENTER",zIndex:20}),"test-v1",`sha256-${key}`),
  ];
}
function wearable(id:string,key:string,name:string,slot:string,rarity:string,set:string|null){
  return db.prepare(`INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,slot,rarity,set_id,status,created_at,updated_at,version) VALUES(?,?,?,?,?,?,'ACTIVE',?,?,1)`).bind(id,key,name,slot,rarity,set,at,at);
}
async function seedCharacter(studentProfileId:CanonicalId<"student_profile">){
  const id=createCanonicalId<"pinoria_character">();
  await db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version) VALUES(?,?,'019c0000-0001-7000-8000-000000000001',?,?,?,1)`).bind(id,studentProfileId,JSON.stringify({hair:"hair",face:"face",outfit:"outfit"}),at,at).run();
  return id;
}
async function seedVisit(studentProfileId:CanonicalId<"student_profile">,centerId:CanonicalId<"center">,checkedOutAt:string|null){
  const id=createCanonicalId<"student_visit">(),checkedInAt=checkedOutAt?"2026-08-28T01:00:00.000Z":"2026-08-29T00:10:00.000Z";
  if(checkedOutAt){
    await db.prepare(`INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,checked_out_at,checked_out_by_user_id,checkout_reason,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?, ?,?,1)`).bind(id,studentProfileId,centerId,checkedInAt,checkedOutAt,founder.userId,"Completed visit",at,at).run();
  }else{
    await db.prepare(`INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)`).bind(id,studentProfileId,centerId,checkedInAt,at,at).run();
  }
  return id;
}
async function seedCenter(key:string){const id=createCanonicalId<"center">();await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(id,`${key}-${id.slice(-6)}`,key,at,at).run();return id;}

async function seedActivityLearner(name:string,open:boolean){
  const id=createCanonicalId<"student_profile">();
  await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(id,name,at,at).run();
  await seedCharacter(id);if(open)await seedVisit(id,center,null);return id;
}async function staffUser(prefix:string,permissionKeys:string[],scopeId:CanonicalId<"center">){
  const staffId=createCanonicalId<"staff_member">(),userId=createCanonicalId<"access_user">();
  const email=`${prefix}-${userId.slice(-8)}@pino.invalid`;
  await db.batch([
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(staffId,prefix,email,at,at),
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId,staffId,at,at),
  ]);
  const roleId=await access.createRole(createRequestContext("development"),founder,{roleKey:`${prefix}-${userId.slice(-8)}`,displayName:prefix,permissionKeys});
  await access.assignRole(createRequestContext("development"),founder,{userId,roleId,scopeType:"CENTER",scopeId});
  return{userId,principal:{userId,staffMemberId:staffId,externalProvider:"local_password",externalSubject:`local-password:${userId}`,email} satisfies AccessPrincipal};
}
async function call(operator:Awaited<ReturnType<typeof staffUser>>,request:TosLearningRequest){return executeTosLearningAsPrincipal(env,request,operator.principal);}
function data<T>(response:Awaited<ReturnType<typeof executeTosLearningAsPrincipal>>):T{return(response.body as{data:T}).data;}
