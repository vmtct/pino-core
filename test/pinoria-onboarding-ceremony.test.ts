import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {StaffPinoriaIdentityService} from "../src/app/staff-pinoria-identity-service";
import {PinoriaHouseService} from "../src/modules/pinoria/application/pinoria-house-service";
import {PinoriaOnboardingService} from "../src/modules/pinoria/application/pinoria-onboarding-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";

const db=env.DB,at="2026-10-01T08:00:00.000Z",centerId=createCanonicalId<"center">(),userId=createCanonicalId<"access_user">();
const context={...createRequestContext("development"),actor:{actorType:"user" as const,actorId:userId,subject:"onboarding-test",email:"onboarding@test.invalid"}};
let seq=1;
const evidence=()=>({idempotencyKeyHash:(seq++).toString(16).padStart(64,"0"),requestFingerprint:(seq++).toString(16).padStart(64,"0")});

beforeAll(async()=>{
  await db.batch([
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'onboarding-center','Onboarding Center','Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId,at,at),
    db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(userId,at,at),
  ]);
});

describe("PNR-ONB starter onboarding ceremony",()=>{
  it("onboards a present Student from a no-WEBM Starter Set and consumes exactly one grant",async()=>{
    const studentId=await seedStudent("Starter Student"),set=await seedStarterSet("starter-student",null);
    const house=new PinoriaHouseService(db,()=>new Date(at));
    const present=await house.checkIn(context,{...evidence(),studentProfileId:studentId,centerId,presetId:null,checkedInAt:at,actorUserId:userId});
    expect(present.character).toBeNull();
    const selfId=await learnerSelf(studentId),service=new PinoriaOnboardingService(db,()=>new Date(at));
    await service.setStarterBinding(context,{setId:set.id,enabled:true,updatedByUserId:userId});
    const grant=await service.grant(context,{pinoriaSelfId:selfId,grantedByUserId:userId});
    expect(grant).toMatchObject({attempt:1,status:"AVAILABLE",reason:"INITIAL"});
    expect(await service.starterSets()).toEqual(expect.arrayContaining([expect.objectContaining({id:set.id,webmAssetKey:null})]));
    expect(await service.eligible(centerId)).toEqual(expect.arrayContaining([expect.objectContaining({pinoriaSelfId:selfId,recipientType:"STUDENT"})]));

    const opened=await service.open(context,{...evidence(),pinoriaSelfId:selfId,centerId,openedByUserId:userId});
    const selected=await service.selectSet({...evidence(),sessionId:opened.id,setId:set.id,expectedVersion:opened.version});
    const command=evidence(),committed=await service.commit(context,{...command,sessionId:opened.id,expectedVersion:selected.version,committedByUserId:userId});
    expect(committed).toMatchObject({setId:set.id,setVersion:set.version,version:1});
    expect(await service.commit(context,{...command,sessionId:opened.id,expectedVersion:selected.version,committedByUserId:userId})).toEqual(committed);
    expect((await service.grantStatus(selfId)).available).toBeNull();

    const character=await db.prepare(`SELECT student_profile_id,pinoria_self_id,source_preset_id FROM pinoria_characters WHERE id=?`).bind(committed.characterId).first<{student_profile_id:string|null;pinoria_self_id:string;source_preset_id:string|null}>();
    expect(character).toEqual({student_profile_id:studentId,pinoria_self_id:selfId,source_preset_id:null});
    expect(Number((await db.prepare(`SELECT COUNT(*) count FROM pinoria_self_wearable_variant_grants WHERE pinoria_self_id=?`).bind(selfId).first<{count:number}>())?.count)).toBe(3);
    expect(Number((await db.prepare(`SELECT COUNT(*) count FROM pinoria_manual_wearable_variant_grants WHERE student_profile_id=? AND source_reference=?`).bind(studentId,`onboarding:${opened.id}`).first<{count:number}>())?.count)).toBe(3);
    expect(Number((await db.prepare(`SELECT COUNT(*) count FROM pinoria_character_loadout_slots WHERE character_id=?`).bind(committed.characterId).first<{count:number}>())?.count)).toBe(3);
    const presentation=await db.prepare(`SELECT event_kind,pinoria_self_id,student_profile_id,visit_id,payload_json FROM pinoria_tv_presentation_events WHERE id=?`).bind(committed.presentationId).first<{event_kind:string;pinoria_self_id:string;student_profile_id:string|null;visit_id:string|null;payload_json:string}>();
    expect(presentation).toMatchObject({event_kind:"ONBOARDING_CEREMONY",pinoria_self_id:selfId,student_profile_id:studentId});
    const payload=JSON.parse(presentation!.payload_json) as {projection:{webmAssetKey:string|null}};expect(payload.projection.webmAssetKey).toBeNull();
    expect((await house.snapshot(centerId)).learners.find(row=>row.studentProfileId===studentId)?.character?.id).toBe(committed.characterId);
  });

  it("materializes a Staff-only Character on the same PinoriaSelf flow",async()=>{
    const staffId=createCanonicalId<"staff_member">(),sessionId=createCanonicalId<"timekeeping_session">();
    await db.batch([
      db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Starter Staff','active',?,?)`).bind(staffId,at,at),
      db.prepare(`INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at) VALUES(?,?,?,NULL,'2026-10-01','OPEN',?,NULL,NULL,?,?)`).bind(sessionId,staffId,centerId,at,at,at),
    ]);
    const self=(await new StaffPinoriaIdentityService(db,()=>new Date(at)).resolveOrCreate(context,staffId)).pinoriaSelfId;
    const set=await seedStarterSet("starter-staff","pinoria/ward/sets/starter-staff.webm"),service=new PinoriaOnboardingService(db,()=>new Date(at));
    await service.setStarterBinding(context,{setId:set.id,enabled:true,updatedByUserId:userId});
    await service.grant(context,{pinoriaSelfId:self,grantedByUserId:userId});
    expect(await service.eligible(centerId)).toEqual(expect.arrayContaining([expect.objectContaining({pinoriaSelfId:self,recipientType:"STAFF",displayName:"Starter Staff"})]));
    const opened=await service.open(context,{...evidence(),pinoriaSelfId:self,centerId,openedByUserId:userId});
    const selected=await service.selectSet({...evidence(),sessionId:opened.id,setId:set.id,expectedVersion:opened.version});
    const committed=await service.commit(context,{...evidence(),sessionId:opened.id,expectedVersion:selected.version,committedByUserId:userId});
    const character=await db.prepare(`SELECT student_profile_id,pinoria_self_id FROM pinoria_characters WHERE id=?`).bind(committed.characterId).first<{student_profile_id:string|null;pinoria_self_id:string}>();
    expect(character).toEqual({student_profile_id:null,pinoria_self_id:self});
    const loadout=await db.prepare(`SELECT student_profile_id,pinoria_self_id,version FROM pinoria_character_loadouts WHERE character_id=?`).bind(committed.characterId).first<{student_profile_id:string|null;pinoria_self_id:string;version:number}>();
    expect(loadout).toEqual({student_profile_id:null,pinoria_self_id:self,version:1});
    const presentation=await db.prepare(`SELECT student_profile_id,visit_id,pinoria_self_id FROM pinoria_tv_presentation_events WHERE id=?`).bind(committed.presentationId).first<{student_profile_id:string|null;visit_id:string|null;pinoria_self_id:string}>();
    expect(presentation).toEqual({student_profile_id:null,visit_id:null,pinoria_self_id:self});
  });

  it("preserves attempt history on explicit rerun and replaces the slot-bearing loadout",async()=>{
    const studentId=await seedStudent("Rerun Student"),selfId=await learnerSelfAfterPresence(studentId);
    const first=await seedStarterSet("rerun-first",null),second=await seedStarterSet("rerun-second",null);
    const service=new PinoriaOnboardingService(db,()=>new Date(at));
    await service.setStarterBinding(context,{setId:first.id,enabled:true,updatedByUserId:userId});
    await service.setStarterBinding(context,{setId:second.id,enabled:true,updatedByUserId:userId});
    const g1=await service.grant(context,{pinoriaSelfId:selfId,grantedByUserId:userId}),s1=await service.open(context,{...evidence(),pinoriaSelfId:selfId,centerId,openedByUserId:userId}),sel1=await service.selectSet({...evidence(),sessionId:s1.id,setId:first.id,expectedVersion:s1.version});
    const c1=await service.commit(context,{...evidence(),sessionId:s1.id,expectedVersion:sel1.version,committedByUserId:userId});
    const g2=await service.grant(context,{pinoriaSelfId:selfId,grantedByUserId:userId});
    expect(g2).toMatchObject({attempt:2,reason:"MANUAL_RERUN"});
    const s2=await service.open(context,{...evidence(),pinoriaSelfId:selfId,centerId,openedByUserId:userId}),sel2=await service.selectSet({...evidence(),sessionId:s2.id,setId:second.id,expectedVersion:s2.version});
    const c2=await service.commit(context,{...evidence(),sessionId:s2.id,expectedVersion:sel2.version,committedByUserId:userId});
    expect(c2.characterId).toBe(c1.characterId);expect(c2.version).toBe(2);
    const status=await service.grantStatus(selfId);expect(status.history.map(item=>[item.attempt,item.status,item.reason])).toEqual([[2,"CONSUMED","MANUAL_RERUN"],[1,"CONSUMED","INITIAL"]]);
    expect((await db.prepare(`SELECT variant_id FROM pinoria_character_loadout_slots WHERE character_id=? AND slot='OUTFIT'`).bind(c2.characterId).first<{variant_id:string}>())?.variant_id).toBe(second.outfit);
    expect(g1.attempt).toBe(1);
  });

  it("fails closed when the exact selected Starter Set version drifts before commit",async()=>{
    const studentId=await seedStudent("Version Pin Student"),selfId=await learnerSelfAfterPresence(studentId),set=await seedStarterSet("version-pin",null);
    const service=new PinoriaOnboardingService(db,()=>new Date(at));
    await service.setStarterBinding(context,{setId:set.id,enabled:true,updatedByUserId:userId});await service.grant(context,{pinoriaSelfId:selfId,grantedByUserId:userId});
    const opened=await service.open(context,{...evidence(),pinoriaSelfId:selfId,centerId,openedByUserId:userId}),selected=await service.selectSet({...evidence(),sessionId:opened.id,setId:set.id,expectedVersion:opened.version});
    await db.prepare(`UPDATE pinoria_ward_sets SET display_name=display_name||' drift',version=version+1,updated_at=? WHERE id=?`).bind(at,set.id).run();
    await expect(service.commit(context,{...evidence(),sessionId:opened.id,expectedVersion:selected.version,committedByUserId:userId})).rejects.toMatchObject({details:{reason:"PINORIA_ONBOARDING_STALE"}});
    expect((await service.grantStatus(selfId)).available?.status).toBe("AVAILABLE");
  });

  it("expires an abandoned OPEN session and reopens the same available grant",async()=>{
    const studentId=await seedStudent("Expiry Student"),selfId=await learnerSelfAfterPresence(studentId);
    let now=Date.parse(at);const service=new PinoriaOnboardingService(db,()=>new Date(now));
    await service.grant(context,{pinoriaSelfId:selfId,grantedByUserId:userId});
    const first=await service.open(context,{...evidence(),pinoriaSelfId:selfId,centerId,openedByUserId:userId});
    now+=31*60*1000;
    const second=await service.open(context,{...evidence(),pinoriaSelfId:selfId,centerId,openedByUserId:userId});
    expect(second.id).not.toBe(first.id);
    expect((await service.session(first.id)).status).toBe("EXPIRED");
    expect((await service.grantStatus(selfId)).available?.status).toBe("AVAILABLE");
  });

  it("hides revoked previews and exposes invalidated starter selection as stale",async()=>{
    const studentId=await seedStudent("Stale Preview Student"),selfId=await learnerSelfAfterPresence(studentId),set=await seedStarterSet("stale-preview",null);
    const service=new PinoriaOnboardingService(db,()=>new Date(at));
    await service.setStarterBinding(context,{setId:set.id,enabled:true,updatedByUserId:userId});await service.grant(context,{pinoriaSelfId:selfId,grantedByUserId:userId});
    const opened=await service.open(context,{...evidence(),pinoriaSelfId:selfId,centerId,openedByUserId:userId});
    await service.selectSet({...evidence(),sessionId:opened.id,setId:set.id,expectedVersion:opened.version});
    expect(await service.preview(centerId)).toMatchObject({pinoriaSelfId:selfId,selectionStale:false});
    await service.setStarterBinding(context,{setId:set.id,enabled:false,updatedByUserId:userId});
    expect(await service.session(opened.id)).toMatchObject({selectionStale:true,selectedSet:null});
    await service.revokeGrant(context,{pinoriaSelfId:selfId,revokedByUserId:userId});
    const afterRevoke=await service.preview(centerId);expect(afterRevoke?.pinoriaSelfId===selfId).toBe(false);
  });
});

