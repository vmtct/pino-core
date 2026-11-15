// PAP-1990 / PAP-1956: actual prior payroll migrations + local unnumbered SQL.
import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
const at="2026-11-14T00:00:00Z",later="2026-11-14T01:00:00Z";
const sql=name=>readFileSync(new URL("../migrations/"+name,import.meta.url),"utf8");
const candidate=readFileSync(new URL("../migrations/0182_payroll_period_cancellations.sql",import.meta.url),"utf8");
function fixture(){
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE access_users(id TEXT PRIMARY KEY); CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE payroll_daily_edit_locks(settlement_id TEXT,center_id TEXT,staff_member_id TEXT,work_date TEXT);");
 db.exec("INSERT INTO centers VALUES('A','active'),('B','active'),('C','inactive'); INSERT INTO access_users VALUES('u'); INSERT INTO workforce_staff_members VALUES('s','active');");
 for(const f of ["0124_payroll_manual_periods.sql","0127_payroll_staff_settlements.sql","0132_payroll_staff_adjustments.sql"]) db.exec(sql(f));
 insert(db,"old","A","2026-08-01","2026-08-31");
 db.exec("UPDATE payroll_periods SET status='ARCHIVED' WHERE id='old'");
 insert(db,"p","A");
 insert(db,"b","B");
 db.exec(candidate);
 return db;
}
function insert(db,id,center="A",start="2026-09-01",end="2026-09-30"){
 db.prepare("INSERT INTO payroll_periods(id,center_id,name,start_date,end_date,created_idempotency_key,created_input_json,created_by_user_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
 .run(id,center,id,start,end,"create-key-"+id,"{}","u",at);
}
function cancel(db,id="p",center="A",version=1,key="cancel-key-01"){
 return db.prepare("INSERT INTO payroll_period_cancellations(period_id,center_id,previous_version,idempotency_key,canceled_by_user_id,canceled_at) VALUES(?,?,?,?,?,?)").run(id,center,version,key,"u",later);
}
function row(db,id="p"){return db.prepare("SELECT status,version,updated_at,updated_by_user_id,start_date,end_date FROM payroll_periods WHERE id=?").get(id);}
function receipts(db){return db.prepare("SELECT count(*) n FROM payroll_period_cancellations").get().n;}
function adjustment(db,id="p"){
 db.prepare("INSERT INTO payroll_period_staff_adjustments(id,period_id,center_id,staff_member_id,amount_minor,reason,idempotency_key,created_by_user_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
 .run("a",id,"A","s",100,"test adjustment","adjust-key-01","u",at);
}
function finalize(db,id="p"){
 db.prepare("INSERT INTO payroll_staff_settlements(id,period_id,center_id,staff_member_id,period_version,period_start_date,period_end_date,snapshot_json,amount_minor,source_fingerprint,acknowledged_warnings_json,finalize_idempotency_key,finalized_by_user_id,finalized_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
 .run("settle",id,"A","s",1,"2026-09-01","2026-09-30",JSON.stringify({days:[],adjustments:[],adjustmentsMinor:0,amountMinor:0}),0,"a".repeat(64),"[]","finalize-key","u",at);
}
test("cancel atomic archive, version, audit metadata and new interval reuse",()=>{
 const db=fixture();cancel(db);
 assert.deepEqual({...row(db)},{status:"ARCHIVED",version:2,updated_at:later,updated_by_user_id:"u",start_date:"2026-09-01",end_date:"2026-09-30"});
 assert.equal(receipts(db),1);insert(db,"new","A");
 assert.throws(()=>insert(db,"overlap"),/OVERLAP/);
 assert.throws(()=>db.exec("DELETE FROM payroll_periods WHERE id='p'"),/DELETE_FORBIDDEN/);
 assert.throws(()=>db.exec("UPDATE payroll_periods SET status='ACTIVE' WHERE id='p'"),/IMMUTABLE/);
 assert.throws(()=>db.exec("UPDATE payroll_period_cancellations SET previous_version=2 WHERE period_id='p'"),/IMMUTABLE/);
 assert.throws(()=>db.exec("DELETE FROM payroll_period_cancellations WHERE period_id='p'"),/IMMUTABLE/);
 assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);db.close();
});
test("historical archive without receipt reserves range and cannot be canceled",()=>{
 const db=fixture();
 assert.throws(()=>cancel(db,"old"),/CANCEL_CONFLICT/);
 assert.throws(()=>insert(db,"old-overlap","A","2026-08-31","2026-09-01"),/OVERLAP/);
 assert.equal(receipts(db),0);db.close();
});
test("stale CAS, wrong Center, inactive Center, unknown ID and repeat all deny",()=>{
 const db=fixture();insert(db,"inactive","C");
 for(const [id,center,v] of [["p","A",2],["p","B",1],["inactive","C",1],["unknown","A",1]])assert.throws(()=>cancel(db,id,center,v),/CANCEL_CONFLICT/);
 assert.equal(receipts(db),0);cancel(db);
 assert.throws(()=>cancel(db),/CANCEL_CONFLICT/);
 assert.equal(receipts(db),1);assert.equal(row(db,"b").status,"ACTIVE");db.close();
});
test("adjustment before cancel blocks and cancellation before adjustment blocks",()=>{
 let db=fixture();adjustment(db);assert.throws(()=>cancel(db),/CANCEL_CONFLICT/);assert.equal(row(db).status,"ACTIVE");db.close();
 db=fixture();cancel(db);assert.throws(()=>adjustment(db),/ADJUSTMENT_SCOPE_LOCKED/);db.close();
});
test("finalization before cancel blocks even without lock and cancellation before finalize blocks",()=>{
 let db=fixture();finalize(db);assert.throws(()=>cancel(db),/CANCEL_CONFLICT/);assert.equal(row(db).status,"ACTIVE");
 assert.equal(db.prepare("SELECT count(*) n FROM payroll_staff_settlements").get().n,1);db.close();
 db=fixture();cancel(db);assert.throws(()=>finalize(db),/SETTLEMENT_PERIOD_STALE/);db.close();
});
test("update overlap excludes canceled range but still rejects uncanceled active or historical ranges",()=>{
 const db=fixture();insert(db,"later","A","2026-10-01","2026-10-31");cancel(db);
 db.exec("UPDATE payroll_periods SET start_date='2026-09-01' WHERE id='later'");
 assert.equal(row(db,"later").start_date,"2026-09-01");
 assert.throws(()=>db.exec("UPDATE payroll_periods SET start_date='2026-08-31' WHERE id='later'"),/OVERLAP/);db.close();
});
test("receipt and archived transition roll back together when enclosing batch fails",()=>{
 const db=fixture();db.exec("BEGIN");cancel(db);db.exec("ROLLBACK");
 assert.equal(receipts(db),0);assert.equal(row(db).status,"ACTIVE");assert.equal(row(db).version,1);
 assert.throws(()=>insert(db,"still-overlap"),/OVERLAP/);db.close();
});

// Exercise real service SQL/transaction semantics against synthetic SQLite; mocked access only.
import {PayrollPeriodCancellationService} from "../src/modules/workforce/application/payroll-period-cancellation-service.ts";
import {createRequestContext} from "../src/app/request-context.ts";
import {DomainError} from "../src/platform/errors/domain-error.ts";
import {ErrorCode} from "../src/platform/errors/error-codes.ts";
function serviceFixture(){
 const sql=fixture();
 sql.exec("CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER);");
 const d1={
  prepare(statement){return {bind(...values){return {statement,values,first:async()=>sql.prepare(statement).get(...values)??null};}};},
  async batch(statements){
   sql.exec("BEGIN IMMEDIATE");
   try{const result=statements.map(s=>({meta:{changes:Number(sql.prepare(s.statement).run(...s.values).changes)}}));sql.exec("COMMIT");return result;}
   catch(e){sql.exec("ROLLBACK");throw e;}
  }
 };
 let permit=true;
 const calls=[];
 const access={authorizeSurface:async(_p,surface,scope)=>{calls.push([surface,scope.centerId]);},
  authorize:async(_p,permission,scope)=>{calls.push([permission,scope.centerId]);if(!permit)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"denied",category:"forbidden",httpStatus:403});}};
 const service=new PayrollPeriodCancellationService(d1,access,()=>new Date(later));
 const principal={userId:"u"};
 const act=(id="p",version=1,key="service-cancel-01",center="A",actor=principal)=>service.cancel(createRequestContext("development"),actor,center,id,version,key);
 return {sql,act,calls,deny:()=>{permit=false;}};
}
test("service executes receipt and audit once, retries same actor/version/key, denies changed key payload",async()=>{
 const f=serviceFixture();
 const result=await f.act();
 assert.deepEqual(result,{id:"p",centerId:"A",status:"CANCELLED",version:2,canceledAt:new Date(later).toISOString()});
 assert.deepEqual(await f.act(),result);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM audit_events WHERE action='PAYROLL_PERIOD_CANCELLED'").get().n,1);
 await assert.rejects(f.act("p",2),/IDEMPOTENCY_MISMATCH/);
 await assert.rejects(f.act("other",1),/IDEMPOTENCY_MISMATCH/);
 await assert.rejects(f.act("p",1,"service-cancel-01","A",{userId:"other"}),/IDEMPOTENCY_MISMATCH/);
 assert.deepEqual(f.calls.slice(0,3),[["BO","A"],["payroll.period.view","A"],["payroll.period.manage","A"]]);
 f.deny();await assert.rejects(f.act(),/denied/);f.sql.close();
});
test("service rolls back canceled state when audit insertion fails",async()=>{
 const f=serviceFixture();
 f.sql.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'test audit failure'); END;");
 await assert.rejects(f.act(),/storage unavailable/);
 assert.equal(receipts(f.sql),0);assert.equal(row(f.sql).status,"ACTIVE");
 f.sql.exec("DROP TRIGGER fail_audit");
 assert.equal((await f.act()).version,2);f.sql.close();
});
test("service denies missing Center record, stale version and malformed key without writes",async()=>{
 const f=serviceFixture();
 await assert.rejects(f.act("p",1,"service-other-center","B"),/not found/);
 await assert.rejects(f.act("p",2),/CANCEL_CONFLICT/);
 await assert.rejects(f.act("p",1,"x"),/Invalid cancellation/);
 assert.equal(receipts(f.sql),0);assert.equal(row(f.sql).status,"ACTIVE");f.sql.close();
});
test("receipt cannot be silently replaced by another period using the same key",()=>{
 const db=fixture();cancel(db);insert(db,"new");
 assert.throws(()=>db.prepare("INSERT OR REPLACE INTO payroll_period_cancellations(period_id,center_id,previous_version,idempotency_key,canceled_by_user_id,canceled_at) VALUES(?,?,?,?,?,?)").run("new","A",1,"cancel-key-01","u",later),/CANCEL_CONFLICT/);
 assert.equal(receipts(db),1);assert.equal(row(db,"new").status,"ACTIVE");
 db.close();
});

