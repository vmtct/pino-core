import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {PinoriaWorldService} from "../src/modules/pinoria/application/pinoria-world-service.ts";
import {blocksLegacyWorldDefinitionWrite} from "../src/transport/bo/world-definition-boundary.ts";
import {parseHoWorldCreate,dispatchHoWorldTransport} from "../src/transport/ho/pinoria-world-transport.ts";
const id="019a0000-0000-7000-8000-000000000001",now="2026-11-17T01:30:00.000Z",context={requestId:"pap2097-test",environment:"development",actor:{actorType:"user",actorId:id,subject:"qa"}};
const input={key:"qa-world",displayName:"QA World",worldType:"CORE",descriptionText:""};
const evidence={keyHash:"a".repeat(64),fingerprint:"b".repeat(64)};
function fixture(){
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT); CREATE TABLE student_profiles(id TEXT PRIMARY KEY); CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER);");
 db.prepare("INSERT INTO access_users(id,status) VALUES(?,'active')").run(id);
 db.exec(readFileSync(new URL("../migrations/0102_pinoria_world_foundation_v1.sql",import.meta.url),"utf8"));
 db.exec(readFileSync(new URL("../migrations/0110_pinoria_world_definition_permissiveness.sql",import.meta.url),"utf8"));
 db.exec(readFileSync(new URL("../migrations/0188_pinoria_world_create_receipts.sql",import.meta.url),"utf8"));
 const executor={prepare(sql){const make=(args=[])=>({bind(...next){return make(next)},async first(){return db.prepare(sql).get(...args)??null},async all(){return {results:db.prepare(sql).all(...args)}},async run(){return db.prepare(sql).run(...args)}});return make()},async batch(statements){db.exec("BEGIN IMMEDIATE");try{const result=[];for(const st of statements)result.push(await st.run());db.exec("COMMIT");return result}catch(e){db.exec("ROLLBACK");throw e}}};
 const service=new PinoriaWorldService(executor,()=>new Date(now));const counts=()=>["pinoria_worlds","pinoria_world_create_receipts","audit_events"].map(t=>db.prepare("SELECT count(*) n FROM "+t).get().n);
 return {db,service,counts,executor};
}
test("actual SQLite World create + fingerprint receipt + audit exactly once",async()=>{const {db,service,counts}=fixture();try{const r=await service.createWorld(context,id,input,evidence);assert.equal(r.status,"DRAFT");assert.equal(r.scenes.length,0);assert.deepEqual(counts(),[1,1,1]);const actual=await service.createWorld(context,id,input,evidence);assert.equal(actual.id,r.id);assert.deepEqual(counts(),[1,1,1]);assert.equal((await service.catalog()).worlds[0].id,r.id);const audit=db.prepare("SELECT actor_id,subject_id,action FROM audit_events").get();assert.equal(audit.actor_id,id);assert.equal(audit.subject_id,r.id);assert.equal(audit.action,"PINORIA_WORLD_CREATED");await assert.rejects(()=>service.createWorld(context,id,{...input,key:"second-world"},{...evidence,fingerprint:"c".repeat(64)}),e=>e.code==="PLATFORM_CONFLICT");assert.deepEqual(counts(),[1,1,1]);await assert.rejects(()=>service.createWorld(context,id,input,{keyHash:"c".repeat(64),fingerprint:"d".repeat(64)}));assert.deepEqual(counts(),[1,1,1]);}finally{db.close()}});
test("audit failure rolls back definition and receipt",async()=>{const {db,service,counts}=fixture();try{db.exec("CREATE TRIGGER qa_fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'QA_FAIL'); END;");await assert.rejects(()=>service.createWorld(context,id,input,evidence));assert.deepEqual(counts(),[0,0,0]);db.exec("DROP TRIGGER qa_fail_audit;");await service.createWorld(context,id,input,evidence);assert.deepEqual(counts(),[1,1,1]);}finally{db.close()}});
test("BO blocks definition writes including media and paths but preserves instance paths",()=>{for(const [m,p] of [["POST",""],["POST","/media"],["PATCH","/"+id],["DELETE","/"+id],["POST","/"+id+"/scenes"],["PATCH","/scenes/"+id],["DELETE","/scenes/"+id],["POST","/scenes/"+id+"/layers"],["PATCH","/layers/"+id],["DELETE","/layers/"+id]])assert.equal(blocksLegacyWorldDefinitionWrite("pinoria/worlds"+p,m),true);for(const [m,p] of [["GET",""],["GET","/learners"],["GET","/instances"],["POST","/learners/"+id+"/instances"],["POST","/instances/"+id+"/set-live"],["POST","/instances/"+id+"/revoke"],["POST","/instances/"+id+"/reactivate"],["PUT","/instances/"+id+"/scenes/"+id],["PUT","/instances/"+id+"/layers/"+id],["DELETE","/instances/"+id]])assert.equal(blocksLegacyWorldDefinitionWrite("pinoria/worlds"+p,m),false);});
test("HO accepts approved fields only; rejects status, bad key and blank name",()=>{assert.deepEqual(parseHoWorldCreate({...input,key:" QA-WORLD "}),input);for(const x of [{...input,status:"ACTIVE"},{...input,descriptionText:"unapproved"},{...input,key:"."},{...input,displayName:" "},{...input,worldType:"UNKNOWN"}])assert.throws(()=>parseHoWorldCreate(x));});
test("private HO transport calls Founder and exact global permission, blocks unauthorized before write",async()=>{const {db,executor,counts}=fixture();try{const calls=[],principal={userId:id,externalProvider:"local_password"};const access={async authorizeFounderHo(){calls.push("founder")},async authorize(_p,k,scope){calls.push(k);assert.deepEqual(scope,{})}};const denied={async authorizeFounderHo(){throw Error("QA_DENY")},async authorize(){assert.fail("permission check must not continue")}};const env={DB:executor};const post={path:"pinoria/worlds",method:"POST",body:input,idempotencyKey:"world-test-1"};await assert.rejects(()=>dispatchHoWorldTransport(env,context,denied,principal,post),/QA_DENY/);assert.deepEqual(counts(),[0,0,0]);await assert.rejects(()=>dispatchHoWorldTransport(env,context,access,principal,{...post,idempotencyKey:undefined}));assert.deepEqual(counts(),[0,0,0]);calls.length=0;const r=await dispatchHoWorldTransport(env,context,access,principal,post);assert.equal(r.status,201);const stored=db.prepare('SELECT created_at,updated_at FROM pinoria_worlds WHERE id=?').get(r.body.data.id);assert.equal(r.body.data.createdAt,stored.created_at);assert.equal(r.body.data.updatedAt,stored.updated_at);assert.equal(r.body.data.createdByUser,null);assert.equal(r.body.data.updatedByUser,null);assert.deepEqual(calls,["founder","pinoria.world.manage"]);calls.length=0;const read=await dispatchHoWorldTransport(env,context,access,principal,{path:"pinoria/worlds",method:"GET"});assert.equal(read.status,200);assert.equal(read.body.data.worlds[0].id,r.body.data.id);assert.deepEqual(calls,["founder","pinoria.world.view"]);assert.equal(await dispatchHoWorldTransport(env,context,access,principal,{...post,path:"pinoria/worlds/instances"}),null);assert.deepEqual(counts(),[1,1,1]);}finally{db.close()}});

