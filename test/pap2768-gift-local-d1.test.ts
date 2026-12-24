/** PAP-2768: real populated D1 rehearsal; test bindings only. */
import {applyD1Migrations,env} from "cloudflare:test";
import type {D1Migration} from "@cloudflare/vitest-pool-workers";
import {expect,it} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createRequestContext,type RequestContext} from "../src/app/request-context";
import {executeTosLearningAsPrincipal} from "../src/transport/tos/tos-transport";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {PERMISSION_REGISTRY} from "../src/modules/access-control/domain/permission-registry";
import {PinoriaSelfLoadoutService,type ItemIdsBySlot} from "../src/modules/pinoria/application/pinoria-self-loadout-service";
import {createStudentHouseGiftRuntime} from "../src/modules/pinoria/application/pinoria-student-house-gift-runtime";
import {STUDENT_HOUSE_GIFT_PERMISSION} from "../src/modules/pinoria/application/pinoria-student-house-gift-store";
import {STUDENT_HOUSE_GIFT_STATION_PATH} from "../src/transport/tos/tos-student-house-gift";
import {GIFT_TV_WEARING_PATH,GIFT_TV_MEDIA_PATH} from "../src/transport/tos/tos-student-house-gift-tv";

it("MIG-0222 populated actual local D1: mounted Station ACL, waitUntil, atomic Gift, TV wearing and replay",async()=>{
 const e=env as typeof env&{TEST_MIGRATIONS:D1Migration[];MIGRATION_REHEARSAL_DB:D1Database};
 const db=e.MIGRATION_REHEARSAL_DB,index=e.TEST_MIGRATIONS.findIndex(m=>m.name==="0222_pinoria_student_house_gift.sql");
 expect(index).toBeGreaterThan(0);expect(e.TEST_MIGRATIONS[index-1]?.name).toBe("0221_workforce_staff_current_bank_profile.sql");
 await applyD1Migrations(db,e.TEST_MIGRATIONS.slice(0,index));
 const at="2026-12-01T08:00:00.000Z",staffId=createCanonicalId<"staff_member">(),actorId=createCanonicalId<"access_user">(),centerId=createCanonicalId<"center">(),otherCenter=createCanonicalId<"center">(),person=createCanonicalId<"person">(),student=createCanonicalId<"student_profile">(),visitId=createCanonicalId<"student_visit">(),selfId=createCanonicalId<"pinoria_self">(),role=createCanonicalId<"access_role">(),assignment=createCanonicalId();
 const ctx:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId,subject:"synthetic-gift"}};
 const principal={userId:actorId,staffMemberId:staffId,externalProvider:"local_password",externalSubject:"synthetic-gift",email:"gift-qa@example.invalid"} as const;
 const items=[{id:createCanonicalId<"pinoria_item">(),slot:"HAIR"},{id:createCanonicalId<"pinoria_item">(),slot:"FACE"},{id:createCanonicalId<"pinoria_item">(),slot:"OUTFIT"},{id:createCanonicalId<"pinoria_item">(),slot:"BACK"},{id:createCanonicalId<"pinoria_item">(),slot:"BACK"}] as const;
 const gift=items[4],oldBack=items[3];
 const image=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="),c=>c.charCodeAt(0));
 const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",image)),v=>v.toString(16).padStart(2,"0")).join("");
 const key=(id:string)=>"pinoria/item/uploads/pap2768-local-"+id+".png";
 await db.batch([
  db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Synthetic Gift Staff','active',?,?)").bind(staffId,at,at),
  db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(actorId,staffId,at,at),
  ...[centerId,otherCenter].map(c=>db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'Synthetic QA','Asia/Ho_Chi_Minh','active',?,?)").bind(c,c,at,at)),
  db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'qa_gift_local','Synthetic Gift','custom','active',?,?)").bind(role,at,at),
  db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,'CENTER',?,?,'active',?)").bind(assignment,actorId,role,centerId,"2020-01-01T00:00:00.000Z",at),
  db.prepare("INSERT INTO persons(id,full_name,created_at,updated_at,version) VALUES(?,'Synthetic Learner',?,?,1)").bind(person,at,at),
  db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").bind(student,at,at),
  db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(student,person,at),
  db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(student,centerId,student,at,actorId),
  db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,recorded_by_user_id,check_in_reason,created_at,updated_at,version) VALUES(?,?,?,?,?,'Synthetic Gift arrival',?,?,1)").bind(visitId,student,centerId,at,actorId,at,at),
  db.prepare("INSERT INTO pinoria_selfs(id,person_id,created_at,updated_at) VALUES(?,?,?,?)").bind(selfId,person,at,at),
  ...items.map((item,i)=>db.prepare("INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,asset_sha256,position_x,position_y,scale,revision,created_by_user_id,created_at,updated_at,published_at) VALUES(?,?,?,'WEARABLE',?,'PUBLISHED',?,'image/png',?,?,0.2,0.3,1,1,?,?,?,?)").bind(item.id,"qa-gift-"+item.id,"Synthetic item "+i,item.slot,key(item.id),image.byteLength,sha,actorId,at,at,at)),
  ...items.slice(0,4).map(item=>db.prepare("INSERT INTO pinoria_self_item_ownership(self_id,item_id,status,revision,provenance,last_actor_user_id,last_reason,first_granted_at,updated_at) VALUES(?,?,'ACTIVE',1,'BO_MANUAL',?,'Synthetic local fixture',?,?)").bind(selfId,item.id,actorId,at,at)),
  db.prepare("UPDATE pinoria_items SET check_in_item=1 WHERE id=?").bind(gift.id),
  db.prepare("INSERT INTO pinoria_tv_logical_visibility(policy_ref,display_name,visibility_scope,assigned_center_ids_json,revision,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES('tvp1-default','Synthetic House','CENTER',?,1,?,?,?,?)").bind(JSON.stringify([centerId]),at,at,actorId,actorId),
 ]);
 await ensurePermissionRegistry(db,createRequestContext("development"));
 const definition=PERMISSION_REGISTRY.find(p=>p.key===STUDENT_HOUSE_GIFT_PERMISSION);
 expect(definition).toMatchObject({domain:"pinoria",accessKind:"mutation",surfaceApplicability:"TOS",allowedScopes:["CENTER"],contextualPolicy:null});
 for(const perm of ["pinoria.tv.published.view","pinoria.tv.dressing.view"])await db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key=?").bind(role,at,perm).run();
 const selections:ItemIdsBySlot={HAIR:items[0].id,FACE:items[1].id,OUTFIT:items[2].id,BACK:oldBack.id,AURA_BACK:null,AURA_GROUND:null,HEADWEAR:null,PATH_MARK:null};
 const loadout=new PinoriaSelfLoadoutService(db);
 await loadout.save({context:ctx,actorId,centerId,selfId,expectedVersion:0,itemIdsBySlot:selections,reason:"Synthetic starting Wearing",evidence:{idempotencyKeyHash:"1".repeat(64),requestFingerprint:"2".repeat(64)}});
 for(const item of items)await env.MEDIA.put(key(item.id),image,{httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-ITEM/V1",contentSha256:sha}});
 const protectedTables=["student_visits","pinoria_selfs","pinoria_self_item_ownership","pinoria_self_loadouts","pinoria_self_loadout_slots","access_role_permissions","access_role_assignments"];
 const snapshot=async()=>Promise.all(protectedTables.map(async t=>(await db.prepare("SELECT * FROM "+t+" ORDER BY 1,2").all()).results));
 const before=await snapshot();
 await applyD1Migrations(db,[e.TEST_MIGRATIONS[index]!]);expect(await snapshot()).toEqual(before);
 await applyD1Migrations(db,[e.TEST_MIGRATIONS[index]!]);expect(await snapshot()).toEqual(before);
 await applyD1Migrations(db,e.TEST_MIGRATIONS.filter(m=>m.name.startsWith("0244_pinoria_gift")||m.name.startsWith("0246_pinoria_staff_session_gift")));
 await db.prepare("INSERT INTO pinoria_gift_audience VALUES(?,'ALL')").bind(gift.id).run();
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
 let blockWorker=false,unblock=()=>{};
 const mediaGate=new Promise<void>(resolve=>{unblock=resolve;});
 const media={async get(key:string){if(blockWorker)await mediaGate;return env.MEDIA.get(key);}} as R2Bucket;
 const local={...env,DB:db,MEDIA:media,APP_ENV:"development"} as Env,scope={centerId,visitId,visitVersion:1,policyRef:"tvp2-house-ambient-"+centerId};
 const tasks:Promise<void>[]=[];
 const station=(method:string,body:unknown,idempotencyKey?:string)=>executeTosLearningAsPrincipal(local,{method,path:STUDENT_HOUSE_GIFT_STATION_PATH,body,...(idempotencyKey?{idempotencyKey}:{})},principal,task=>{blockWorker=true;tasks.push(task);});
 const tv=(path=GIFT_TV_WEARING_PATH,body:unknown=scope)=>executeTosLearningAsPrincipal(local,{method:"GET",path,body},principal);
 const old=await tv();expect(old?.status).toBe(200);
 const discovery={centerId,visitId,policyRef:scope.policyRef};
 expect(await tv(GIFT_TV_WEARING_PATH,discovery)).toMatchObject({status:200,body:{data:{visitVersion:1,wearing:{selfId,version:1}}}});
 expect(await tv(GIFT_TV_MEDIA_PATH,{...discovery,wearingVersion:1,itemId:oldBack.id,itemRevision:1})).toMatchObject({status:400});
 expect(await station("GET",scope)).toMatchObject({status:403});
 expect(tasks).toHaveLength(0);
 expect(await executeTosLearningAsPrincipal({...local,APP_ENV:"production"},{method:"GET",path:GIFT_TV_WEARING_PATH,body:scope},principal)).toMatchObject({status:403});
 await db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key=?").bind(role,at,STUDENT_HOUSE_GIFT_PERMISSION).run();
 const result=await station("GET",scope),choice=(result?.body as {data:{offerToken:string;items:{itemId:string}[]}}).data;
 expect(choice.items.map(i=>i.itemId)).toEqual([gift.id]);
 const cmd={...scope,action:"SELECT",itemId:gift.id,offerToken:choice.offerToken};
 expect(await station("POST",cmd,"pap2768-local-exact-key")).toMatchObject({status:202,body:{data:{state:"PENDING"}}});
 expect((await loadout.read(selfId,centerId)).version).toBe(1);
 expect(await tv()).toMatchObject({status:200,body:{data:{phase:"AMBIENT",wearing:{version:1,slots:{BACK:oldBack.id}}}}});
 expect(tasks).toHaveLength(1);
 unblock();await Promise.all(tasks);blockWorker=false;
 const worker=createStudentHouseGiftRuntime(local);
 expect(await tv()).toMatchObject({status:200,body:{data:{phase:"AMBIENT",wearing:{version:2,slots:{...selections,BACK:gift.id}}}}});
 expect(await tv(GIFT_TV_MEDIA_PATH,{...scope,wearingVersion:2,itemId:gift.id,itemRevision:1})).toMatchObject({status:200,body:{data:{sha256:sha,itemId:gift.id}}});
 expect(await station("POST",cmd,"pap2768-local-exact-key")).toMatchObject({status:202,body:{data:{state:"COMMITTED"}}});
 expect(tasks).toHaveLength(1);
 expect(await executeTosLearningAsPrincipal(local,{method:"POST",path:GIFT_TV_WEARING_PATH,body:scope},principal)).toMatchObject({status:405});
 expect(await worker.runPending(createRequestContext("development"),4)).toEqual([]);
 expect(await db.prepare("SELECT count(*) n FROM pinoria_self_item_ownership WHERE self_id=? AND status='ACTIVE'").bind(selfId).first()).toEqual({n:5});
 expect(await db.prepare("SELECT count(*) n FROM pinoria_self_item_ownership_events WHERE self_id=? AND provenance='SYSTEM'").bind(selfId).first()).toEqual({n:1});
 expect(await db.prepare("SELECT count(*) n FROM pinoria_student_house_gift_jobs WHERE visit_id=? AND state='COMMITTED'").bind(visitId).first()).toEqual({n:1});
 expect(await db.prepare("SELECT count(*) n FROM pinoria_self_item_ownership WHERE self_id=? AND item_id=? AND status='ACTIVE'").bind(selfId,oldBack.id).first()).toEqual({n:1});
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
},90000);
