import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {StaffPinoriaIdentityService} from "../src/app/staff-pinoria-identity-service";
import {PersonIdentityService} from "../src/modules/identity/application/person-identity-service";
import {PinoriaHouseService} from "../src/modules/pinoria/application/pinoria-house-service";
import {PinoriaOnboardingService} from "../src/modules/pinoria/application/pinoria-onboarding-service";
import {PinoriaPresenceService} from "../src/modules/pinoria/application/pinoria-presence-service";
import {createCanonicalId,parseCanonicalId} from "../src/platform/ids/canonical-id";

const db=env.DB;
const at="2026-10-01T13:10:00.000Z";
const clock=()=>new Date(at);
const actorUserId=createCanonicalId<"access_user">();
const centerId=createCanonicalId<"center">();
const context={...createRequestContext("development"),actor:{actorType:"user" as const,actorId:actorUserId,subject:"onboarding-test",email:"onboarding@test.invalid"}};
let sequence=1;

function evidence(){return{idempotencyKeyHash:(sequence++).toString(16).padStart(64,"0"),requestFingerprint:(sequence++).toString(16).padStart(64,"0")};}
function wearable(slot:string,key:string){
  const itemId=createCanonicalId<"pinoria_wearable_item">(),variantId=createCanonicalId<"pinoria_wearable_variant">();
  return{itemId,variantId,statements:[
    db.prepare(`INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,slot,rarity,set_id,status,created_at,updated_at,version) VALUES(?,?,?,?,? ,NULL,'ACTIVE',?,?,1)`).bind(itemId,key,key,slot,"COMMON",at,at),
    db.prepare(`INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json,render_mode,asset_key,poster_asset_key,render_metadata_json) VALUES(?,?,?,?,'ACTIVE',?,?,'{}','LAYER',?,NULL,'{}')`).bind(variantId,itemId,`${key}-v1`,`${key} v1`,at,at,`pinoria/onboarding/${key}.png`),
  ]};
}

beforeAll(async()=>{
  await db.batch([
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(actorUserId,at,at),
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'onboarding-center','Onboarding Center','Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId,at,at),
  ]);
});

async function starterSet(label:string,webmAssetKey:string|null=null){
  const hair=wearable("HEAD/HAIR",`${label}-hair`),face=wearable("FACE",`${label}-face`),outfit=wearable("OUTFIT",`${label}-outfit`);
  await db.batch([...hair.statements,...face.statements,...outfit.statements]);
  const setId=createCanonicalId<"pinoria_ward_set">();
  await db.batch([
    db.prepare(`INSERT INTO pinoria_ward_sets(id,set_key,display_name,webm_asset_key,status,created_at,updated_at,version) VALUES(?,?,?,?, 'DRAFT',?,?,1)`).bind(setId,`starter-${label}`,`Starter ${label}`,webmAssetKey,at,at),
    db.prepare(`INSERT INTO pinoria_ward_set_members(set_id,variant_id,sort_order,created_at) VALUES(?,?,0,?)`).bind(setId,hair.variantId,at),
    db.prepare(`INSERT INTO pinoria_ward_set_members(set_id,variant_id,sort_order,created_at) VALUES(?,?,1,?)`).bind(setId,face.variantId,at),
    db.prepare(`INSERT INTO pinoria_ward_set_members(set_id,variant_id,sort_order,created_at) VALUES(?,?,2,?)`).bind(setId,outfit.variantId,at),
  ]);
  await db.prepare(`UPDATE pinoria_ward_sets SET status='ACTIVE',updated_at=?,version=version+1 WHERE id=? AND version=1`).bind(at,setId).run();
  return{setId,setVersion:2,hair:hair.variantId,face:face.variantId,outfit:outfit.variantId};
}

async function studentPresence(name:string){
  const studentProfileId=createCanonicalId<"student_profile">();
  await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(studentProfileId,name,at,at).run();
  await db.prepare(`INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE','PAP-1249-starter-test',?,?,1)`).bind(studentProfileId,centerId,at,actorUserId).run();
  const checked=await new PinoriaHouseService(db,clock).checkIn(context,{...evidence(),studentProfileId,centerId,presetId:null,checkedInAt:at,actorUserId});
  expect(checked.character).toBeNull();
  const person=await new PersonIdentityService(db,clock).personForStudent(studentProfileId);if(!person)throw new Error("missing student Person");
  const self=await db.prepare(`SELECT id FROM pinoria_selfs WHERE person_id=?`).bind(person.id).first<{id:string}>();if(!self)throw new Error("missing student Pinoria Self");
  return{studentProfileId,pinoriaSelfId:parseCanonicalId<"pinoria_self">(self.id)};
}