test("PAP-2139 HO World metadata patch persists CAS and audit without changing lifecycle or key",async()=>{const {db,executor,service}=fixture();try{
 const w=await service.createWorld(context,id,input,evidence),principal={userId:id,externalProvider:"local_password"},env={DB:executor},calls=[];
 const access={async authorizeFounderHo(){calls.push("founder")},async authorize(_p,k,scope){assert.deepEqual(scope,{});calls.push(k)}};
 const request={method:"PATCH",path:"pinoria/worlds/"+w.id,body:{expectedVersion:1,descriptionText:"A new description",displayName:"Renamed World",worldType:"SPECIAL"}};
 const response=await dispatchHoWorldTransport(env,context,access,principal,request);
 assert.equal(response.status,200);assert.deepEqual(calls,["founder","pinoria.world.manage"]);assert.equal(response.body.data.version,2);assert.equal(response.body.data.descriptionText,"A new description");assert.equal(response.body.data.displayName,"Renamed World");assert.equal(response.body.data.worldType,"SPECIAL");assert.equal(response.body.data.key,input.key);assert.equal(response.body.data.status,"DRAFT");
 const stored=db.prepare("SELECT version,world_key,status,description_text,display_name,world_type FROM pinoria_worlds WHERE id=?").get(w.id);assert.equal(stored.version,2);assert.equal(stored.description_text,"A new description");assert.equal(stored.world_key,input.key);assert.equal(stored.status,"DRAFT");
 assert.equal(db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND actor_id=? AND action='PINORIA_WORLD_UPDATED'").get(w.id,id).n,1);
 await assert.rejects(()=>dispatchHoWorldTransport(env,context,access,principal,request),e=>e.httpStatus===409);
 for(const body of [{expectedVersion:2,status:"ACTIVE"},{expectedVersion:2,key:"other"},{expectedVersion:2},{expectedVersion:2,displayName:" "},{expectedVersion:2,descriptionText:3},{expectedVersion:2,descriptionText:"a".repeat(2001)},{expectedVersion:2.5,displayName:"x"}])await assert.rejects(()=>dispatchHoWorldTransport(env,context,access,principal,{...request,body}),e=>e.httpStatus===400);
 const denied={async authorizeFounderHo(){throw Error("QA_DENY")},async authorize(){assert.fail("authorization must stop")}};
 await assert.rejects(()=>dispatchHoWorldTransport(env,context,denied,principal,{...request,body:{expectedVersion:2,displayName:"Denied"}}),/QA_DENY/);
 assert.equal(await dispatchHoWorldTransport(env,context,access,principal,{method:"DELETE",path:request.path}),null);
 assert.equal(blocksLegacyWorldDefinitionWrite(request.path,"PATCH"),true);
 assert.equal(db.prepare("SELECT version FROM pinoria_worlds WHERE id=?").get(w.id).version,2);assert.equal(db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='PINORIA_WORLD_UPDATED'").get(w.id).n,1);
 db.exec("CREATE TRIGGER qa_update_fail BEFORE INSERT ON audit_events WHEN NEW.action='PINORIA_WORLD_UPDATED' BEGIN SELECT RAISE(ABORT,'QA_FAIL'); END;");
 await assert.rejects(()=>dispatchHoWorldTransport(env,context,access,principal,{...request,body:{expectedVersion:2,displayName:"Rollback"}}));
 assert.equal(db.prepare("SELECT display_name FROM pinoria_worlds WHERE id=?").get(w.id).display_name,"Renamed World");
}finally{db.close()}});

import {saveHoWorldScene} from "../src/modules/pinoria/application/world-scene-save-service.ts";
test("PAP-2139 actual SQLite scene save service order, rotation, delete gate, receipt and atomic rollback",async()=>{
 const {db,service,executor}=fixture();try{
 db.exec("BEGIN");db.exec(readFileSync(new URL("../migrations/0192_pinoria_world_gif_scene_save.sql",import.meta.url),"utf8"));db.exec("COMMIT");
 const asset="pinoria/world/uploads/"+"a".repeat(64)+".png",bucket={async head(key){return key===asset?{key,size:64,uploaded:new Date(now),httpEtag:"qa",httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-WORLD/V1",contentSha256:"a".repeat(64)}}:null}};
 const w=await service.createWorld(context,id,input,evidence);
 const s=await service.createScene(context,w.id,{expectedWorldVersion:1,key:"scene",displayName:"Scene",canvasWidth:1920,canvasHeight:1080,baseAssetKey:asset});
 const existing=await service.createMediaLayer(context,s.id,{expectedSceneVersion:1,key:"old",displayName:"old",mediaType:"PNG",assetKey:asset});
 const geo={positionX:20,positionY:10,scale:1.5,rotationDegrees:25},cmd={expectedVersion:2,expectedLayers:[{id:s.id,version:1},{id:existing.id,version:1}],displayName:"Updated",descriptionText:"",baseAssetKey:asset,layers:[{kind:"MEDIA",id:null,key:"new",displayName:"New",mediaType:"PNG",assetKey:asset,posterAssetKey:null,enabled:true,...geo},{kind:"CHARACTER",id:s.id,...geo}]};
 const call=(body=cmd,key="scene-save-key",auth=async()=>{})=>saveHoWorldScene(executor,bucket,context,s.id,body,key,auth);
 const snapshot=()=>["pinoria_world_scenes","pinoria_world_scene_layers","pinoria_world_scene_save_receipts","audit_events"].map(t=>db.prepare("SELECT * FROM "+t+" ORDER BY 1").all());
 const before=snapshot();
 await assert.rejects(()=>call(cmd,"scene-save-key",async()=>{throw Error("DENY_DELETE")}),/DENY_DELETE/);assert.deepEqual(snapshot(),before);
 db.exec("CREATE TRIGGER qa_scene_audit_fail BEFORE INSERT ON audit_events WHEN NEW.action='PINORIA_WORLD_SCENE_SAVED' BEGIN SELECT RAISE(ABORT,'QA_FAIL'); END;");
 await assert.rejects(()=>call());assert.deepEqual(snapshot(),before);db.exec("DROP TRIGGER qa_scene_audit_fail;");
 db.prepare("UPDATE pinoria_world_scene_layers SET version=2 WHERE id=?").run(existing.id);
 const changed=snapshot();await assert.rejects(()=>call(),e=>e.httpStatus===409);assert.deepEqual(snapshot(),changed);
 db.prepare("UPDATE pinoria_world_scene_layers SET version=1 WHERE id=?").run(existing.id);
 const r=await call();assert.equal(r.version,3);assert.equal(r.layerIds[1],s.id);assert.notEqual(r.layerIds[0],existing.id);
 const rows=db.prepare("SELECT id,layer_kind,z_index,metadata_json FROM pinoria_world_scene_layers WHERE scene_id=? ORDER BY z_index DESC").all(s.id);
 assert.deepEqual(rows.map(x=>x.id),r.layerIds);assert.deepEqual(rows.map(x=>JSON.parse(x.metadata_json).rotationDegrees),[25,25]);
 const after=snapshot();assert.deepEqual(await call(),r);assert.deepEqual(snapshot(),after);
 await assert.rejects(()=>call({...cmd,displayName:"different"}),e=>e.httpStatus===409);
 assert.equal(db.prepare("SELECT count(*) n FROM audit_events WHERE action='PINORIA_WORLD_SCENE_SAVED'").get().n,1);
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close()}
});

test("PAP-2143 HO activation validates draft, media, snapshot CAS, authority and atomic audit",async()=>{
 const {db,executor,service}=fixture();
 try{
  const w=await service.createWorld(context,id,input,evidence),principal={userId:id,externalProvider:"local_password"};
  const asset="pinoria/world/uploads/"+"a".repeat(64)+".png";
  const validHead=key=>key===asset?{key,size:64,uploaded:new Date(now),httpEtag:"qa",httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-WORLD/V1",contentSha256:"a".repeat(64)}}:null;
  const bucket={async head(key){return validHead(key)}},calls=[];
  const access={async authorizeFounderHo(){calls.push("founder")},async authorize(_p,k,scope){assert.deepEqual(scope,{});calls.push(k)}};
  const req={method:"PATCH",path:"pinoria/worlds/"+w.id,body:{expectedVersion:1,status:"ACTIVE"}};
  const call=(body=req.body,media=bucket,auth=access,p=principal)=>dispatchHoWorldTransport({DB:executor,MEDIA:media},context,auth,p,{...req,body});
  const state=()=>db.prepare("SELECT status,version FROM pinoria_worlds WHERE id=?").get(w.id);
  const auditCount=()=>db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='PINORIA_WORLD_UPDATED'").get(w.id).n;
  await assert.rejects(()=>call(),e=>e.httpStatus===400);
  assert.equal(state().status,"DRAFT");assert.equal(auditCount(),0);
  const s=await service.createScene(context,w.id,{expectedWorldVersion:1,key:"scene",displayName:"QA scene",canvasWidth:1280,canvasHeight:720,baseAssetKey:asset});
  const body={expectedVersion:2,status:"ACTIVE"};
  for(const bad of [{...body,status:"ARCHIVED"},{...body,displayName:"combined"},{...body,expectedVersion:2.5}])await assert.rejects(()=>call(bad),e=>e.httpStatus===400);
  await assert.rejects(()=>call(body,{async head(){return null}}),e=>e.httpStatus===400);
  await assert.rejects(()=>call(body,bucket,{async authorizeFounderHo(){throw Error("QA_DENY")},async authorize(){assert.fail("must stop")}}),/QA_DENY/);
  await assert.rejects(()=>call(body,bucket,{async authorizeFounderHo(){},async authorize(){throw Error("QA_PERMISSION_DENY")}}),/QA_PERMISSION_DENY/);
  await assert.rejects(()=>call(body,bucket,access,{...principal,externalProvider:"compatibility"}),e=>e.httpStatus===403);
  await assert.rejects(()=>call({...body,expectedVersion:1}),e=>e.httpStatus===409);
  await assert.rejects(()=>call(body,{async head(key){db.prepare("UPDATE pinoria_world_scenes SET version=version+1 WHERE id=?").run(s.id);return validHead(key)}}),e=>e.httpStatus===409);
  assert.equal(state().status,"DRAFT");assert.equal(state().version,2);assert.equal(auditCount(),0);
  db.exec("CREATE TRIGGER qa_activation_audit_fail BEFORE INSERT ON audit_events WHEN NEW.action='PINORIA_WORLD_UPDATED' BEGIN SELECT RAISE(ABORT,'QA_FAIL'); END;");
  await assert.rejects(()=>call(body));assert.equal(state().status,"DRAFT");assert.equal(auditCount(),0);
  db.exec("DROP TRIGGER qa_activation_audit_fail;");
  calls.length=0;const result=await call(body);
  assert.equal(result.status,200);assert.equal(result.body.data.status,"ACTIVE");assert.equal(result.body.data.version,3);
  assert.deepEqual(calls,["founder","pinoria.world.manage"]);assert.equal(state().status,"ACTIVE");assert.equal(auditCount(),1);
  await assert.rejects(()=>call({...body,expectedVersion:3}),e=>e.httpStatus===409);
  assert.equal(auditCount(),1);
 }finally{db.close()}
});
