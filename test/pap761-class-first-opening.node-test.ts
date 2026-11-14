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
function fixture(){
  const sql=new DatabaseSync(":memory:");
  sql.exec(`
    CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT,time_zone TEXT);
    CREATE TABLE learning_spaces(id TEXT PRIMARY KEY,center_id TEXT,status TEXT);
    CREATE TABLE running_classes(id TEXT PRIMARY KEY,center_id TEXT,learning_space_id TEXT,path_program_id TEXT,version INTEGER,status TEXT,weekday_iso INTEGER,window_starts_local TEXT,window_ends_local TEXT);
    CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,status TEXT);
    CREATE TABLE workforce_shift_templates(id TEXT PRIMARY KEY,status TEXT,scope_type TEXT,center_id TEXT,start_local_time TEXT,end_local_time TEXT);
    CREATE TABLE workforce_shift_assignments(id TEXT PRIMARY KEY,staff_member_id TEXT,center_id TEXT,work_date TEXT,shift_template_id TEXT,status TEXT,coverage_mode TEXT,effective_start_local TEXT,effective_end_local TEXT);
    CREATE TABLE workforce_running_class_responsibilities(shift_assignment_id TEXT,running_class_id TEXT,status TEXT,role_type TEXT);
    CREATE TABLE calendar_exclusions(center_id TEXT,status TEXT,starts_on_local_date TEXT,ends_before_local_date TEXT,scope_type TEXT,path_program_id TEXT,running_class_id TEXT);
    PRAGMA foreign_keys=ON;
  `);
  sql.exec(readFileSync(new URL("../test/fixtures/pap761-class-opening-schema.sql",import.meta.url),"utf8"));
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
    prepare(statement:string){return{bind(...args:SQLInputValue[]){return{statement,args};}};},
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
  return {sql,run,store:new ClassFirstOpeningStore(db),count:()=>sql.prepare("SELECT COUNT(*) n FROM delivery_class_opening_receipts").get()?.n};
}
void test("PAP-761 first OPEN is one immutable occurrence receipt; co-staff replay retains original actor",async()=>{
  const {sql,store,count}=fixture();
  try{
    assert.equal(count(),0);
    const first=await store.persistAdmitted(projected,staff,at);
    assert.equal(first?.outcome,"CREATED");
    assert.equal(first?.receipt.source,"DELIVERY_COMMITTED_OPEN");
    const replay=await store.persistAdmitted(projected,coworker,"2026-11-14T02:00:00.000Z");
    assert.equal(replay?.outcome,"REPLAYED");
    assert.deepEqual(replay?.receipt,first?.receipt);
    assert.equal(count(),1);
    assert.throws(()=>sql.exec("UPDATE delivery_class_opening_receipts SET opened_at=opened_at"),/CLASS_OPENING_IMMUTABLE/);
    assert.throws(()=>sql.exec("DELETE FROM delivery_class_opening_receipts"),/CLASS_OPENING_IMMUTABLE/);
  }finally{sql.close();}
});
void test("PAP-761 stale roster projection, cancelled responsibility or wrong work date cannot create or replay",async()=>{
  const {sql,run,store,count}=fixture();
  try{
    assert.equal(await store.persistAdmitted({...projected,status:"EXCLUDED"},staff,at),null);
    assert.equal(await store.persistAdmitted({...projected,centerId:other},staff,at),null);
    assert.equal(await store.persistAdmitted(projected,staff,"2026-11-13T01:00:00.000Z"),null);
    run("UPDATE running_classes SET version=2");
    assert.equal(await store.persistAdmitted(projected,staff,at),null);
    run("UPDATE running_classes SET version=1");
    run("INSERT INTO calendar_exclusions VALUES(?,'ACTIVE',?,'2026-11-15','HOUSE',NULL,NULL)",center,day);
    assert.equal(await store.persistAdmitted(projected,staff,at),null);
    run("DELETE FROM calendar_exclusions");
    assert.equal((await store.persistAdmitted(projected,staff,at))?.outcome,"CREATED");
    run("UPDATE workforce_running_class_responsibilities SET status='CANCELLED'");
    assert.equal(await store.persistAdmitted(projected,staff,at),null);
    assert.equal(count(),1);
  }finally{sql.close();}
});
void test("PAP-761 independent write authorization required; cross-center command never writes",async()=>{
  const {sql,store,count}=fixture();
  try{
    const principal={staffMemberId:staff} as AccessPrincipal;
    const resolver={resolve:()=>Promise.resolve(projected)};
    const request={centerId:center,runningClassId:klass,localDate:day};
    const denied=new ClassFirstOpeningCommand(()=>Promise.reject(new Error("WRITE_DENIED")),resolver,store,()=>new Date(at));
    await assert.rejects(denied.confirm(principal,request),/WRITE_DENIED/);
    const allowed=new ClassFirstOpeningCommand(()=>Promise.resolve(),resolver,store,()=>new Date(at));
    assert.equal(await allowed.confirm(principal,{...request,centerId:other}),null);
    assert.equal(count(),0);
    assert.equal((await allowed.confirm(principal,request))?.outcome,"CREATED");
    assert.equal(count(),1);
  }finally{sql.close();}
});