async function staffPresence(name:string){
  const staffMemberId=createCanonicalId<"staff_member">();
  await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(staffMemberId,name,`${staffMemberId.slice(-8)}@pino.invalid`,at,at).run();
  const identity=await new StaffPinoriaIdentityService(db,clock).resolveOrCreate(context,staffMemberId);
  const sessionId=createCanonicalId<"timekeeping_session">();
  await db.prepare(`INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at) VALUES(?,?,?,NULL,'2026-10-01','OPEN',?,NULL,NULL,?,?)`).bind(sessionId,staffMemberId,centerId,at,at,at).run();
  return{staffMemberId,pinoriaSelfId:identity.pinoriaSelfId,sessionId};
}

describe("PNR-ONB Starter Onboarding Ceremony",()=>{
  it("materializes the first Student Character from an ACTIVE Starter Set without requiring WEBM",async()=>{
    const subject=await studentPresence("Starter Student"),set=await starterSet("student",null),service=new PinoriaOnboardingService(db,clock);
    const binding=await service.setStarterBinding(context,{setId:set.setId,enabled:true,updatedByUserId:actorUserId});
    expect(binding.starter).toMatchObject({id:set.setId,webmAssetKey:null,slots:{"HEAD/HAIR":set.hair,FACE:set.face,OUTFIT:set.outfit}});

    const grant=await service.grant(context,{pinoriaSelfId:subject.pinoriaSelfId,grantedByUserId:actorUserId});
    expect(grant).toMatchObject({attempt:1,status:"AVAILABLE",reason:"INITIAL"});
    expect(await service.eligible(centerId)).toEqual(expect.arrayContaining([expect.objectContaining({pinoriaSelfId:subject.pinoriaSelfId,recipientType:"STUDENT",displayName:"Starter Student"})]));

    const opened=await service.open(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,centerId,openedByUserId:actorUserId});
    const selected=await service.selectSet({...evidence(),sessionId:opened.id,setId:set.setId,expectedVersion:opened.version});
    expect(selected.selectedSet).toMatchObject({id:set.setId,version:set.setVersion});
    const command=evidence(),committed=await service.commit(context,{...command,sessionId:opened.id,expectedVersion:selected.version,committedByUserId:actorUserId});
    expect(await service.commit(context,{...command,sessionId:opened.id,expectedVersion:selected.version,committedByUserId:actorUserId})).toEqual(committed);
    expect(committed).toMatchObject({setId:set.setId,setVersion:set.setVersion,version:1,slots:{"HEAD/HAIR":set.hair,FACE:set.face,OUTFIT:set.outfit}});

    const character=await db.prepare(`SELECT student_profile_id,pinoria_self_id,source_preset_id FROM pinoria_characters WHERE id=?`).bind(committed.characterId).first<{student_profile_id:string|null;pinoria_self_id:string|null;source_preset_id:string|null}>();
    expect(character).toEqual({student_profile_id:subject.studentProfileId,pinoria_self_id:subject.pinoriaSelfId,source_preset_id:null});
    expect((await db.prepare(`SELECT COUNT(*) count FROM pinoria_self_wearable_variant_grants WHERE pinoria_self_id=?`).bind(subject.pinoriaSelfId).first<{count:number}>())?.count).toBe(3);
    expect((await db.prepare(`SELECT COUNT(*) count FROM pinoria_manual_wearable_variant_grants WHERE student_profile_id=?`).bind(subject.studentProfileId).first<{count:number}>())?.count).toBe(3);
    expect(await service.grantStatus(subject.pinoriaSelfId)).toMatchObject({characterId:committed.characterId,available:null,history:[expect.objectContaining({status:"CONSUMED"})]});

    const presentation=await db.prepare(`SELECT event_kind,pinoria_self_id,student_profile_id,payload_json FROM pinoria_tv_presentation_events WHERE id=?`).bind(committed.presentationId).first<{event_kind:string;pinoria_self_id:string|null;student_profile_id:string|null;payload_json:string}>();
    expect(presentation).toMatchObject({event_kind:"ONBOARDING_CEREMONY",pinoria_self_id:subject.pinoriaSelfId,student_profile_id:subject.studentProfileId});
    expect(JSON.parse(presentation!.payload_json)).toMatchObject({kind:"ONBOARDING_CEREMONY",projection:{characterId:committed.characterId,setId:set.setId,setVersion:set.setVersion,webmAssetKey:null}});

    const actor=(await new PinoriaPresenceService(db).snapshot(centerId)).actors.find(item=>item.pinoriaSelfId===subject.pinoriaSelfId);
    expect(actor).toMatchObject({characterId:committed.characterId,loadout:{version:1,slots:{"HEAD/HAIR":set.hair,FACE:set.face,OUTFIT:set.outfit}}});
  });

  it("supports a Staff-only Pinoria Self and consumes the ceremony grant exactly once",async()=>{
    const subject=await staffPresence("Starter Staff"),set=await starterSet("staff","pinoria/ward/sets/staff.webm"),service=new PinoriaOnboardingService(db,clock);
    await service.setStarterBinding(context,{setId:set.setId,enabled:true,updatedByUserId:actorUserId});
    const grant=await service.grant(context,{pinoriaSelfId:subject.pinoriaSelfId,grantedByUserId:actorUserId});
    expect(grant.reason).toBe("INITIAL");
    expect(await service.eligible(centerId)).toEqual(expect.arrayContaining([expect.objectContaining({pinoriaSelfId:subject.pinoriaSelfId,recipientType:"STAFF",displayName:"Starter Staff"})]));

    const opened=await service.open(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,centerId,openedByUserId:actorUserId});
    const selected=await service.selectSet({...evidence(),sessionId:opened.id,setId:set.setId,expectedVersion:opened.version});
    const committed=await service.commit(context,{...evidence(),sessionId:opened.id,expectedVersion:selected.version,committedByUserId:actorUserId});

    expect(await db.prepare(`SELECT student_profile_id,pinoria_self_id,source_preset_id FROM pinoria_characters WHERE id=?`).bind(committed.characterId).first()).toMatchObject({student_profile_id:null,pinoria_self_id:subject.pinoriaSelfId,source_preset_id:null});
    expect(await db.prepare(`SELECT student_profile_id,pinoria_self_id,version FROM pinoria_character_loadouts WHERE character_id=?`).bind(committed.characterId).first()).toMatchObject({student_profile_id:null,pinoria_self_id:subject.pinoriaSelfId,version:1});
    expect((await db.prepare(`SELECT COUNT(*) count FROM pinoria_manual_wearable_variant_grants g JOIN pinoria_characters c ON c.student_profile_id=g.student_profile_id WHERE c.id=?`).bind(committed.characterId).first<{count:number}>())?.count).toBe(0);
    await expect(service.open(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,centerId,openedByUserId:actorUserId})).rejects.toMatchObject({details:{reason:"PINORIA_ONBOARDING_GRANT_UNAVAILABLE"}});
  });

  it("pins exact Set version and only reruns after an explicit new BO grant",async()=>{
    const subject=await studentPresence("Rerun Student"),set=await starterSet("rerun",null),service=new PinoriaOnboardingService(db,clock);
    await service.setStarterBinding(context,{setId:set.setId,enabled:true,updatedByUserId:actorUserId});
    await service.grant(context,{pinoriaSelfId:subject.pinoriaSelfId,grantedByUserId:actorUserId});
    const first=await service.open(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,centerId,openedByUserId:actorUserId});
    const firstSelected=await service.selectSet({...evidence(),sessionId:first.id,setId:set.setId,expectedVersion:first.version});
    await db.prepare(`UPDATE pinoria_ward_sets SET display_name='Starter rerun v2',updated_at=?,version=version+1 WHERE id=?`).bind(at,set.setId).run();
    await expect(service.commit(context,{...evidence(),sessionId:first.id,expectedVersion:firstSelected.version,committedByUserId:actorUserId})).rejects.toMatchObject({details:{reason:"PINORIA_ONBOARDING_STALE"}});

    const refreshed=await service.session(first.id);
    const reselected=await service.selectSet({...evidence(),sessionId:first.id,setId:set.setId,expectedVersion:refreshed.version});
    const committed=await service.commit(context,{...evidence(),sessionId:first.id,expectedVersion:reselected.version,committedByUserId:actorUserId});
    expect(committed.setVersion).toBe(set.setVersion+1);

    const rerunGrant=await service.grant(context,{pinoriaSelfId:subject.pinoriaSelfId,grantedByUserId:actorUserId});
    expect(rerunGrant).toMatchObject({attempt:2,status:"AVAILABLE",reason:"MANUAL_RERUN"});
    const second=await service.open(context,{...evidence(),pinoriaSelfId:subject.pinoriaSelfId,centerId,openedByUserId:actorUserId});
    const secondSelected=await service.selectSet({...evidence(),sessionId:second.id,setId:set.setId,expectedVersion:second.version});
    const secondCommit=await service.commit(context,{...evidence(),sessionId:second.id,expectedVersion:secondSelected.version,committedByUserId:actorUserId});
    expect(secondCommit.characterId).toBe(committed.characterId);
    expect(secondCommit.version).toBe(2);
    expect((await service.grantStatus(subject.pinoriaSelfId)).history.map(item=>item.status)).toEqual(["CONSUMED","CONSUMED"]);
  });
});
