import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync,type SQLInputValue} from "node:sqlite";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import type {ProjectedOccurrence} from "../src/modules/delivery/domain/occurrence";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {ClassFirstOpeningStore} from "../src/modules/delivery/application/class-first-opening-store";
import {ClassFirstOpeningCommand} from "../src/modules/delivery/application/class-first-opening-command";

const id=<T extends string>(n:number)=>parseCanonicalId<T>("00000000-0000-7000-8000-"+String(n).padStart(12,"0"));
const center=id<"center">(1),other=id<"center">(2),klass=id<"running_class">(3),path=id<"path_program">(4),space=id(5),
  staff=id<"staff_member">(6),coworker=id<"staff_member">(7),template=id(8),assignment=id(9),assignment2=id(10);
const day="2026-11-14",at="2026-11-14T01:00:00.000Z";
const projected={status:"PROJECTED",occurrenceKey:klass+":"+day,runningClassId:klass,centerId:center,localDate:day,
  pathProgramId:path,timeZone:"Asia/Ho_Chi_Minh",runningClassVersion:1,
  utcInterval:{startsAt:at,endsAt:"2026-11-14T03:00:00.000Z"},localInterval:{startsAt:day+"T08:00",endsAt:day+"T10:00"}} as ProjectedOccurrence;
