import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { MissionHistoryReader, parseMissionHistoryQuery } from "../src/platform/audit/mission-history-reader";

const secret="pap1188-mission-history-test-secret-32-or-more";
const id=()=>createCanonicalId();
function setup() {
  const sql=new DatabaseSync(":memory:");
  sql.exec("CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER)");
  class Stmt {
    constructor(readonly query:string,readonly args:unknown[]=[]){}
    bind(...args:unknown[]){return new Stmt(this.query,args);}
    first<T>(){return Promise.resolve((sql.prepare(this.query).get(...this.args as never[])??null) as T|null);}
    all<T>(){return Promise.resolve({results:sql.prepare(this.query).all(...this.args as never[]) as T[]});}
  }
  const db={prepare:(query:string)=>new Stmt(query)} as unknown as D1Database;
  const add=(subject:string,record:string,action:string,payload:object,at="2026-11-03T00:00:00.000Z",env="staging")=>{
    const eventId=id();
    sql.prepare("INSERT INTO audit_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(
      eventId,at,id(),"user",id(),action,subject,record,"succeeded",env,JSON.stringify({...payload,email:"secret@example.invalid",beforeRaw:"private"}),1);
    return eventId;
  };
  return {sql,db,add,reader:new MissionHistoryReader(db,secret,"staging")};
}
const read=(r:MissionHistoryReader,kind:"learning_mission"|"student_mission_assignment",recordId:string,
 opts:{limit?:number;cursor?:string|null;scope?:string;center?:string|null}={})=>
 r.page({subject:kind,id:recordId,limit:opts.limit??20,cursor:opts.cursor??null},opts.scope??"principal-v1",opts.center??null);
const status=(s:number)=>(e:unknown)=>{assert.equal((e as {httpStatus:number}).httpStatus,s);return true;};

void test("PAP-1206: redacts Mission audit and filters exact subject/environment",async()=>{
 const x=setup(),record=id(),other=id();
 x.add("learning_mission",record,"learning.mission_created",{after:{status:"ACTIVE"}});
 x.add("learning_mission",record,"learning.mission_updated",{after:{status:"INACTIVE"}},"2026-11-03T00:01:00.000Z");
 x.add("learning_mission",other,"learning.mission_created",{});
 x.add("learning_mission",record,"learning.mission_created",{},"2026-11-03T00:03:00.000Z","production");
 const page=await read(x.reader,"learning_mission",record);
 assert.deepEqual(page.events.map(e=>e.action),["Cập nhật Mission","Tạo Mission"]);
 assert.equal(page.events.every(e=>e.redacted&&e.actorId===null&&e.before===null&&e.after===null),true);
 const out=JSON.stringify(page);
 for(const secret of ["secret@example.invalid","private",other,"request_id","actor_id","payload_json"])assert.equal(out.includes(secret),false);
});

void test("PAP-1206: sealed cursor paginates without replay across actor, subject or malformed input",async()=>{
 const x=setup(),record=id(),other=id();
 for(let i=0;i<3;i++)x.add("learning_mission",record,"learning.mission_updated",{v:i});
 const page=await read(x.reader,"learning_mission",record,{limit:2});
 assert.equal(page.events.length,2);assert.equal(typeof page.nextCursor,"string");
 const tail=await read(x.reader,"learning_mission",record,{limit:2,cursor:page.nextCursor});
 assert.equal(tail.events.length,1);assert.equal(tail.nextCursor,null);
 const token=page.nextCursor!,bad=(token[0]==="x"?"y":"x")+token.slice(1);
 await assert.rejects(read(x.reader,"learning_mission",record,{cursor:bad}),status(400));
 await assert.rejects(read(x.reader,"learning_mission",record,{cursor:token,scope:"other-principal"}),status(400));
 await assert.rejects(read(x.reader,"learning_mission",other,{cursor:token}),status(400));
 await assert.rejects(read(x.reader,"learning_mission",record,{center:id()}),status(400));
});

void test("PAP-1206: unknown audit action and missing cursor secret fail closed",async()=>{
 const x=setup(),record=id();x.add("learning_mission",record,"unrecognized.audit.private",{});
 await assert.rejects(read(x.reader,"learning_mission",record),status(409));
 await assert.rejects(read(new MissionHistoryReader(x.db,"short","staging"),"learning_mission",record),status(500));
});

void test("PAP-1208: authentic mixed Assignment Center provenance grants redacted sequence",async()=>{
 const x=setup(),a=id(),center=id();
 x.add("student_mission_assignment",a,"learning.student_mission_assigned",{centerId:center});
 x.add("student_mission_assignment",a,"learning.student_mission_updated",{before:{centerId:center}},"2026-11-03T00:01:00.000Z");
 x.add("student_mission_assignment",a,"learning.student_mission_cancelled",{before:{centerId:center}},"2026-11-03T00:02:00.000Z");
 const page=await read(x.reader,"student_mission_assignment",a,{center});
 assert.deepEqual(page.events.map(e=>e.action),["Hủy giao nhiệm vụ","Cập nhật giao nhiệm vụ","Giao nhiệm vụ"]);
 assert.equal(page.events.every(e=>e.redacted),true);
 await assert.rejects(read(x.reader,"student_mission_assignment",a,{center:id()}),status(409));
 await assert.rejects(read(x.reader,"student_mission_assignment",a),status(400));
});

