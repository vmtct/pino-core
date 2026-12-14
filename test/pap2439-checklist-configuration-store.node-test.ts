/** PAP-2439 / PAP-761 actual D1 repository over isolated SQLite rehearsal. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync,type SQLInputValue} from "node:sqlite";
import {readFileSync} from "node:fs";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import {OpeningChecklistConfigurationStore} from "../src/modules/delivery/application/opening-checklist-configuration-store";
import type {ChecklistOccurrence} from "../src/modules/delivery/domain/opening-checklist-contract";
import {dispatchChecklistConfiguration,checklistPermissions} from "../src/transport/bo/checklist-configuration-transport";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import type {RequestContext} from "../src/app/request-context";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";
const id=(n:number)=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
const center=parseCanonicalId<"center">(id(1)),other=parseCanonicalId<"center">(id(2)),klass=parseCanonicalId<"running_class">(id(3)),a=id(4),b=id(5),user=id(6),inactive=id(7);
const time="2026-11-30T00:40:00.000Z",actor={userId:user,changedAt:time};
const occurrence:ChecklistOccurrence={status:"PROJECTED",centerId:center,runningClassId:klass,localDate:"2026-11-30",occurrenceKey:klass+":2026-11-30",runningClassVersion:1};
type Stmt={statement:string;args:SQLInputValue[]};
function fixture(){
 const sql=new DatabaseSync(":memory:");sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT,center_key TEXT);CREATE TABLE running_classes(id TEXT PRIMARY KEY,center_id TEXT NOT NULL REFERENCES centers(id),version INTEGER,status TEXT);CREATE TABLE access_users(id TEXT PRIMARY KEY,status TEXT);");
 sql.exec(readFileSync(new URL("./fixtures/pap2439-checklist-configuration-schema.sql",import.meta.url),"utf8"));
 const run=(statement:string,...args:SQLInputValue[])=>sql.prepare(statement).run(...args);
 sql.exec(readFileSync(new URL("../migrations/0222_delivery_checklist_qa_catalog_scope.sql",import.meta.url),"utf8"));
 run("INSERT INTO centers(id,status,center_key) VALUES(?,'active','qa'),(?,'active','can-tho')",center,other);
 run("INSERT INTO running_classes VALUES(?,?,1,'ACTIVE')",klass,center);
 run("INSERT INTO access_users VALUES(?,'active'),(?,'inactive')",user,inactive);
 let beforeBatch:(()=>void)|null=null,failRead=false;
 const execute=({statement,args}:Stmt)=>{const q=sql.prepare(statement);return statement.trimStart().startsWith("INSERT")?{success:true,meta:{changes:Number(q.run(...args).changes)},results:[]}:{success:!failRead,meta:{changes:0},results:q.all(...args)};};
 const bind=(statement:string,args:SQLInputValue[])=>({statement,args,all:()=>Promise.resolve(execute({statement,args}))});
 const db={prepare(statement:string){return {...bind(statement,[]),bind:(...args:SQLInputValue[])=>bind(statement,args)};},batch(stmts:Stmt[]){
   if(stmts.some(s=>s.statement.trimStart().startsWith("INSERT"))&&beforeBatch){const f=beforeBatch;beforeBatch=null;f();}
   sql.exec("BEGIN IMMEDIATE");
   try{const result=stmts.map(execute);sql.exec("COMMIT");return Promise.resolve(result);}catch(e){sql.exec("ROLLBACK");return Promise.reject(e instanceof Error?e:new Error(String(e)));}
 }} as unknown as D1Database;
 const store=new OpeningChecklistConfigurationStore(db),count=(table:string)=>Number(sql.prepare("SELECT COUNT(*) n FROM "+table).get()?.n);
 return {sql,run,db,store,count,race:(fn:()=>void)=>{beforeBatch=fn;},fail:()=>{failRead=true;}};
}
const item=(itemId:string,mode:"CHECK"|"CHECK_PHOTO"="CHECK",status:"DRAFT"|"PUBLISHED"|"RETIRED"="PUBLISHED")=>({itemId,label:"Item "+itemId.slice(-2),mode,status});
void test("actual append-only catalog CRUD revisions and ordered class assignment",async()=>{
 const f=fixture();try{
  assert.deepEqual(await f.store.readCatalog(),[]);assert.deepEqual((await f.store.readAssignment(center,klass)).itemIds,[]);
  const first=await f.store.saveItem(item(a,"CHECK","DRAFT"),0,actor);assert.equal(first.version,1);
  await f.store.saveItem(item(a),1,actor);await f.store.saveItem(item(b,"CHECK_PHOTO"),0,actor);
  const r=await f.store.saveAssignment(center,klass,[b,a],0,actor);assert.equal(r.version,1);assert.deepEqual(r.itemIds,[b,a]);
  const s=await f.store.readRequirements(occurrence);assert.deepEqual(s.requirements.map(x=>[x.itemId,x.itemVersion,x.mode]),[[b,1,"CHECK_PHOTO"],[a,2,"CHECK"]]);
  await f.store.saveItem({...item(a),label:"Revised"},2,actor);
  const later=await f.store.readRequirements(occurrence);assert.notEqual(later.fingerprint,s.fingerprint);assert.equal(later.requirements[1]!.itemVersion,3);
  assert.equal(s.requirements[1]!.itemVersion,2);assert.equal(f.count("delivery_checklist_item_revisions"),4);
  assert.deepEqual(f.sql.prepare("SELECT actor_user_id,changed_at FROM delivery_checklist_item_revisions WHERE item_id=? AND version=3").get(a),Object.assign(Object.create(null),{actor_user_id:user,changed_at:time}));
 }finally{f.sql.close();}
});
void test("retired item affects future occurrences only, retained then removable",async()=>{
 const f=fixture();try{
  await f.store.saveItem(item(a),0,actor);await f.store.saveAssignment(center,klass,[a],0,actor);
  const first=await f.store.readRequirements(occurrence);
  await f.store.saveItem(item(a,"CHECK","RETIRED"),1,actor);
  assert.deepEqual((await f.store.readRequirements(occurrence)).requirements,[]);assert.equal(first.requirements.length,1);
  await f.store.saveAssignment(center,klass,[a],1,actor);await f.store.saveAssignment(center,klass,[],2,actor);
  await assert.rejects(f.store.saveAssignment(center,klass,[a],3,actor),/UNAVAILABLE_ITEM/);
 }finally{f.sql.close();}
});
void test("wrong Center, inactive actor and failed read cannot become empty or write",async()=>{
 const f=fixture();try{
  await assert.rejects(f.store.readAssignment(other,klass),/CHECKLIST_CLASS_SCOPE_INVALID/);
  await assert.rejects(f.store.saveItem(item(a),0,{...actor,userId:inactive}),/CHECKLIST_ACTOR_INVALID/);
  assert.equal(f.count("delivery_checklist_item_revisions"),0);
  f.fail();await assert.rejects(f.store.readAssignment(center,klass),/CHECKLIST_CONFIGURATION_READ_FAILED/);
 }finally{f.sql.close();}
});
void test("stale class projection and class Center move fail closed",async()=>{
 const f=fixture();try{
  await f.store.saveItem(item(a),0,actor);await f.store.saveAssignment(center,klass,[a],0,actor);
  f.run("UPDATE running_classes SET version=2 WHERE id=?",klass);
  await assert.rejects(f.store.readRequirements(occurrence),/STALE_CLASS_VERSION/);
  f.run("UPDATE running_classes SET center_id=? WHERE id=?",other,klass);
  await assert.rejects(f.store.readAssignment(other,klass),/ASSIGNMENT_SCOPE_MISMATCH/);
 }finally{f.sql.close();}
});
void test("SQL triggers reject stale item write in race and preserve actual winning revision",async()=>{
 const f=fixture();try{
  await f.store.saveItem(item(a),0,actor);
  f.race(()=>f.run("INSERT INTO delivery_checklist_item_revisions VALUES(?,2,'Winner','CHECK','PUBLISHED',?,?)",a,user,time));
  await assert.rejects(f.store.saveItem({...item(a),label:"Loser"},1,actor),/CHECKLIST_ITEM_STALE/);
  assert.equal((await f.store.readCatalog())[0]!.label,"Winner");assert.equal(f.count("delivery_checklist_item_revisions"),2);
 }finally{f.sql.close();}
});
void test("SQL triggers reject catalog retirement race before new assignment commits",async()=>{
 const f=fixture();try{
  await f.store.saveItem(item(a),0,actor);
  f.race(()=>f.run("INSERT INTO delivery_checklist_item_revisions VALUES(?,2,'Retired','CHECK','RETIRED',?,?)",a,user,time));
  await assert.rejects(f.store.saveAssignment(center,klass,[a],0,actor),/CHECKLIST_ASSIGNMENT_UNAVAILABLE_ITEM/);
  assert.equal(f.count("delivery_running_class_checklist_revisions"),0);
 }finally{f.sql.close();}
});
void test("direct invalid SQL and update/delete of history rejected",async()=>{
 const f=fixture();try{
  await f.store.saveItem(item(a),0,actor);await f.store.saveAssignment(center,klass,[a],0,actor);
  for(const [statement,pattern] of [
    ["UPDATE delivery_checklist_item_revisions SET label='changed'",/CHECKLIST_ITEM_IMMUTABLE/],
    ["DELETE FROM delivery_checklist_item_revisions",/CHECKLIST_ITEM_IMMUTABLE/],
    ["UPDATE delivery_running_class_checklist_revisions SET item_ids_json='[]'",/CHECKLIST_ASSIGNMENT_IMMUTABLE/],
    ["DELETE FROM delivery_running_class_checklist_revisions",/CHECKLIST_ASSIGNMENT_IMMUTABLE/],
  ] as const)assert.throws(()=>f.sql.exec(statement),pattern);
  assert.throws(()=>f.run("INSERT INTO delivery_running_class_checklist_revisions VALUES(?,?,2,?,?,?)",klass,center,JSON.stringify([a,a]),user,time),/CHECKLIST_ASSIGNMENT_DUPLICATE/);
  assert.throws(()=>f.run("INSERT INTO delivery_running_class_checklist_revisions VALUES(?,?,2,'[42]',?,?)",klass,center,user,time),/CHECKLIST_ASSIGNMENT_UNAVAILABLE_ITEM/);
  assert.throws(()=>f.run("INSERT INTO delivery_running_class_checklist_revisions VALUES(?,?,2,'[]',?,?)",klass,other,user,time),/CHECKLIST_CLASS_SCOPE_INVALID/);
 }finally{f.sql.close();}
});

void test("candidate HO and BO configuration routes keep Founder and Center rights separate through commit",async()=>{
 const f=fixture();try{
  f.sql.exec("CREATE TABLE access_roles(id TEXT PRIMARY KEY,role_key TEXT,role_type TEXT,status TEXT); CREATE TABLE access_role_assignments(id TEXT PRIMARY KEY,user_id TEXT,role_id TEXT,status TEXT,scope_type TEXT,scope_id TEXT,effective_from TEXT,effective_until TEXT); CREATE TABLE access_permissions(id TEXT PRIMARY KEY,permission_key TEXT); CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);");
  const migration=readFileSync(new URL("../migrations/0003_open_studio_delivery_foundation.sql",import.meta.url),"utf8");
  const ddl=migration.slice(migration.indexOf("CREATE TABLE command_receipts ("),migration.indexOf("CREATE TRIGGER command_receipt_registration_state"));
  assert.ok(ddl.includes("idx_command_receipts_one_subject_command"));f.sql.exec(ddl);
  const founder=id(20),manager=id(21),founderRole=id(22),managerRole=id(23);
  f.run("INSERT INTO access_users VALUES(?,'active'),(?,'active')",founder,manager);
  f.run("INSERT INTO access_roles VALUES(?,'founder','system','active'),(?,'manager','custom','active')",founderRole,managerRole);
  f.run("INSERT INTO access_role_assignments VALUES(?,?,?,'active','GLOBAL',NULL,'2020-01-01T00:00:00.000Z',NULL),(?,?,?,'active','CENTER',?,'2020-01-01T00:00:00.000Z',NULL)",id(24),founder,founderRole,id(25),manager,managerRole,center);
  for(const [i,p] of ["team.bo.access",checklistPermissions.assignmentView,checklistPermissions.assignmentManage].entries()){
   f.run("INSERT INTO access_permissions VALUES(?,?)",id(30+i),p);f.run("INSERT INTO access_role_permissions VALUES(?,?)",managerRole,id(30+i));
  }
  const principal=(u:string)=>({userId:parseCanonicalId<"access_user">(u),staffMemberId:null,externalProvider:"local_password",externalSubject:u,email:"qa@example.invalid"} as AccessPrincipal);
  const context=(p:AccessPrincipal)=>({requestId:parseCanonicalId<"request">(id(90)),environment:"development",actor:{actorType:"user",actorId:p.userId,subject:p.externalSubject}} as RequestContext);
  const access={validatePrincipal:(p:AccessPrincipal)=>Promise.resolve(p),authorizeSurfaceEntry:()=>Promise.resolve(),authorizeSurface:(_p:AccessPrincipal,_s:string,r:{centerId:string})=>r.centerId===center?Promise.resolve():Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Center denied",category:"forbidden",httpStatus:403})),authorizeFounderHo:(p:AccessPrincipal)=>p.userId===founder?Promise.resolve():Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Founder required",category:"forbidden",httpStatus:403})),authorize:()=>Promise.resolve(),hasFounderCenterAuthority:(p:AccessPrincipal,cId:string)=>Promise.resolve(p.userId===founder&&cId===center)} as unknown as AccessService;
  const env={DB:f.db,APP_ENV:"development",CLASS_OPENING_CHECKLIST_MODE:"CHECKLIST_V1"};
  const ho=(u:string,method:string,path:string,body?:unknown,idempotencyKey?:string)=>{const p=principal(u);return dispatchChecklistConfiguration(env,context(p),access,p,{method,path,...(body===undefined?{}:{body}),...(idempotencyKey===undefined?{}:{idempotencyKey})},"HO",true);};
  const bo=(u:string,method:string,cId:string,body?:unknown)=>{const p=principal(u);return dispatchChecklistConfiguration(env,context(p),access,p,{method,path:"running-classes/"+klass+"/checklist",resource:{centerId:cId},...(body===undefined?{}:{body})},"BO",true);};
  const status=(n:number)=>(e:unknown)=>e instanceof DomainError&&e.httpStatus===n;
  await f.store.saveItem(item(a),0,actor);await f.store.saveItem(item(b,"CHECK_PHOTO"),0,actor);
  await assert.rejects(ho(manager,"GET","ho/checklist"),status(403));
  const cat=await ho(founder,"GET","ho/checklist");assert.ok(cat);assert.equal((cat.body.data as unknown[]).length,2);
  const hoCapability=await ho(founder,"GET","ho/checklist/capabilities");
  assert.deepEqual(hoCapability?.body.data,{surface:"HO",actorId:founder,environment:"development",mode:"CHECKLIST_V1",permissionKeys:[checklistPermissions.catalogView,checklistPermissions.catalogManage]});
  await assert.rejects(ho(manager,"GET","ho/checklist/capabilities"),status(403));
  await assert.rejects(ho(founder,"PATCH","ho/checklist/capabilities",{}),status(404));
  await assert.rejects(ho(founder,"GET","ho/checklist/capabilities",{}),status(400));
  const managerPrincipal=principal(manager),capReq={method:"GET",path:"running-classes/"+klass+"/checklist/capabilities",resource:{centerId:center}};
  const capability=async(a:AccessService=access,e=env)=>dispatchChecklistConfiguration(e,context(managerPrincipal),a,managerPrincipal,capReq,"BO",true);
  const expectedCapability={surface:"BO",actorId:manager,environment:"development",mode:"CHECKLIST_V1",permissionKeys:[checklistPermissions.assignmentView,checklistPermissions.assignmentManage],scope:{centerId:center,runningClassId:klass}};
  assert.deepEqual((await capability())?.body.data,expectedCapability);
  const reader={...access,authorize:(_p:AccessPrincipal,key:string)=>key===checklistPermissions.assignmentManage?Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Manage denied",category:"forbidden",httpStatus:403})):Promise.resolve()} as unknown as AccessService;
  assert.deepEqual((await capability(reader))?.body.data,{...expectedCapability,permissionKeys:[checklistPermissions.assignmentView]});
  assert.deepEqual((await capability(access,{...env,CLASS_OPENING_CHECKLIST_MODE:"BRIDGE"}))?.body.data,{...expectedCapability,mode:"BRIDGE"});
  assert.deepEqual((await capability(access,{...env,CLASS_OPENING_CHECKLIST_MODE:"invalid"}))?.body.data,{...expectedCapability,mode:"HOLD"});
  const unavailable={...access,authorize:(_p:AccessPrincipal,key:string)=>key===checklistPermissions.assignmentManage?Promise.reject(new Error("Permission service unavailable")):Promise.resolve()} as unknown as AccessService;
  await assert.rejects(capability(unavailable),/Permission service unavailable/);
  await assert.rejects(dispatchChecklistConfiguration(env,context(managerPrincipal),access,managerPrincipal,{...capReq,resource:{centerId:other}},"BO",true),status(403));
  const edit={label:"Revised",mode:"CHECK",status:"PUBLISHED",expectedVersion:1};
  const patched=await ho(founder,"PATCH","ho/checklist/"+a,edit);assert.equal((patched?.body.data as {version:number}).version,2);
  await assert.rejects(ho(founder,"PATCH","ho/checklist/"+a,edit),status(409));
  await assert.rejects(bo(manager,"GET",other),status(403));
  const ordered=await bo(manager,"PATCH",center,{itemIds:[b,a],expectedVersion:0});assert.deepEqual((ordered?.body.data as {itemIds:string[]}).itemIds,[b,a]);
  const view=await bo(manager,"GET",center);assert.ok(view);assert.deepEqual((view.body.data as {assignment:{itemIds:string[]}}).assignment.itemIds,[b,a]);
  await assert.rejects(bo(manager,"PATCH",center,{itemIds:[a,a],expectedVersion:1}),status(400));
  // Permission revoked after outer checks; transaction guard rolls back.
  f.race(()=>f.run("DELETE FROM access_role_permissions WHERE role_id=? AND permission_id=?",managerRole,id(32)));
  await assert.rejects(bo(manager,"PATCH",center,{itemIds:[a],expectedVersion:1}),status(403));
  assert.equal(f.count("delivery_running_class_checklist_revisions"),1);
  f.race(()=>f.run("UPDATE access_role_assignments SET status='inactive' WHERE id=?",id(24)));
  await assert.rejects(ho(founder,"PATCH","ho/checklist/"+a,{...edit,expectedVersion:2}),status(403));
  assert.equal(f.count("delivery_checklist_item_revisions"),3);
  f.run("UPDATE access_role_assignments SET status='active' WHERE id=?",id(24));
  const body={label:"New checklist",mode:"CHECK",status:"DRAFT"},key="qa-checklist-create-1";
  await assert.rejects(ho(manager,"POST","ho/checklist",body,key),status(403));
  await assert.rejects(ho(founder,"POST","ho/checklist",body),status(400));
  await assert.rejects(ho(founder,"POST","ho/checklist",{...body,itemId:a},key),status(400));
  await assert.rejects(ho(founder,"POST","ho/checklist",{...body,label:"Bad"+String.fromCharCode(1)},key),status(400));
  const [first,second]=await Promise.all([ho(founder,"POST","ho/checklist",body,key),ho(founder,"POST","ho/checklist",body,key)]);
  assert.equal(first?.status,201);assert.deepEqual(first,second);
  const created=first.body.data as {itemId:string;version:number};
  assert.equal(created.version,1);assert.notEqual(created.itemId,a);
  assert.equal(f.count("command_receipts"),1);assert.equal(f.count("delivery_checklist_item_revisions"),4);
  await assert.rejects(ho(founder,"POST","ho/checklist",{...body,label:"Changed"},key),status(409));
  await ho(founder,"PATCH","ho/checklist/"+created.itemId,{...body,label:"Edited later",expectedVersion:1});
  assert.deepEqual(await ho(founder,"POST","ho/checklist",body,key),first);
  f.race(()=>f.run("UPDATE access_role_assignments SET status='inactive' WHERE id=?",id(24)));
  await assert.rejects(ho(founder,"POST","ho/checklist",body,"qa-checklist-create-2"),status(403));
  assert.equal(f.count("command_receipts"),1);assert.equal(f.count("delivery_checklist_item_revisions"),5);
 }finally{f.sql.close();}
});

void test("existing ten-photo round capacity is enforced on assignment and later catalog changes",async()=>{
 const f=fixture();try{
  const photos=Array.from({length:11},(_,i)=>id(100+i)),checks=[id(120),id(121)];
  for(const p of photos)await f.store.saveItem(item(p,"CHECK_PHOTO"),0,actor);
  for(const p of checks)await f.store.saveItem(item(p),0,actor);
  await assert.rejects(f.store.saveAssignment(center,klass,photos,0,actor),/CHECKLIST_PHOTO_CAPACITY_EXCEEDED/);
  assert.throws(()=>f.run("INSERT INTO delivery_running_class_checklist_revisions VALUES(?,?,1,?,?,?)",klass,center,JSON.stringify(photos),user,time),/CHECKLIST_PHOTO_CAPACITY_EXCEEDED/);
  await f.store.saveAssignment(center,klass,[...photos.slice(0,10),...checks],0,actor);
  const current=await f.store.readRequirements(occurrence);assert.equal(current.requirements.length,12);
  await assert.rejects(f.store.saveItem(item(checks[0]!,"CHECK_PHOTO"),1,actor),/CHECKLIST_PHOTO_CAPACITY_EXCEEDED/);
  assert.throws(()=>f.run("INSERT INTO delivery_checklist_item_revisions VALUES(?,2,?,'CHECK_PHOTO','PUBLISHED',?,?)",checks[0]!,"Raw mode change",user,time),/CHECKLIST_PHOTO_CAPACITY_EXCEEDED/);
  await f.store.saveItem(item(photos[0]!,"CHECK_PHOTO","RETIRED"),1,actor);
  await f.store.saveItem(item(checks[0]!,"CHECK_PHOTO"),1,actor);
  const latest=await f.store.readRequirements(occurrence);
  assert.equal(latest.requirements.filter(r=>r.mode==="CHECK_PHOTO").length,10);
  assert.equal(latest.requirements.length,11);
  assert.equal(current.requirements.length,12); // previously resolved snapshot is unchanged.
 }finally{f.sql.close();}
});

void test("PAP-2774: QA catalog is published only for its own Center and invisible to old catalog readers",async()=>{
 const f=fixture();try{
  const ddl="CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT,idempotency_key_hash TEXT,request_fingerprint TEXT,subject_id TEXT,result_json TEXT,completed_at TEXT,UNIQUE(command_scope,idempotency_key_hash));";
  f.sql.exec(ddl);
  const pilotClass=id(200);
  f.run("INSERT INTO running_classes VALUES(?,?,1,'ACTIVE')",pilotClass,other);
  const evidence={idempotencyKeyHash:"a".repeat(64),requestFingerprint:"b".repeat(64)};
  const input={label:"Synthetic QA",mode:"CHECK_PHOTO",status:"DRAFT"} as const;
  const guard=f.db.prepare("SELECT 1");
  const created=await f.store.createItem(input,actor,evidence,guard,center);
  const {itemId}=created.item;
  assert.equal(created.outcome,"CREATED");
  assert.deepEqual(await f.store.createItem(input,actor,evidence,guard,center),{outcome:"REPLAYED",item:created.item});
  await assert.rejects(f.store.createItem(input,actor,evidence,guard),/CHECKLIST_CREATE_REPLAY_CONFLICT/);
  await f.store.saveItem({...input,itemId,status:"PUBLISHED"},1,actor);
  assert.equal(f.count("delivery_checklist_item_revisions"),0);
  assert.deepEqual((await f.store.readAssignmentConfiguration(other,pilotClass)).catalog,[]);
  await assert.rejects(f.store.saveAssignment(other,pilotClass,[itemId],0,actor),/UNAVAILABLE_ITEM/);
  assert.throws(()=>f.run("INSERT INTO delivery_running_class_checklist_revisions VALUES(?,?,1,?,?,?)",pilotClass,other,JSON.stringify([itemId]),user,time),/CHECKLIST_ASSIGNMENT_UNAVAILABLE_ITEM/);
  await f.store.saveAssignment(center,klass,[itemId],0,actor);
  assert.equal((await f.store.readRequirements(occurrence)).requirements[0]?.itemId,itemId);
  await f.store.saveItem({...input,itemId,status:"RETIRED"},2,actor);
  assert.deepEqual((await f.store.readRequirements(occurrence)).requirements,[]);
 }finally{f.sql.close();}
});