const upload={mimeType:"image/jpeg" as const,bytes:Uint8Array.of(255,216,255,224)};
const input={centerId:center,runningClassId:klass,localDate:day};
const principal={staffMemberId:staff} as AccessPrincipal;
function fixture(){
  const sql=new DatabaseSync(":memory:");
  sql.exec(`
    CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT,time_zone TEXT);
    CREATE TABLE learning_spaces(id TEXT PRIMARY KEY,center_id TEXT,status TEXT);
    CREATE TABLE running_classes(id TEXT PRIMARY KEY,center_id TEXT,learning_space_id TEXT,path_program_id TEXT,version INTEGER,status TEXT,weekday_iso INTEGER,window_starts_local TEXT,window_ends_local TEXT);
    CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,status TEXT);
    CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT);
    CREATE TABLE workforce_shift_templates(id TEXT PRIMARY KEY,status TEXT,scope_type TEXT,center_id TEXT,start_local_time TEXT,end_local_time TEXT);
    CREATE TABLE workforce_shift_assignments(id TEXT PRIMARY KEY,staff_member_id TEXT,center_id TEXT,work_date TEXT,shift_template_id TEXT,status TEXT,coverage_mode TEXT,effective_start_local TEXT,effective_end_local TEXT);
    CREATE TABLE workforce_running_class_responsibilities(shift_assignment_id TEXT,running_class_id TEXT,status TEXT,role_type TEXT);
    CREATE TABLE calendar_exclusions(center_id TEXT,status TEXT,starts_on_local_date TEXT,ends_before_local_date TEXT,scope_type TEXT,path_program_id TEXT,running_class_id TEXT);
    PRAGMA foreign_keys=ON;
  `);
  for(const p of ["../migrations/0180_workforce_reception_ready_receipts.sql","../test/fixtures/pap761-class-opening-schema.sql","../test/fixtures/pap765-opening-evidence-events-schema.sql"])
    sql.exec(readFileSync(new URL(p,import.meta.url),"utf8"));
  const run=(statement:string,...args:SQLInputValue[])=>sql.prepare(statement).run(...args);
  for(const c of [center,other])run("INSERT INTO centers VALUES(?,'active','Asia/Ho_Chi_Minh')",c);
  run("INSERT INTO learning_spaces VALUES(?,?,'ACTIVE')",space,center);
  run("INSERT INTO running_classes VALUES(?,?,?,?,1,'ACTIVE',6,'08:00','10:00')",klass,center,space,path);
  run("INSERT INTO workforce_shift_templates VALUES(?,'ACTIVE','GLOBAL',NULL,'07:00','12:00')",template);
  for(const [a,s,r] of [[assignment,staff,"TEACHER"],[assignment2,coworker,"TEACHING_ASSISTANT"]] as const){
    run("INSERT INTO workforce_staff_members VALUES(?,'active')",s);
    run("INSERT INTO workforce_shift_assignments VALUES(?,?,?,?,?,'ACTIVE','FULL_SHIFT',?,?)",a,s,center,day,template,day+"T07:00",day+"T12:00");
    run("INSERT INTO workforce_running_class_responsibilities VALUES(?,?,'ACTIVE',?)",a,klass,r);
  }
  type Stmt={statement:string,args:SQLInputValue[]};
  const db={
    prepare(statement:string){return{bind(...args:SQLInputValue[]){return{statement,args,first:()=>Promise.resolve(sql.prepare(statement).get(...args)??null)};}};},
    batch(stmts:Stmt[]){
      sql.exec("BEGIN IMMEDIATE");
      try{
        const results=stmts.map(({statement,args})=>{
          const q=sql.prepare(statement);
          return statement.trimStart().startsWith("INSERT")?{success:true,meta:{changes:Number(q.run(...args).changes)},results:[]}:
            {success:true,meta:{changes:0},results:q.all(...args)};
        });
        sql.exec("COMMIT");return Promise.resolve(results);
      }catch(e){sql.exec("ROLLBACK");return Promise.reject(e instanceof Error?e:new Error(String(e)));}
    }
  } as unknown as D1Database;
  const objects=new Map<string,unknown>();let puts=0;
  const bucket={
    put:(key:string,bytes:Uint8Array,options:R2PutOptions)=>{
      puts++;
      if(objects.has(key))return Promise.resolve(null);
      const object={size:bytes.length,etag:"etag",version:"v1",httpMetadata:options.httpMetadata,customMetadata:options.customMetadata};
      objects.set(key,object);return Promise.resolve(object);
    },
    head:(key:string)=>Promise.resolve(objects.get(key)??null),
  } as unknown as Pick<R2Bucket,"put"|"head">;
  const store=new ClassFirstOpeningStore(db,bucket,"private");
  const resolver={resolve:()=>Promise.resolve(projected)};
  const build=(auth:(p:AccessPrincipal,o:ProjectedOccurrence)=>Promise<void>=()=>Promise.resolve())=>
    new ClassFirstOpeningCommand(auth,resolver,store,()=>new Date(at),bucket,"private");
  return {sql,run,store,build,puts:()=>puts,count:()=>sql.prepare("SELECT COUNT(*) n FROM delivery_class_opening_receipts").get()?.n,
    events:()=>sql.prepare("SELECT COUNT(*) n FROM delivery_opening_evidence_events").get()?.n};
}
void test("PAP-761 first OPEN and initial photo commit together; no-photo bypass and co-staff replay never PUT",async()=>{
  const {sql,store,build,count,events,puts}=fixture();
  try{
    assert.equal(await build().confirm(principal,input),null);
    assert.equal(await store.persistAdmitted(projected,staff,at),null);
    assert.equal(count(),0);assert.equal(events(),0);assert.equal(puts(),0);
    const first=await build().confirm(principal,{...input,photo:upload});
    assert.equal(first?.outcome,"CREATED");
    assert.equal(first?.receipt.source,"DELIVERY_COMMITTED_OPEN");
    const replay=await build().confirm({staffMemberId:coworker} as AccessPrincipal,{...input,photo:upload});
    assert.equal(replay?.outcome,"REPLAYED");
    assert.deepEqual(replay?.receipt,first?.receipt);
    assert.equal(count(),1);assert.equal(events(),1);assert.equal(puts(),1);
    assert.equal(sql.prepare("SELECT actor_staff_id FROM delivery_opening_evidence_events").get()?.actor_staff_id,staff);
    assert.throws(()=>sql.exec("UPDATE delivery_class_opening_receipts SET opened_at=opened_at"),/CLASS_OPENING_IMMUTABLE/);
    assert.throws(()=>sql.exec("DELETE FROM delivery_class_opening_receipts"),/CLASS_OPENING_IMMUTABLE/);
  }finally{sql.close();}
});
void test("PAP-761 stale projection, cancellation, wrong Center or date cannot create or replay",async()=>{
  const {sql,run,store,build,count,puts}=fixture();
  try{
    assert.equal(await store.canPersistAdmitted({...projected,status:"EXCLUDED"},staff,at),false);
    assert.equal(await store.canPersistAdmitted({...projected,centerId:other},staff,at),false);
    assert.equal(await store.canPersistAdmitted(projected,staff,"2026-11-13T01:00:00.000Z"),false);
    run("UPDATE running_classes SET version=2");
    assert.equal(await build().confirm(principal,{...input,photo:upload}),null);
    run("UPDATE running_classes SET version=1");
    run("INSERT INTO calendar_exclusions VALUES(?,'ACTIVE',?,'2026-11-15','HOUSE',NULL,NULL)",center,day);
    assert.equal(await build().confirm(principal,{...input,photo:upload}),null);
    assert.equal(puts(),0);
    run("DELETE FROM calendar_exclusions");
    assert.equal((await build().confirm(principal,{...input,photo:upload}))?.outcome,"CREATED");
    run("UPDATE workforce_running_class_responsibilities SET status='CANCELLED'");
    assert.equal(await build().confirm(principal,input),null);
    assert.equal(count(),1);
  }finally{sql.close();}
});
void test("PAP-761 rejected permission and assignment revoked during upload cannot OPEN",async()=>{
  const {sql,run,build,count,events,puts}=fixture();
  try{
    await assert.rejects(build(()=>Promise.reject(new Error("WRITE_DENIED"))).confirm(principal,{...input,photo:upload}),/WRITE_DENIED/);
    assert.equal(await build().confirm(principal,{...input,centerId:other,photo:upload}),null);
    assert.equal(puts(),0);
    const command=build(()=>{if(puts())run("UPDATE workforce_running_class_responsibilities SET status='CANCELLED'");return Promise.resolve();});
    assert.equal(await command.confirm(principal,{...input,photo:upload}),null);
    assert.equal(puts(),1);assert.equal(count(),0);assert.equal(events(),0);
  }finally{sql.close();}
});
void test("PAP-761 failure of initial evidence insert rolls back OPEN itself",async()=>{
  const {sql,build,count,events,puts}=fixture();
  try{
    sql.exec("CREATE TRIGGER fail_initial_photo BEFORE INSERT ON delivery_opening_evidence_events BEGIN SELECT RAISE(ABORT,'TEST_EVIDENCE_FAILURE'); END;");
    await assert.rejects(build().confirm(principal,{...input,photo:upload}),/TEST_EVIDENCE_FAILURE/);
    assert.equal(count(),0);assert.equal(events(),0);assert.equal(puts(),1);
  }finally{sql.close();}
});

