import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it,vi} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {createCanonicalId,parseCanonicalId} from "../src/platform/ids/canonical-id";
import {dispatchPinoriaItemTransport} from "../src/transport/ho/pinoria-item-transport";
import {bootstrapStarterAvatar,scheduleVisitAvatarBootstrap,runStaffAvatarBootstrapForAccessUser} from "../src/modules/pinoria/application/pinoria-avatar-bootstrap";
import {readAvatarReadinessAudit,runScheduledAvatarReadinessAudit} from "../src/modules/pinoria/application/pinoria-avatar-readiness-audit";
import {PinoriaSelfService} from "../src/modules/pinoria/application/pinoria-self-service";
import {executeBoAccessAsPrincipal,type BoAccessRequest} from "../src/transport/bo/bo-transport";

import {assignStaffCenter} from "./helpers/workforce-center-fixture";
const db=env.DB,at=()=>new Date().toISOString();
const png=new Uint8Array([137,80,78,71,13,10,26,10]).buffer;
let founder:Awaited<ReturnType<typeof ensureFounderBootstrap>>["founderUserId"];
const principal=()=>({userId:founder,staffMemberId:null,externalProvider:"local_password" as const,externalSubject:"local-password:"+founder,email:"pap3181@pino.invalid"});
const ctx=()=>({...createRequestContext("staging"),actor:{actorType:"user" as const,actorId:founder, subject:principal().externalSubject}});
beforeAll(async()=>{
  const boot=await ensureFounderBootstrap(db,createRequestContext("development"),"pap3181@pino.invalid");
  founder=boot.founderUserId;
  await ensurePermissionRegistry(db,createRequestContext("development"));
});
async function ho(request:BoAccessRequest){
  const r=await dispatchPinoriaItemTransport(env,{...ctx(),environment:"development"},new AccessService(db),principal(),request);
  if(!r)throw Error("HO dispatch missing");
  expect(r.status,JSON.stringify(r.body)).toBe(request.path.endsWith("/publish")?200:201);
  return r.body.data;
}
async function center(){
  const id=createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,"pap3181-"+id.slice(-12),"Synthetic Center",at(),at()).run();
  return id;
}
async function learner(c:Awaited<ReturnType<typeof center>>,gender:"MALE"|"FEMALE"|null){
  const person=createCanonicalId<"person">(),student=createCanonicalId<"student_profile">();
  const now=at();
  await db.batch([
    db.prepare("INSERT INTO persons(id,full_name,gender,created_at,updated_at,version) VALUES(?,?,?,?,?,1)").bind(person,"Synthetic",gender,now,now),
    db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").bind(student,now,now),
    db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(student,person,now),
    db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE','pap3181',?)").bind(student,c,now),
  ]);
  return {person,subject:{kind:"LEARNER" as const,id:student}};
}
async function set(key:string,label:string){
  const ids:string[]=[];
  for(const slot of ["HAIR","FACE","OUTFIT"] as const){
    const asset=await ho({method:"POST",path:"pinoria/items/uploads",idempotencyKey:key+"-upload-"+slot,body:{fileName:slot+".png",mimeType:"image/png",bytes:png}});
    const item=await ho({method:"POST",path:"pinoria/items",idempotencyKey:key+"-member-"+slot,body:{key:key+"-"+slot.toLowerCase(),displayName:label+" "+slot,type:slot==="FACE"?"ACCESSORY":"WEARABLE",slot,asset,positionX:0,positionY:0,scale:1,rotationDegrees:null}}) as {id:string};
    await ho({method:"POST",path:"pinoria/items/"+item.id+"/publish",idempotencyKey:key+"-publish-"+slot,body:{expectedRevision:1}});
    ids.push(item.id);
  }
  const s=await ho({method:"POST",path:"pinoria/items",idempotencyKey:key+"-create-set",body:{type:"SET",key,displayName:label,description:"Local synthetic",starterEligible:true,memberItemIds:ids}}) as {id:string};
  await ho({method:"POST",path:"pinoria/items/"+s.id+"/publish",idempotencyKey:key+"-publish-set",body:{expectedRevision:1}});
  return {id:s.id,ids};
}
async function verify(person:string,starter:string){
  const self=await db.prepare("SELECT id,version FROM pinoria_selfs WHERE person_id=?").bind(person).first<{id:string;version:number}>();
  expect(self?.version).toBe(2);
  expect(await db.prepare("SELECT count(*) n FROM pinoria_self_loadout_slots WHERE self_id=?").bind(self!.id).first()).toEqual({n:3});
  expect(await db.prepare("SELECT count(*) n FROM pinoria_self_item_ownership WHERE self_id=? AND status='ACTIVE'").bind(self!.id).first()).toEqual({n:3});
  expect(await db.prepare("SELECT json_extract(result_json,'$.starterSetItemId') id FROM pinoria_self_set_command_receipts WHERE self_id=? AND command_scope='STARTER_SET'").bind(self!.id).first()).toEqual({id:starter});
  return self!.id;
}
describe("PAP-3181 automatic Avatar bootstrap",()=>{
 it("creates and equips both defaults, preserves prior choices, supports retries and does not cross Center",async()=>{
  const a=await center(),b=await center();
  const m=await learner(a,"MALE"),f=await learner(b,"FEMALE"),unknown=await learner(a,null);
  expect(await bootstrapStarterAvatar(db,ctx(),m.subject,b)).toBe("INELIGIBLE");
  expect(await bootstrapStarterAvatar(db,ctx(),m.subject,a)).toBe("CATALOG_REQUIRED");
  expect(await bootstrapStarterAvatar(db,{...ctx(),environment:"production"},m.subject,a)).toBe("DISABLED");
  const male=await set("starter-v001-khoi-dau-pinoria","Male"),female=await set("starter-v001-basic-nu","Female");
  expect(await bootstrapStarterAvatar(db,ctx(),m.subject,a)).toBe("READY");
  const mid=await verify(m.person,male.id);
  expect(await bootstrapStarterAvatar(db,ctx(),m.subject,a)).toBe("PRESERVED");
  expect(await verify(m.person,male.id)).toBe(mid);
  // Existing blank Self must use the late-claim transaction.
  await new PinoriaSelfService(db).ensureForPerson(ctx(),f.person);
  expect(await bootstrapStarterAvatar(db,ctx(),f.subject,b)).toBe("READY");
  await verify(f.person,female.id);
  expect(await bootstrapStarterAvatar(db,ctx(),unknown.subject,a)).toBe("GENDER_REQUIRED");
  expect(await db.prepare("SELECT count(*) n FROM pinoria_selfs WHERE person_id=?").bind(unknown.person).first()).toEqual({n:1});
  const gap=await readAvatarReadinessAudit(db,at());
  expect(gap).toEqual(expect.arrayContaining([expect.objectContaining({center_id:a,role:"LEARNER",readiness:"GENDER_REQUIRED",count:1}),expect.objectContaining({center_id:b,role:"LEARNER",readiness:"READY",count:1})]));
  const raced=await learner(a,"MALE");
  const outcomes=await Promise.all([bootstrapStarterAvatar(db,ctx(),raced.subject,a),bootstrapStarterAvatar(db,ctx(),raced.subject,a)]);
  expect(outcomes).toContain("READY");
  await verify(raced.person,male.id);
  const count=await db.prepare("SELECT count(*) n FROM pinoria_selfs WHERE person_id=?").bind(raced.person).first();
  expect(count).toEqual({n:1});
  // A fabricated arrival cannot trigger a grant; the scheduler checks the persisted visit.
  const missing=await learner(a,"FEMALE"),tasks:Promise<void>[]=[];
  scheduleVisitAvatarBootstrap(db,ctx(),createCanonicalId<"student_visit">(),a,t=>tasks.push(t));
  await Promise.all(tasks);
  expect(await db.prepare("SELECT count(*) n FROM pinoria_selfs WHERE person_id=?").bind(missing.person).first()).toEqual({n:0});
  const visit=createCanonicalId<"student_visit">();
  await db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,recorded_by_user_id,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,1)").bind(visit,missing.subject.id,a,at(),founder,at(),at()).run();
  scheduleVisitAvatarBootstrap(db,ctx(),visit,b,t=>tasks.push(t));
  await Promise.all(tasks);
  expect(await db.prepare("SELECT count(*) n FROM pinoria_selfs WHERE person_id=?").bind(missing.person).first()).toEqual({n:0});
  scheduleVisitAvatarBootstrap(db,ctx(),visit,a,t=>tasks.push(t));
  await Promise.all(tasks);
  await verify(missing.person,female.id);
  const staffId=createCanonicalId<"staff_member">(),staffPerson=createCanonicalId<"person">();
  await db.batch([
    db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(staffId,"Synthetic Staff",at(),at()),
    db.prepare("INSERT INTO persons(id,full_name,gender,created_at,updated_at,version) VALUES(?,?,'FEMALE',?,?,1)").bind(staffPerson,"Synthetic Staff",at(),at()),
    db.prepare("INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'STAFF_PINORIA_PROVISIONING',?)").bind(staffId,staffPerson,at()),
  ]);
  expect(await bootstrapStarterAvatar(db,ctx(),{kind:"STAFF",id:staffId},b)).toBe("INELIGIBLE");
  const assignment=await assignStaffCenter(db,staffId,b);
  await runStaffAvatarBootstrapForAccessUser(db,ctx(),parseCanonicalId<"access_user">(assignment.userId),b);
  await verify(staffPerson,female.id);
  const intake=await executeBoAccessAsPrincipal({...env,APP_ENV:"staging"},{method:"POST",path:"student-intakes/center",resource:{centerId:b},idempotencyKey:"pap3181-center-intake",body:{displayName:"Synthetic Intake",gender:"MALE",birthYear:2018,birthMonth:null,birthDay:null,birthPrecision:"YEAR_ONLY",relationshipType:"PARENT",guardianDisplayName:"Synthetic Guardian",contactType:"EMAIL",contactValue:"pap3181-intake@example.test"}},principal());
  expect(intake.status,JSON.stringify(intake.body)).toBe(201);
  const created=(intake.body as {data:{studentProfileId:string;parentUserId:string}}).data;
  const newPerson=await db.prepare("SELECT person_id FROM person_student_profile_links WHERE student_profile_id=?").bind(created.studentProfileId).first<{person_id:string}>();
  expect(newPerson).not.toBeNull();
  await verify(newPerson!.person_id,male.id);
  const parentSelf=await db.prepare("SELECT count(*) n FROM person_parent_user_links l JOIN pinoria_selfs s ON s.person_id=l.person_id WHERE l.parent_user_id=?").bind(created.parentUserId).first();
  expect(parentSelf).toEqual({n:0});
  const log=vi.spyOn(console,"info").mockImplementation(()=>{});
  await runScheduledAvatarReadinessAudit("*/15 * * * *",{DB:db,APP_ENV:"staging"},Date.parse("2026-12-31T01:00:00Z"));
  expect(log).toHaveBeenCalledWith("PINORIA_AVATAR_READINESS_DAILY",expect.any(String));
  log.mockRestore();
 },60000);
});