async function seedStudent(name:string){const id=createCanonicalId<"student_profile">();await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?, ?,2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(id,name,at,at).run();await db.prepare(`INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE','PAP-1249-onboarding-test',?,?,1)`).bind(id,centerId,at,userId).run();return id;}
async function learnerSelf(id:CanonicalId<"student_profile">){const row=await db.prepare(`SELECT ps.id FROM person_student_profile_links l JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE l.student_profile_id=?`).bind(id).first<{id:string}>();if(!row)throw new Error("learner Self missing");return row.id as CanonicalId<"pinoria_self">;}
async function learnerSelfAfterPresence(id:CanonicalId<"student_profile">){await new PinoriaHouseService(db,()=>new Date(at)).checkIn(context,{...evidence(),studentProfileId:id,centerId,presetId:null,checkedInAt:at,actorUserId:userId});return learnerSelf(id);}

async function seedStarterSet(key:string,webmAssetKey:string|null){
  const setId=createCanonicalId<"pinoria_ward_set">(),hair=createCanonicalId<"pinoria_wearable_variant">(),face=createCanonicalId<"pinoria_wearable_variant">(),outfit=createCanonicalId<"pinoria_wearable_variant">();
  const specs:[[CanonicalId<"pinoria_wearable_variant">,string,string],...Array<[CanonicalId<"pinoria_wearable_variant">,string,string]>]=[[hair,"HEAD/HAIR","hair"],[face,"FACE","face"],[outfit,"OUTFIT","outfit"]];
  await db.prepare(`INSERT INTO pinoria_ward_sets(id,set_key,display_name,webm_asset_key,status,created_at,updated_at,version) VALUES(?,?,?,?, 'DRAFT',?,?,1)`).bind(setId,key,`Starter ${key}`,webmAssetKey,at,at).run();
  let order=0;
  for(const [variantId,slot,suffix] of specs){const wearableId=createCanonicalId<"pinoria_wearable_item">();await db.batch([
    db.prepare(`INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,slot,rarity,set_id,status,created_at,updated_at,version) VALUES(?,?,?,?, 'COMMON',NULL,'ACTIVE',?,?,1)`).bind(wearableId,`${key}-${suffix}`,`${key} ${suffix}`,slot,at,at),
    db.prepare(`INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json,render_mode,asset_key,poster_asset_key,render_metadata_json) VALUES(?,?,?,?,'ACTIVE',?,?,'{}','LAYER',?,NULL,?)`).bind(variantId,wearableId,`${key}-${suffix}-v1`,`${key} ${suffix} v1`,at,at,`pinoria/ward/${key}-${suffix}.png`,JSON.stringify({zIndex:20+order})),
    db.prepare(`INSERT INTO pinoria_ward_set_members(set_id,variant_id,sort_order,created_at) VALUES(?,?,?,?)`).bind(setId,variantId,order++,at),
  ]);}
  await db.prepare(`UPDATE pinoria_ward_sets SET status='ACTIVE',version=version+1,updated_at=? WHERE id=?`).bind(at,setId).run();
  return{id:setId,version:2,hair,face,outfit};
}