void test("PAP-2156 diagnostic reason is self-scoped and never grants admission",async()=>{
 const {sql,run,store,count,events,puts}=fixture();
 try{
  assert.equal(await store.denialReason(projected,staff,at),null);
  run("UPDATE workforce_running_class_responsibilities SET status='CANCELLED' WHERE shift_assignment_id=?",assignment);
  assert.equal(await store.canPersistAdmitted(projected,staff,at),false);
  assert.equal(await store.denialReason(projected,staff,at),"CLASS_OPENING_NOT_ASSIGNED");
  assert.equal(await store.denialReason(projected,coworker,at),null);
  assert.equal(await store.denialReason({...projected,centerId:other},staff,at),null);
  assert.equal(await store.denialReason({...projected,runningClassVersion:2},staff,at),null);
  assert.equal(await store.denialReason(projected,staff,"2026-11-13T01:00:00.000Z"),null);
  run("UPDATE workforce_running_class_responsibilities SET status='ACTIVE' WHERE shift_assignment_id=?",assignment);
  run("UPDATE workforce_shift_assignments SET coverage_mode='CUSTOM_RANGE',effective_end_local=? WHERE id=?",day+"T09:00",assignment);
  assert.equal(await store.canPersistAdmitted(projected,staff,at),true);
  assert.equal(await store.denialReason(projected,staff,at),null);
  run("UPDATE workforce_shift_assignments SET effective_end_local=effective_start_local WHERE id=?",assignment);
  assert.equal(await store.canPersistAdmitted(projected,staff,at),false);
  assert.equal(await store.denialReason(projected,staff,at),"CLASS_OPENING_SHIFT_COVERAGE");
  run("UPDATE workforce_shift_assignments SET coverage_mode='CLASSROOM_TIME',effective_end_local=work_date||'T12:00' WHERE id=?",assignment);
  assert.equal(await store.denialReason(projected,staff,at),null);
  assert.equal(count(),0);assert.equal(events(),0);assert.equal(puts(),0);
 }finally{sql.close();}
});

void test("PAP-2913 custom hours outside class do not replace active Teacher authorization",async()=>{
  const {sql,run,store,build,count,events,puts}=fixture();
  try{
    run("UPDATE workforce_shift_assignments SET coverage_mode='CUSTOM_RANGE',effective_start_local=?,effective_end_local=? WHERE id=?",day+"T13:00",day+"T14:00",assignment);
    assert.equal(await store.canPersistAdmitted(projected,staff,at),true);
    assert.equal(await store.denialReason(projected,staff,at),null);
    run("UPDATE workforce_running_class_responsibilities SET status='CANCELLED' WHERE shift_assignment_id=?",assignment);
    assert.equal(await store.canPersistAdmitted(projected,staff,at),false);
    assert.equal(await store.denialReason(projected,staff,at),"CLASS_OPENING_NOT_ASSIGNED");
    assert.equal(await build().confirm(principal,{...input,photo:upload}),null);
    assert.equal(count(),0);assert.equal(puts(),0);
    run("UPDATE workforce_running_class_responsibilities SET status='ACTIVE' WHERE shift_assignment_id=?",assignment);
    const result=await build().confirm(principal,{...input,photo:upload});
    assert.equal(result?.outcome,"CREATED");
    assert.equal(count(),1);assert.equal(events(),1);assert.equal(puts(),1);
  }finally{sql.close();}
});
