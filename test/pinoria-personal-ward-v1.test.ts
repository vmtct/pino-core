import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {PERMISSION_REGISTRY} from "../src/modules/access-control/domain/permission-registry";
import {PinoriaPersonalWardService} from "../src/modules/pinoria/application/pinoria-personal-ward-service";
import {PinoriaHouseService} from "../src/modules/pinoria/application/pinoria-house-service";
import {PinoriaWardrobeService} from "../src/modules/pinoria/application/pinoria-wardrobe-service";
import {PinoriaWardSessionService} from "../src/modules/pinoria/application/pinoria-ward-session-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";

const db=env.DB,at="2026-10-03T14:00:00.000Z",actorUserId=createCanonicalId<"access_user">(),centerId=createCanonicalId<"center">();
const context={...createRequestContext("development"),actor:{actorType:"user" as const,actorId:actorUserId,subject:"personal-ward-test",email:"ward@test.invalid"}};
let seq=1;
const evidence=()=>({idempotencyKeyHash:(seq++).toString(16).padStart(64,"0"),requestFingerprint:(seq++).toString(16).padStart(64,"0")});
const emptyCharacter=()=>({"HEAD/HAIR":null,FACE:null,HEADWEAR:null,OUTFIT:null,BACK:null,AURA_BACK:null,AURA_GROUND:null,PATH_MARK:null});
const emptyRelics=()=>({"1":null,"2":null,"3":null,"4":null,"5":null,"6":null,"7":null,"8":null});

