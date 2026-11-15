import {env} from "cloudflare:test";
import guardSql from "./fixtures/pap2014-starter-claim-depth.sql?raw";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {dispatchPinoriaItemTransport} from "../src/transport/ho/pinoria-item-transport";
import {executeBoAccessAsPrincipal,type BoAccessRequest} from "../src/transport/bo/bo-transport";
const db=env.DB,ctx=()=>createRequestContext("development");
const png=new Uint8Array([137,80,78,71,13,10,26,10]).buffer;
let founder:ReturnType<typeof principal>;
function principal(id:string){return{userId:id as never,staffMemberId:null,externalProvider:"local_password" as const,externalSubject:"local-password:"+id,email:"pap2014-starter-founder@pino.invalid"};}
beforeAll(async()=>{const boot=await ensureFounderBootstrap(db,ctx(),"pap2014-starter-founder@pino.invalid");await ensurePermissionRegistry(db,ctx());founder=principal(boot.founderUserId);});
async function ho(request:BoAccessRequest){const context={...ctx(),actor:{actorType:"user" as const,actorId:founder.userId,subject:founder.externalSubject,email:founder.email}};const r=await dispatchPinoriaItemTransport(env,context,new AccessService(db),founder,request);if(!r)throw Error("HO dispatch missing");expect(r.status,JSON.stringify(r.body)).toBe(request.path.endsWith("/publish")?200:201);return (r.body).data;}
describe("PAP-2014 full migrated local D1 Starter create",()=>{
 it("HO real published item SET -> Founder BO atomic Avatar with Starter, independent readback",async()=>{
  const at=new Date().toISOString(),center=createCanonicalId<"center">(),person=createCanonicalId<"person">(),student=createCanonicalId<"student_profile">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(center,"pap2014-"+center.slice(-12),"QA Starter Center",at,at).run();
  await db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(person,at,at).run();
  await db.prepare("INSERT INTO student_profiles(id,display_name,birth_precision,status,created_at,updated_at,version) VALUES(?,?,'UNKNOWN','ACTIVE',?,?,1)").bind(student,"QA Starter learner",at,at).run();
  await db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(student,person,at).run();
  await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE','pap2014-local',?)").bind(student,center,at).run();
  const ids:string[]=[];
  for(const slot of ["HAIR","FACE","OUTFIT"] as const){
   const asset=await ho({method:"POST",path:"pinoria/items/uploads",idempotencyKey:"pap2014-upload-"+slot,body:{fileName:slot+".png",mimeType:"image/png",bytes:png}});
   const item=await ho({method:"POST",path:"pinoria/items",idempotencyKey:"pap2014-member-"+slot,body:{key:"pap2014-"+slot.toLowerCase(),displayName:"QA "+slot,type:slot==="FACE"?"ACCESSORY":"WEARABLE",slot,asset,positionX:0,positionY:0,scale:1,rotationDegrees:null}}) as {id:string};
   await ho({method:"POST",path:"pinoria/items/"+item.id+"/publish",idempotencyKey:"pap2014-publish-"+slot,body:{expectedRevision:1}});ids.push(item.id);
  }
  const set=await ho({method:"POST",path:"pinoria/items",idempotencyKey:"pap2014-create-set",body:{type:"SET",key:"pap2014-starter",displayName:"QA Starter",description:"local",starterEligible:true,memberItemIds:ids}}) as {id:string};
  await ho({method:"POST",path:"pinoria/items/"+set.id+"/publish",idempotencyKey:"pap2014-publish-set",body:{expectedRevision:1}});
  const request:BoAccessRequest={method:"POST",path:"pinoria/avatars",resource:{centerId:center},idempotencyKey:"pap2014-create-avatar",body:{personId:person,nickname:"QA A",starter:{setItemId:set.id,expectedMembershipRevision:1}}};
  await db.prepare("DROP TRIGGER pinoria_self_starter_claim_guard").run();
  await db.prepare(guardSql).run();
  const call=(input:BoAccessRequest)=>executeBoAccessAsPrincipal(env,input,founder);
  const empty=()=>db.prepare("SELECT count(*) n FROM pinoria_selfs WHERE person_id=?").bind(person).first();
  expect(await call({...request,body:{personId:person,starter:{setItemId:set.id,expectedMembershipRevision:2}}})).toMatchObject({status:409});
  expect(await call({...request,resource:{centerId:createCanonicalId<"center">()}})).toMatchObject({status:404});
  expect(await empty()).toEqual({n:0});
  const r=await executeBoAccessAsPrincipal(env,request,founder);
  expect(r.status,JSON.stringify(r.body)).toBe(201);
  const receipt=(r.body as {data:{selfId:string}}).data;
  expect(receipt).toMatchObject({equipMode:"PERSONAL_SLOTS",starterOrigin:"CREATE_AVATAR",selfVersion:2,loadoutVersion:1});
  expect(await db.prepare("SELECT id,version FROM pinoria_selfs WHERE person_id=?").bind(person).first()).toMatchObject({id:receipt.selfId,version:2});
  expect(await db.prepare("SELECT count(*) n FROM pinoria_self_loadout_slots WHERE self_id=?").bind(receipt.selfId).first()).toEqual({n:3});
  const replay=await executeBoAccessAsPrincipal(env,request,founder);expect(replay).toMatchObject({status:201,body:r.body});
  expect(await call({...request,idempotencyKey:"pap2014-duplicate"})).toMatchObject({status:409});
  expect(await db.prepare("SELECT count(*) n FROM pinoria_self_starter_claims WHERE self_id=?").bind(receipt.selfId).first()).toEqual({n:1});
  expect(await db.prepare("SELECT count(*) n FROM pinoria_self_item_ownership WHERE self_id=? AND status='ACTIVE'").bind(receipt.selfId).first()).toEqual({n:3});
  const personB=createCanonicalId<"person">(),studentB=createCanonicalId<"student_profile">();
  await db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(personB,at,at).run();
  await db.prepare("INSERT INTO student_profiles(id,display_name,birth_precision,status,created_at,updated_at,version) VALUES(?,?,'UNKNOWN','ACTIVE',?,?,1)").bind(studentB,"QA Starter learner B",at,at).run();
  await db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(studentB,personB,at).run();
  await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE','pap2014-local-b',?)").bind(studentB,center,at).run();
  const plain=await call({method:"POST",path:"pinoria/avatars",resource:{centerId:center},body:{personId:personB,nickname:"QA B"}});expect(plain.status,JSON.stringify(plain.body)).toBe(201);
  const selfB=(plain.body as {data:{id:string}}).data.id;
  const late:BoAccessRequest={method:"POST",path:"pinoria/selfs/"+selfB+"/set/starter",resource:{centerId:center},idempotencyKey:"pap2014-late",body:{setItemId:set.id,expectedVersion:0,expectedSelfVersion:1,expectedMembershipRevision:1,expectedLoadoutVersion:0,reason:"QA late claim"}};
  const claimed=await call(late);expect(claimed.status,JSON.stringify(claimed.body)).toBe(200);
  expect(claimed.body).toMatchObject({data:{equipMode:"PERSONAL_SLOTS",starterOrigin:"LATE_CLAIM",selfVersion:2,loadoutVersion:1}});
  expect(await call(late)).toMatchObject({status:200,body:claimed.body});
  expect(await call({...late,idempotencyKey:"pap2014-late-duplicate",body:{...late.body as object,expectedVersion:1,expectedSelfVersion:2,expectedLoadoutVersion:1}})).toMatchObject({status:409});
  expect(await db.prepare("SELECT count(*) n FROM pinoria_self_starter_claims WHERE self_id=?").bind(selfB).first()).toEqual({n:1});
  expect(await db.prepare("SELECT count(*) n FROM pinoria_self_loadout_slots WHERE self_id=?").bind(selfB).first()).toEqual({n:3});
 });
});