void test("PAP-1208: any invalid or foreign event denies entire page, even limit=1",async()=>{
 for(const variant of [{before:{}},{before:{centerId:null}},{before:{centerId:9}},{before:{centerId:id()}},
   {before:{centerId:"fake"},centerId:"foreign"}]) {
   const x=setup(),a=id(),center=id();
   x.add("student_mission_assignment",a,"learning.student_mission_assigned",{centerId:center});
   x.add("student_mission_assignment",a,"learning.student_mission_updated",variant,"2026-11-03T00:01:00.000Z");
   await assert.rejects(read(x.reader,"student_mission_assignment",a,{center,limit:1}),status(409));
 }
});

void test("PAP-1206/PAP-1208: strict pagination and query bounds",()=>{
 assert.deepEqual(parseMissionHistoryQuery(new URLSearchParams("limit=50")),{limit:50,cursor:null});
 assert.equal(parseMissionHistoryQuery(new URLSearchParams("centerId=x&limit=1"),true).limit,1);
 for(const p of ["limit=0","limit=51","limit=1.5","limit=2&limit=3","cursor=bad","unknown=1","centerId=x"])
   assert.throws(()=>parseMissionHistoryQuery(new URLSearchParams(p)),status(400));
});


import { readFileSync } from "node:fs";
import { executeFounderRequest } from "../src/transport/founder/founder-transport";
function founderSetup() {
  const sql=new DatabaseSync(":memory:");
  sql.exec(readFileSync(new URL("../migrations/0117_learning_mission_catalog_greenfield.sql",import.meta.url),"utf8"));
  sql.exec(readFileSync(new URL("../migrations/0212_learning_mission_category_metadata.sql",import.meta.url),"utf8"));
  sql.exec("CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER); CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT,idempotency_key_hash TEXT,request_fingerprint TEXT,subject_id TEXT,result_json TEXT,completed_at TEXT,UNIQUE(command_scope,idempotency_key_hash));");
  sql.exec("CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT);CREATE TABLE access_roles(id TEXT PRIMARY KEY,role_key TEXT,role_type TEXT,status TEXT);CREATE TABLE access_role_assignments(id TEXT PRIMARY KEY,user_id TEXT,role_id TEXT,scope_type TEXT,scope_id TEXT,status TEXT,effective_from TEXT,effective_until TEXT); CREATE TABLE access_permissions(id TEXT PRIMARY KEY,permission_key TEXT); CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);");
  class Stmt{
    constructor(readonly query:string,readonly args:unknown[]=[]){}
    bind(...args:unknown[]){return new Stmt(this.query,args);}
    first<T>(){return Promise.resolve((sql.prepare(this.query).get(...this.args as never[])??null) as T|null);}
    all<T>(){return Promise.resolve({results:sql.prepare(this.query).all(...this.args as never[]) as T[]});}
    run(){return Promise.resolve(sql.prepare(this.query).run(...this.args as never[]));}
  }
  const db={prepare:(query:string)=>new Stmt(query),batch:async(items:Stmt[])=>{
    sql.exec("BEGIN");
    try{for(const item of items)await item.run();sql.exec("COMMIT");return []}
    catch(error){sql.exec("ROLLBACK");throw error}
  }};
  const userId=id(),roleId=id();
  sql.prepare("INSERT INTO access_users VALUES(?,NULL,'active')").run(userId);
  sql.prepare("INSERT INTO access_roles VALUES(?,'founder','system','active')").run(roleId);
  sql.prepare("INSERT INTO access_role_assignments VALUES(?,?,?,'GLOBAL',NULL,'active','2020-01-01T00:00:00.000Z',NULL)").run(id(),userId,roleId);
  const actor={actorType:"founder" as const,subject:userId};
  const env={DB:db,APP_ENV:"development",STAFF_PASSWORD_PEPPER:secret} as unknown as Env;
  const call=(method:string,path="learning/missions",body?:unknown,idempotencyKey="qa-mission-history-01")=>
    executeFounderRequest(env,{method,path,...(body===undefined?{}:{body}),idempotencyKey},actor);
  return {sql,db,userId,roleId,call};
}
void test("PAP-1206: private Founder transport reads source History, rechecks authorization and redacts audit",async()=>{
  const x=founderSetup();
  const mission={code:"QA-HISTORY-01",name:"Audit QA",level:2,status:"ACTIVE",plsValue:5,category:"PINO Afterschool"};
  const created=await x.call("POST","learning/missions",mission);
  assert.equal(created.status,201);
  const missionId=(created.body as {data:{id:string}}).data.id;
  const updated=await x.call("PUT","learning/missions/"+missionId,{...mission,status:"INACTIVE",expectedVersion:1},"history-update");
  assert.equal(updated.status,200);
  const response=await x.call("GET","learning/missions/"+missionId+"/history?limit=1");
  if(response.status!==200)console.log("FOUNDER_HISTORY_DIAGNOSTIC",JSON.stringify(response).slice(0,1600));
  assert.equal(response.status,200);
  const page=(response.body as {data:{events:Array<{action:string;redacted:boolean}>,nextCursor:string|null}}).data;
  assert.equal(page.events.length,1);assert.equal(page.events[0]?.action,"Cập nhật Mission");
  assert.equal(page.events[0]?.redacted,true);assert.equal(typeof page.nextCursor,"string");
  const otherPage=await x.call("GET","learning/missions/"+missionId+"/history?limit=1&cursor="+encodeURIComponent(page.nextCursor!));
  assert.equal((otherPage.body as {data:{events:unknown[]}}).data.events.length,1);
  assert.equal(JSON.stringify(page).includes(x.userId),false);
  assert.equal((await x.call("GET","learning/missions/"+id()+"/history")).status,404);
  assert.equal((await x.call("GET","learning/missions/"+missionId+"/history?invalid=1")).status,400);
  x.sql.exec("UPDATE access_role_assignments SET status='removed'");
  assert.equal((await x.call("GET","learning/missions/"+missionId+"/history")).status,403);
});
