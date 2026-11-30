import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync,type SQLInputValue} from "node:sqlite";
import {ReceptionBypassFactReaderCandidate,type ReceptionOccurrenceKey} from "../src/modules/workforce/infrastructure/reception-bypass-fact-reader-candidate";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import type {RequestContext} from "../src/app/request-context";
const id=<T extends string>(n:number)=>parseCanonicalId<T>("00000000-0000-7000-8000-"+String(n).padStart(12,"0"));
const center=id<"center">(1),other=id<"center">(2),staff=id(3),actor=id<"access_user">(4);
const day="2026-11-30",at=day+"T01:30:00.000Z",action="workforce.reception.enter_without_opening";
const context:RequestContext={environment:"development",requestId:id<"request">(5),actor:{actorType:"user",actorId:actor,subject:"synthetic"}};
const first:ReceptionOccurrenceKey={centerId:center,workDate:day,shiftTemplateId:id(6)},second:ReceptionOccurrenceKey={...first,shiftTemplateId:id(7)},empty:ReceptionOccurrenceKey={...first,workDate:"2026-12-01"};
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec("CREATE TABLE workforce_shift_assignments(id TEXT PRIMARY KEY,center_id TEXT,work_date TEXT,shift_template_id TEXT,staff_member_id TEXT,status TEXT);CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,actor_id TEXT,actor_type TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,action TEXT,payload_json TEXT);CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT,subject_id TEXT,result_json TEXT,completed_at TEXT,request_fingerprint TEXT);");
 let queries=0,checks=0,allowed=true,revokeAfter=false;
 const db={prepare(statement:string){return{bind(...args:SQLInputValue[]){return{all:()=>{queries++;return Promise.resolve({success:true,results:sql.prepare(statement).all(...args)});}};}};}} as unknown as D1Database;
 const reader=new ReceptionBypassFactReaderCandidate(db,(_ctx,scope)=>{checks++;if(!allowed||scope!==center||revokeAfter&&checks===2)return Promise.reject(Error("CENTER_DENIED"));return Promise.resolve();});
 const run=(statement:string,...args:SQLInputValue[])=>sql.prepare(statement).run(...args);
 async function record(key:ReceptionOccurrenceKey,n:number,options:{terminal?:boolean;badFingerprint?:boolean;missingReceipt?:boolean;assignment?:string}={}){
  const assignmentId=options.assignment??id(1000+n),eventId=id(2000+n),receiptId=id(3000+n);
  run("INSERT OR IGNORE INTO workforce_shift_assignments VALUES(?,?,?,?,?,'CANCELLED')",assignmentId,key.centerId,key.workDate,key.shiftTemplateId,staff);
  const payload={centerId:key.centerId,workDate:key.workDate,shiftTemplateId:key.shiftTemplateId,staffId:staff,assignmentId,readyStateAtEntry:"NOT_READY" as const};
  const receipt={eventId,occurredAt:at,actorId:actor,...payload};
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(["ENTER_WITHOUT_OPENING",actor,staff,key.centerId,key.workDate,key.shiftTemplateId,assignmentId])));
  const fingerprint=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
  run("INSERT INTO audit_events VALUES(?,?,?,'user','workforce_shift_assignment',?,'succeeded','development',?,?)",eventId,at,actor,assignmentId,options.terminal?"workforce.reception.enter_without_opening.cancel":action,JSON.stringify(payload));
  if(!options.missingReceipt)run("INSERT INTO command_receipts VALUES(?,?,?,?,?,?)",receiptId,action,assignmentId,JSON.stringify(receipt),at,options.badFingerprint?"0".repeat(64):fingerprint);
  return {kind:"ENTRY_AUDIT",receipt};
 }
 return {sql,reader,record,queries:()=>queries,checks:()=>checks,deny:()=>{allowed=false;},revoke:()=>{revokeAfter=true;}};
}
void test("PAP-2439 verifies multiple Reception occurrence keys with one query and exact historical facts",async()=>{
 const f=fixture();try{
  const a=await f.record(first,1),b=await f.record(second,2),c=await f.record(first,3);
  await f.record(first,4,{terminal:true});await f.record({...first,centerId:other},5);
  const result=await f.reader.listMany(context,center,[second,empty,first]);
  assert.deepEqual(result,[{key:second,facts:[b]},{key:empty,facts:[]},{key:first,facts:[a,c]}]);
  assert.equal(f.queries(),1);assert.equal(f.checks(),2);
  assert.deepEqual(await f.reader.list(context,first),[a,c]);
  assert.equal(f.queries(),2);
  await assert.rejects(f.reader.listMany(context,center,[first,first]),/INVALID_KEYS/);
  await assert.rejects(f.reader.listMany(context,center,[{...first,shiftTemplateId:6}] as unknown as ReceptionOccurrenceKey[]),/INVALID_KEYS/);
  await assert.rejects(f.reader.listMany(context,center,null as unknown as ReceptionOccurrenceKey[]),/INVALID_KEYS/);
  await assert.rejects(f.reader.listMany(context,center,[{...first,centerId:other}]),/INVALID_KEYS/);
  await assert.rejects(f.reader.listMany(context,center,[{...first,workDate:"2026-02-31"}]));
  await assert.rejects(f.reader.listMany(context,center,Array.from({length:51},(_,i)=>({...first,shiftTemplateId:id(4000+i)}))),/INVALID_KEYS/);
  f.deny();await assert.rejects(f.reader.listMany(context,center,[first]),/CENTER_DENIED/);
  assert.equal(f.queries(),2);
 }finally{f.sql.close();}
});
void test("PAP-2439 batch receipt verification fails the whole page, including after authorization revocation",async()=>{
 for(const bad of [{missingReceipt:true},{badFingerprint:true}]){const f=fixture();try{await f.record(first,1);await f.record(second,2,bad);await assert.rejects(f.reader.listMany(context,center,[first,second]),/UNVERIFIED/);}finally{f.sql.close();}}
 const f=fixture();try{await f.record(first,1);f.revoke();await assert.rejects(f.reader.listMany(context,center,[first,second]),/CENTER_DENIED/);assert.equal(f.queries(),1);assert.equal(f.checks(),2);}finally{f.sql.close();}
});
void test("PAP-2439 refuses per-occurrence overflow even with spare capacity in the batch",async()=>{
 const f=fixture();try{
  for(let i=0;i<201;i++)await f.record(first,10+i);
  await assert.rejects(f.reader.listMany(context,center,[first,empty]),/OVERFLOW/);
  assert.equal(f.queries(),1);
 }finally{f.sql.close();}
});

void test("PAP-2439 range discovery verifies every historical fact before pagination",async()=>{
 const f=fixture();try{
  const a=await f.record(first,1),b=await f.record(second,2),c=await f.record(empty,3);
  await f.record({...first,centerId:other},4);
  await f.record(first,5,{terminal:true});
  assert.deepEqual(await f.reader.listRange(context,center,day,day),[{key:first,facts:[a]},{key:second,facts:[b]}]);
  assert.equal(f.queries(),1);assert.equal(f.checks(),2);
  assert.deepEqual(await f.reader.listRange(context,center,empty.workDate),[{key:empty,facts:[c]}]);
  assert.deepEqual(await f.reader.listRange(context,center,"2026-12-02"),[]);
  await assert.rejects(f.reader.listRange(context,center,empty.workDate,day),/INVALID_KEYS/);
  await f.record(empty,6,{missingReceipt:true});
  await assert.rejects(f.reader.listRange(context,center),/UNVERIFIED/);
  assert.deepEqual(await f.reader.listRange(context,center,day,day),[{key:first,facts:[a]},{key:second,facts:[b]}]);
 }finally{f.sql.close();}
});