import {cancellationMetadata,enrichCancellationPage} from "../src/modules/workforce/application/payroll-period-cancellation-projection.ts";
import {dispatchPayrollPeriodCancelCandidate} from "../src/transport/bo/payroll-period-cancel-candidate.ts";
const projection=(id="p",centerId="A",status="ACTIVE",version=1,canEdit=true)=>({id,centerId,status,version,canEdit,dateLocked:false});
function queryDb(sql,onQuery=()=>{}){return {prepare(statement){onQuery();return {bind(...values){return {first:async()=>sql.prepare(statement).get(...values)??null,all:async()=>({success:true,results:sql.prepare(statement).all(...values)})};}};}};}
test("read projection is Center/version scoped, explicit permission and financial evidence controls cancel",async()=>{
 const sql=fixture(),db=queryDb(sql);
 assert.equal((await cancellationMetadata(db,projection())).canCancel,true);
 assert.equal((await cancellationMetadata(db,projection("p","A","ACTIVE",1,false))).canCancel,false);
 await assert.rejects(cancellationMetadata(db,projection("p","B")),/READ_STALE/);
 await assert.rejects(enrichCancellationPage(db,{centerId:"B",data:[projection()]}),/SCOPE_MISMATCH/);
 adjustment(sql);
 assert.equal((await cancellationMetadata(db,projection())).canCancel,false);
 assert.deepEqual((await cancellationMetadata(db,projection("old","A","ARCHIVED",1))).canceledAt,null);
 sql.close();
});
test("read projection identifies exact canceled receipt; stale pre-cancel read denied",async()=>{
 const sql=fixture(),db=queryDb(sql);cancel(sql);
 await assert.rejects(cancellationMetadata(db,projection()),/READ_STALE/);
 const read=await cancellationMetadata(db,projection("p","A","ARCHIVED",2));
 assert.equal(read.canceledAt,later);assert.equal(read.canCancel,false);
 sql.close();
});
test("cancel transport denies method/scope/invalid CAS before touching service",async()=>{
 const id="0199f001-0000-7000-8000-000000000001",center="0199f001-0000-7000-8000-000000000002";
 const base={method:"POST",path:"workforce/payroll/periods/"+id+"/cancel?centerId="+center,resource:{centerId:center},body:{centerId:center,expectedVersion:1},idempotencyKey:"test-key-01"};
 const invoke=r=>dispatchPayrollPeriodCancelCandidate({},createRequestContext("development"),{},{},r);
 assert.equal(await invoke({...base,path:"workforce/payroll/periods/all/cancel"}),null);
 await assert.rejects(invoke({...base,method:"DELETE"}),/POST required/);
 for(const r of [{...base,resource:{centerId:id}},{...base,path:base.path+"&centerId="+center},{...base,body:{centerId:center,expectedVersion:0}},{...base,body:{centerId:center,expectedVersion:1,force:true}},{...base,idempotencyKey:"bad"}])
  await assert.rejects(invoke(r),/Invalid payroll period cancellation/);
});