beforeAll(async()=>{await db.batch([db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(actorUserId,at,at),db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'personal-ward-test','Personal Ward Test','Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId,at,at)]);});

async function wearable(key:string,slot:string|null="HEADWEAR",itemType:"WEARABLE"|"ACCESSORY"="WEARABLE"){
  const itemId=createCanonicalId<"pinoria_wearable_item">(),variantId=createCanonicalId<"pinoria_wearable_variant">();
  await db.prepare(`INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,item_type,wearable_kind,slot,rarity,set_id,metadata_json,status,created_at,updated_at,version,rarity_stars) VALUES(?,?,?,?,?,?, 'COMMON',NULL,'{}','ACTIVE',?,?,1,1)`).bind(itemId,key,key,itemType,itemType==="WEARABLE"?"STANDARD":null,itemType==="WEARABLE"?slot:null,at,at).run();
  await db.prepare(`INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json,render_mode,asset_key,poster_asset_key,render_metadata_json) VALUES(?,?,?,?,'ACTIVE',?,?,'{}','LAYER',?,NULL,'{}')`).bind(variantId,itemId,`${key}-v1`,key,at,at,`pinoria/ward/${key}.png`).run();
  return variantId;
}
async function relic(key:string){const id=createCanonicalId<"pinoria_relic">();await db.prepare(`INSERT INTO pinoria_relics(id,relic_key,display_name,metadata_json,status,created_at,updated_at,version) VALUES(?,?,?,'{}','ACTIVE',?,?,1)`).bind(id,key,key,at,at).run();return id;}
async function student(name:string){
  const studentProfileId=createCanonicalId<"student_profile">();await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_day,birth_precision,status,source_registration_id,created_at,updated_at,version) VALUES(?,?,2018,NULL,NULL,'YEAR_ONLY','ACTIVE',NULL,?,?,1)`).bind(studentProfileId,name,at,at).run();
  await new PinoriaHouseService(db).checkIn(context,{...evidence(),studentProfileId,centerId,presetId:null,checkedInAt:at,actorUserId});
  const identity=await db.prepare(`SELECT ps.id self_id,ps.person_id FROM person_student_profile_links l JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE l.student_profile_id=?`).bind(studentProfileId).first<{self_id:string;person_id:string}>();if(!identity)throw new Error("student identity missing");
  const characterId=createCanonicalId<"pinoria_character">();await db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version,pinoria_self_id) VALUES(?,?,NULL,'{}',?,?,1,?)`).bind(characterId,studentProfileId,at,at,identity.self_id).run();
  return{studentProfileId,pinoriaSelfId:identity.self_id as CanonicalId<"pinoria_self">,personId:identity.person_id,characterId};
}
async function staff(name:string){
  const staffMemberId=createCanonicalId<"staff_member">(),personId=createCanonicalId<"person">(),pinoriaSelfId=createCanonicalId<"pinoria_self">(),characterId=createCanonicalId<"pinoria_character">();
  await db.batch([db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staffMemberId,name,at,at),db.prepare(`INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)`).bind(personId,at,at),db.prepare(`INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'STAFF_PINORIA_PROVISIONING',?)`).bind(staffMemberId,personId,at),db.prepare(`INSERT INTO pinoria_selfs(id,person_id,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)`).bind(pinoriaSelfId,personId,at,at),db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version,pinoria_self_id) VALUES(?,NULL,NULL,'{}',?,?,1,?)`).bind(characterId,at,at,pinoriaSelfId)]);
  return{staffMemberId,pinoriaSelfId,personId,characterId};
}

describe("PNR-WARD Personal Ward V1",()=>{
  it("registers five independent BO subject permissions",()=>{
    expect(PERMISSION_REGISTRY.filter(p=>p.key.startsWith("pinoria.ward.subject.")).map(p=>p.key)).toEqual(["pinoria.ward.subject.view","pinoria.ward.subject.equip","pinoria.ward.subject.unequip","pinoria.ward.subject.grant","pinoria.ward.subject.revoke"]);
  });

  it("lists Student and Staff by one PinoriaSelf identity, including dual-role continuity",async()=>{
    const learner=await student("Dual Ward Person"),staffMemberId=createCanonicalId<"staff_member">();
    await db.batch([db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staffMemberId,"Dual Staff",at,at),db.prepare(`INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)`).bind(staffMemberId,learner.personId,at)]);
    const service=new PinoriaPersonalWardService(db),subjects=(await service.subjects()).subjects,dual=subjects.find(s=>s.pinoriaSelfId===learner.pinoriaSelfId);
    expect(dual).toMatchObject({pinoriaSelfId:learner.pinoriaSelfId,subjectTypes:["STUDENT","STAFF"],studentProfileId:learner.studentProfileId,staffMemberId,characterId:learner.characterId});
  });

  it("grants, equips, unequips, revokes and restores Staff Character + Relic ownership",async()=>{
    const service=new PinoriaPersonalWardService(db),subject=await staff("Ward Staff"),variantId=await wearable(`staff-hat-${seq}`),relicId=await relic(`staff-relic-${seq}`);
    expect((await service.grant(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,kind:"VARIANT",itemId:variantId,sourceReference:"BO catalog",actorUserId})).action).toBe("GRANT");
    expect((await service.grant(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,kind:"RELIC",itemId:relicId,sourceReference:"BO catalog",actorUserId})).action).toBe("GRANT");
    const character={...emptyCharacter(),HEADWEAR:variantId},relics={...emptyRelics(),"1":relicId};
    const applied=await service.applySetup(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,expectedCharacterVersion:0,characterSlots:character,expectedRelicVersion:0,relicSlots:relics,actorUserId});
    expect(applied).toMatchObject({character:{version:1,slots:{HEADWEAR:variantId}},relic:{version:1,slots:{"1":relicId}}});
    await expect(service.revoke(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,kind:"VARIANT",itemId:variantId,reason:"remove",actorUserId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_REVOCATION_CONFLICT"});
    await expect(service.revoke(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,kind:"RELIC",itemId:relicId,reason:"remove",actorUserId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_REVOCATION_CONFLICT"});
    await service.applySetup(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,expectedCharacterVersion:1,characterSlots:emptyCharacter(),expectedRelicVersion:1,relicSlots:emptyRelics(),actorUserId});
    const revoked=await service.revoke(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,kind:"VARIANT",itemId:variantId,reason:"remove",actorUserId});expect(revoked.action).toBe("REVOKE");
    await service.revoke(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,kind:"RELIC",itemId:relicId,reason:"remove",actorUserId});
    const restored=await service.grant(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,kind:"VARIANT",itemId:variantId,sourceReference:"BO restore",actorUserId});expect(restored.action).toBe("RESTORE");
    const detail=await service.detail(subject.pinoriaSelfId);expect(detail.variantOwnership.find(v=>v.id===variantId)?.ownership).toMatchObject({status:"OWNED",version:3,provenance:"STAFF_GRANT"});expect(detail.relicOwnership.find(r=>r.id===relicId)?.ownership.status).toBe("REVOKED");
  });

  it("keeps ACCESSORY in collection but refuses to equip it into Character slots",async()=>{
    const service=new PinoriaPersonalWardService(db),subject=await staff("Accessory Staff"),accessory=await wearable(`accessory-${seq}`,null,"ACCESSORY");
    await service.grant(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,kind:"VARIANT",itemId:accessory,sourceReference:"BO accessory",actorUserId});
    await expect(service.applySetup(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,expectedCharacterVersion:0,characterSlots:{...emptyCharacter(),HEADWEAR:accessory},expectedRelicVersion:0,relicSlots:emptyRelics(),actorUserId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_SLOT_MISMATCH"});
    expect((await service.detail(subject.pinoriaSelfId)).variantOwnership.find(v=>v.id===accessory)?.itemType).toBe("ACCESSORY");
  });

  it("mirrors legacy learner grant authority into the same PinoriaSelf Personal Ward",async()=>{
    const learner=await student("Legacy Ward Learner"),variantId=await wearable(`legacy-${seq}`),legacy=new PinoriaWardrobeService(db),service=new PinoriaPersonalWardService(db);
    await legacy.grant(context,{...evidence(),studentProfileId:learner.studentProfileId,variantId,provenance:"STAFF_GRANT",sourceReference:"legacy learner BO",grantedByUserId:actorUserId,grantPolicy:"CATALOG_ACTIVE"});
    expect((await service.detail(learner.pinoriaSelfId)).variantOwnership.find(v=>v.id===variantId)?.ownership).toMatchObject({status:"OWNED",provenance:"STAFF_GRANT"});
  });

  it("marks active learner and staff presence projections for reconciliation after setup changes",async()=>{
    const service=new PinoriaPersonalWardService(db),learner=await student("Presence Learner"),learnerVariant=await wearable(`presence-learner-${seq}`);
    await service.grant(context,{...evidence(),pinoriaSelfId:learner.pinoriaSelfId,kind:"VARIANT",itemId:learnerVariant,sourceReference:"presence test",actorUserId});
    await service.applySetup(context,{...evidence(),pinoriaSelfId:learner.pinoriaSelfId,expectedCharacterVersion:0,characterSlots:{...emptyCharacter(),HEADWEAR:learnerVariant},expectedRelicVersion:0,relicSlots:emptyRelics(),actorUserId});
    expect(Number((await db.prepare(`SELECT COUNT(*) count FROM pinoria_presence_projection_stream WHERE pinoria_self_id=? AND stream_kind='RECONCILE_REQUIRED' AND source_type='STUDENT_VISIT'`).bind(learner.pinoriaSelfId).first<{count:number}>())?.count??0)).toBeGreaterThan(0);
    expect(Number((await db.prepare(`SELECT COUNT(*) count FROM pinoria_house_projection_stream WHERE student_profile_id=? AND stream_kind='RECONCILE_REQUIRED'`).bind(learner.studentProfileId).first<{count:number}>())?.count??0)).toBeGreaterThan(0);

    const worker=await staff("Presence Staff"),staffVariant=await wearable(`presence-staff-${seq}`),sessionId=createCanonicalId<"timekeeping_session">();
    await db.prepare(`INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at) VALUES(?,?,?,NULL,'2026-10-03','OPEN',?,NULL,NULL,?,?)`).bind(sessionId,worker.staffMemberId,centerId,at,at,at).run();
    await service.grant(context,{...evidence(),pinoriaSelfId:worker.pinoriaSelfId,kind:"VARIANT",itemId:staffVariant,sourceReference:"presence test",actorUserId});
    await service.applySetup(context,{...evidence(),pinoriaSelfId:worker.pinoriaSelfId,expectedCharacterVersion:0,characterSlots:{...emptyCharacter(),HEADWEAR:staffVariant},expectedRelicVersion:0,relicSlots:emptyRelics(),actorUserId});
    expect(Number((await db.prepare(`SELECT COUNT(*) count FROM pinoria_presence_projection_stream WHERE pinoria_self_id=? AND stream_kind='RECONCILE_REQUIRED' AND source_type='TIMEKEEPING_SESSION' AND source_id=?`).bind(worker.pinoriaSelfId,sessionId).first<{count:number}>())?.count??0)).toBe(1);
  });

  it("enforces equipped revoke guards at DB commit time for Character and Relic",async()=>{
    const service=new PinoriaPersonalWardService(db),subject=await staff("Ward Revoke Race"),variantId=await wearable(`race-hat-${seq}`),relicId=await relic(`race-relic-${seq}`);
    await service.grant(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,kind:"VARIANT",itemId:variantId,sourceReference:"race",actorUserId});
    await service.grant(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,kind:"RELIC",itemId:relicId,sourceReference:"race",actorUserId});
    await service.applySetup(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,expectedCharacterVersion:0,characterSlots:{...emptyCharacter(),HEADWEAR:variantId},expectedRelicVersion:0,relicSlots:{...emptyRelics(),"1":relicId},actorUserId});
    await expect(db.prepare(`UPDATE pinoria_self_ward_variant_ownership SET status='REVOKED',revoked_by_user_id=?,revoked_at=?,revoke_reason='race',updated_at=?,version=version+1 WHERE pinoria_self_id=? AND variant_id=?`).bind(actorUserId,at,at,subject.pinoriaSelfId,variantId).run()).rejects.toThrow(/PINORIA_PERSONAL_WARD_ITEM_EQUIPPED/);
    await expect(db.prepare(`UPDATE pinoria_self_relic_ownership SET status='REVOKED',revoked_by_user_id=?,revoked_at=?,revoke_reason='race',updated_at=?,version=version+1 WHERE pinoria_self_id=? AND relic_id=?`).bind(actorUserId,at,at,subject.pinoriaSelfId,relicId).run()).rejects.toThrow(/PINORIA_PERSONAL_WARD_ITEM_EQUIPPED/);
  });

  it("rolls back the whole setup batch when one optimistic header loses its race",async()=>{
    const subject=await staff("Ward Setup Race"),service=new PinoriaPersonalWardService(db);
    await service.applySetup(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,expectedCharacterVersion:0,characterSlots:emptyCharacter(),expectedRelicVersion:0,relicSlots:emptyRelics(),actorUserId});
    let injected=true;
    const racingDb={prepare:db.prepare.bind(db),batch:async(statements:D1PreparedStatement[])=>{if(injected){injected=false;await db.prepare(`UPDATE pinoria_character_loadouts SET version=version+1 WHERE character_id=?`).bind(subject.characterId).run();}return db.batch(statements);}} as unknown as D1Database;
    const racing=new PinoriaPersonalWardService(racingDb);
    await expect(racing.applySetup(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,expectedCharacterVersion:1,characterSlots:emptyCharacter(),expectedRelicVersion:1,relicSlots:emptyRelics(),actorUserId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_STALE_VERSION"});
    const relicRow=await db.prepare(`SELECT version FROM pinoria_character_relic_loadouts WHERE character_id=?`).bind(subject.characterId).first<{version:number}>();
    const receipts=await db.prepare(`SELECT COUNT(*) count FROM command_receipts WHERE command_scope='pinoria.ward.subject.setup.apply' AND subject_id=?`).bind(subject.characterId).first<{count:number}>();
    expect(relicRow?.version).toBe(1);expect(Number(receipts?.count??0)).toBe(1);
  });

  it("lets F3 consume Self-native ownership, including restore over legacy revocation",async()=>{
    const learner=await student("Self Native F3 Learner"),personal=new PinoriaPersonalWardService(db),legacy=new PinoriaWardrobeService(db),v1=await wearable(`f3-restored-${seq}`),v2=await wearable(`f3-self-a-${seq}`),v3=await wearable(`f3-self-b-${seq}`);
    await legacy.grant(context,{...evidence(),studentProfileId:learner.studentProfileId,variantId:v1,provenance:"STAFF_GRANT",sourceReference:"legacy before restore",grantedByUserId:actorUserId,grantPolicy:"CATALOG_ACTIVE"});
    await legacy.revoke(context,{...evidence(),studentProfileId:learner.studentProfileId,variantId:v1,reason:"legacy revoke",revokedByUserId:actorUserId});
    expect((await personal.grant(context,{...evidence(),pinoriaSelfId:learner.pinoriaSelfId,kind:"VARIANT",itemId:v1,sourceReference:"restore",actorUserId})).action).toBe("RESTORE");
    await personal.grant(context,{...evidence(),pinoriaSelfId:learner.pinoriaSelfId,kind:"VARIANT",itemId:v2,sourceReference:"self native",actorUserId});
    await personal.grant(context,{...evidence(),pinoriaSelfId:learner.pinoriaSelfId,kind:"VARIANT",itemId:v3,sourceReference:"self native",actorUserId});
    const state=await db.prepare(`SELECT version FROM pinoria_wardrobe_state WHERE student_profile_id=?`).bind(learner.studentProfileId).first<{version:number}>();
    expect(state?.version).toBeGreaterThanOrEqual(5);
    const wardSession=new PinoriaWardSessionService(db),session=await wardSession.open(context,{...evidence(),studentProfileId:learner.studentProfileId,centerId,createdByUserId:actorUserId});
    expect(new Set(session.candidates.map(item=>item.id))).toEqual(new Set([v1,v2,v3]));
    const selected=await wardSession.select(context,{...evidence(),candidateSetId:session.id,studentProfileId:learner.studentProfileId,centerId,variantId:v1,selectedByUserId:actorUserId});
    expect(selected.session).toMatchObject({status:"SELECTED",selectedVariantId:v1});
  });

});
