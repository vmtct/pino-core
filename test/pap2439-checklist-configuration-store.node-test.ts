/** PAP-2439 / PAP-761 actual D1 repository over isolated SQLite rehearsal. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync,type SQLInputValue} from "node:sqlite";
import {readFileSync} from "node:fs";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import {OpeningChecklistConfigurationStore} from "../src/modules/delivery/application/opening-checklist-configuration-store";
import type {ChecklistOccurrence} from "../src/modules/delivery/domain/opening-checklist-contract";
const id=(n:number)=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
const center=parseCanonicalId<"center">(id(1)),other=parseCanonicalId<"center">(id(2)),klass=parseCanonicalId<"running_class">(id(3)),a=id(4),b=id(5),user=id(6),inactive=id(7);
const time="2026-11-30T00:40:00.000Z",actor={userId:user,changedAt:time};
const occurrence:ChecklistOccurrence={status:"PROJECTED",centerId:center,runningClassId:klass,localDate:"2026-11-30",occurrenceKey:klass+":2026-11-30",runningClassVersion:1};
type Stmt={statement:string;args:SQLInputValue[]};
function fixture(){
 const sql=new DatabaseSync(":memory:");sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);CREATE TABLE running_classes(id TEXT PRIMARY KEY,center_id TEXT NOT NULL REFERENCES centers(id),version INTEGER,status TEXT);CREATE TABLE access_users(id TEXT PRIMARY KEY,status TEXT);");
 sql.exec(readFileSync(new URL("./fixtures/pap2439-checklist-configuration-schema.sql",import.meta.url),"utf8"));
 const run=(statement:string,...args:SQLInputValue[])=>sql.prepare(statement).run(...args);
 run("INSERT INTO centers VALUES(?,'active'),(?,'active')",center,other);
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
 return {sql,run,store,count,race:(fn:()=>void)=>{beforeBatch=fn;},fail:()=>{failRead=true;}};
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