test("page projection uses one query, preserves input order and rejects missing/stale/duplicate rows",async()=>{
 const sql=fixture();let calls=0;const db=queryDb(sql,()=>calls++);
 const rows=[projection("old","A","ARCHIVED",1),projection()];
 const page=await enrichCancellationPage(db,{centerId:"A",data:rows});
 assert.equal(calls,1);
 assert.deepEqual(page.data.map(r=>[r.id,r.canCancel]),[["old",false],["p",true]]);
 await assert.rejects(enrichCancellationPage(db,{centerId:"A",data:[projection(),projection()]}),/PAGE_INVALID/);
 await assert.rejects(enrichCancellationPage(db,{centerId:"A",data:[projection("missing")]}),/READ_STALE/);
 await assert.rejects(enrichCancellationPage(db,{centerId:"A",data:[projection("p","A","ACTIVE",2)]}),/READ_STALE/);
 const before=calls;
 assert.deepEqual((await enrichCancellationPage(db,{centerId:"A",data:[]})).data,[]);
 assert.equal(calls,before);
 sql.close();
});

test("full 100-row page stays within bind budget and does not include foreign Center data",async()=>{
 const sql=fixture();let calls=0;const db=queryDb(sql,()=>calls++);const data=[projection()];
 for(let i=0;i<99;i++){
  const day=new Date(Date.UTC(2027,0,i+1)).toISOString().slice(0,10),id="page-"+i;
  insert(sql,id,"A",day,day);data.unshift(projection(id));
 }
 const page=await enrichCancellationPage(db,{centerId:"A",data});
 assert.equal(calls,1);assert.equal(page.data.length,100);
 assert.deepEqual(page.data.map(r=>r.id),data.map(r=>r.id));
 assert.ok(page.data.every(r=>r.canCancel));
 await assert.rejects(enrichCancellationPage(db,{centerId:"A",data:[...data,projection("old","A","ARCHIVED")]}),/PAGE_INVALID/);
 await assert.rejects(enrichCancellationPage(db,{centerId:"A",data:[projection("b")]}),/READ_STALE/);
 sql.close();
});
