/** PAP-2468 disposable local Pinoria fixture recipe, not a live operator or G4. */
import {env} from "cloudflare:test";
import {it,expect} from "vitest";
import {createRequestContext} from "../../src/app/request-context";
import {AccessService} from "../../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../../src/modules/access-control/application/permission-registry-sync";
import {createCanonicalId} from "../../src/platform/ids/canonical-id";
import {dispatchPinoriaItemTransport} from "../../src/transport/ho/pinoria-item-transport";
import {executeBoAccessAsPrincipal,type BoAccessRequest} from "../../src/transport/bo/bo-transport";
import {commandReplayEvidence} from "../../src/transport/command-replay-evidence";
import fixtureAssets from "./pap2468-avatar-assets.json";

it("creates a complete synthetic Starter catalog and resumes a committed Avatar from its original receipt without dispatching again",async()=>{
 const db=env.DB,jdb=(env as typeof env&{MIGRATION_REHEARSAL_DB:D1Database}).MIGRATION_REHEARSAL_DB;
 if(env.APP_ENV!=="development"||String(env.MEMBER_MEDIA_BUCKET_IDENTITY)!=="pino-member-media-test"||!jdb||jdb===db)throw Error("LOCAL_RECIPE_ONLY");
 const base=()=>createRequestContext("development");
 const boot=await ensureFounderBootstrap(db,base(),"pap2468-avatar-recipe@pino.invalid");
 await ensurePermissionRegistry(db,base());
 const founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password" as const,externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail};
 const context=()=>({...base(),actor:{actorType:"user" as const,actorId:founder.userId,subject:founder.externalSubject,email:founder.email}});
 const center=createCanonicalId<"center">(),person=createCanonicalId<"person">(),student=createCanonicalId<"student_profile">(),at=new Date().toISOString();
 // Only disposable prerequisite seed. Every catalog/avatar mutation below is canonical.
 await db.batch([
  db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(center,"pap2468-"+center.slice(-12),"QA Avatar",at,at),
  db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(person,at,at),
  db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").bind(student,at,at),
  db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(student,person,at),
  db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE','pap2468-local-avatar',?)").bind(student,center,at)
 ]);
 const ho=async(req:BoAccessRequest)=>{
  const r=await dispatchPinoriaItemTransport(env,context(),new AccessService(db),founder,req);
  if(!r)throw Error("LOCAL_HO_ROUTE_MISSING");
  expect(r.status,JSON.stringify(r.body)).toBe(req.path.endsWith("/publish")?200:201);
  return r.body.data;
 };
 const ids:string[]=[];
 for(const slot of ["HAIR","FACE","OUTFIT"] as const){
  const fixture=fixtureAssets.assets[slot];
  const png=Uint8Array.from(atob(fixture.base64),v=>v.charCodeAt(0)).buffer;
  const asset=await ho({method:"POST",path:"pinoria/items/uploads",idempotencyKey:"pap2468-avatar-upload-"+slot,body:{fileName:slot+".png",mimeType:"image/png",bytes:png}});
  const item=await ho({method:"POST",path:"pinoria/items",idempotencyKey:"pap2468-avatar-item-"+slot,body:{key:"pap2468-avatar-"+slot.toLowerCase(),displayName:"QA "+slot,type:slot==="FACE"?"ACCESSORY":"WEARABLE",slot,asset,positionX:0,positionY:0,scale:1,rotationDegrees:null}}) as {id:string};
  await ho({method:"POST",path:"pinoria/items/"+item.id+"/publish",idempotencyKey:"pap2468-avatar-publish-"+slot,body:{expectedRevision:1}});
  const row=await db.prepare("SELECT status,asset_key,asset_sha256,asset_byte_size FROM pinoria_items WHERE id=?").bind(item.id).first<{status:string;asset_key:string;asset_sha256:string;asset_byte_size:number}>();
  expect(row?.status).toBe("PUBLISHED");
  const obj=await env.MEDIA.get(row!.asset_key);expect(obj).not.toBeNull();
  const bytes=await obj!.arrayBuffer();
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
  expect(digest).toBe(row!.asset_sha256);expect(bytes.byteLength).toBe(row!.asset_byte_size);expect(digest).toBe(fixture.sha256);expect(bytes.byteLength).toBe(fixture.byteSize);
  ids.push(item.id);
 }
 const set=await ho({method:"POST",path:"pinoria/items",idempotencyKey:"pap2468-avatar-set",body:{type:"SET",key:"pap2468-avatar-starter",displayName:"QA Avatar Starter",description:"isolated synthetic recipe",starterEligible:true,memberItemIds:ids}}) as {id:string};
 await ho({method:"POST",path:"pinoria/items/"+set.id+"/publish",idempotencyKey:"pap2468-avatar-set-publish",body:{expectedRevision:1}});
 const nickname="QA A1 local",key="pap2468-avatar-create-once",body={personId:person,nickname,starter:{setItemId:set.id,expectedMembershipRevision:1}};
 const request:BoAccessRequest={method:"POST",path:"pinoria/avatars",resource:{centerId:center},idempotencyKey:key,body};
 const evidence=await commandReplayEvidence({method:"POST",path:"pinoria/avatars",idempotencyKey:key,body:{...body,centerId:center}});
 const identity=JSON.stringify({actor:founder.userId,center,person,setId:set.id,memberRevision:1,...evidence});
 await jdb.prepare("CREATE TABLE avatar_recipe_intent (id TEXT PRIMARY KEY, identity TEXT NOT NULL, self_id TEXT)").run();
 let calls=0;
 const step=async()=>{
  const claimed=await jdb.prepare("INSERT INTO avatar_recipe_intent(id,identity) VALUES('one',?) ON CONFLICT(id) DO NOTHING").bind(identity).run();
  const existing=await jdb.prepare("SELECT identity,self_id FROM avatar_recipe_intent WHERE id='one'").first<{identity:string;self_id:string|null}>();
  if(existing?.identity!==identity)throw Error("INTENT_CONFLICT");
  const rows=(await db.prepare("SELECT r.actor_user_id,r.center_id,r.request_fingerprint,r.result_json,s.id,s.person_id,s.status,s.version FROM pinoria_self_set_command_receipts r JOIN pinoria_selfs s ON s.id=r.self_id WHERE r.command_scope='STARTER_SET' AND r.idempotency_key_hash=? LIMIT 2").bind(evidence.idempotencyKeyHash).all<{actor_user_id:string;center_id:string;request_fingerprint:string;result_json:string;id:string;person_id:string;status:string;version:number}>()).results;
  if(!rows.length){
   if(claimed.meta.changes!==1)return "WAIT_READBACK";
   calls++;const response=await executeBoAccessAsPrincipal(env,request,founder);
   expect(response.status,JSON.stringify(response.body)).toBe(201);
   // Deliberately discard successful response, including returned Self ID.
   return "WAIT_READBACK";
  }
  const r=rows[0]!;
  if(rows.length!==1||r.actor_user_id!==founder.userId||r.center_id!==center||r.person_id!==person||r.request_fingerprint!==evidence.requestFingerprint||r.status!=="ACTIVE"||r.version!==2)throw Error("DOMAIN_RECEIPT_CONFLICT");
  expect(JSON.parse(r.result_json) as unknown).toMatchObject({selfId:r.id,starterSetItemId:set.id,starterMembershipRevision:1,starterOrigin:"CREATE_AVATAR",selfVersion:2,loadoutVersion:1,equipMode:"PERSONAL_SLOTS"});
  expect(await db.prepare("SELECT count(*) n FROM pinoria_self_starter_claims WHERE self_id=?").bind(r.id).first()).toEqual({n:1});
  expect(await db.prepare("SELECT count(*) n FROM pinoria_self_item_ownership WHERE self_id=? AND status='ACTIVE'").bind(r.id).first()).toEqual({n:3});
  const slots=(await db.prepare("SELECT item_id FROM pinoria_self_loadout_slots WHERE self_id=? ORDER BY item_id").bind(r.id).all<{item_id:string}>()).results.map(x=>x.item_id);
  expect(slots).toEqual([...ids].sort());
  expect(await db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='PINORIA_SELF_CREATED_BY_BO' AND actor_id=? AND outcome='succeeded'").bind(r.id,founder.userId).first()).toEqual({n:1});
  await jdb.prepare("UPDATE avatar_recipe_intent SET self_id=? WHERE id='one' AND identity=?").bind(r.id,identity).run();
  return "COMMITTED";
 };
 expect(await step()).toBe("WAIT_READBACK");expect(await step()).toBe("COMMITTED");expect(calls).toBe(1);
 console.log("PAP2468_LOCAL_AVATAR_RECIPE_PASS: 3 published PNGs verified R2 bytes, complete Starter, atomic Self+3 owned+3 slots, original receipt resume, one dispatch");
},120000);
