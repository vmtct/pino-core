/** PAP-763 / Epic PAP-759: actual store SQL, local SQLite transaction fixture only. */
import {test} from "node:test";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {DatabaseSync,type SQLInputValue} from "node:sqlite";
import {ReceptionReadyCommand} from "../src/modules/workforce/application/reception-ready-command";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import {ReceptionReadyReceiptStore,type ReceptionReadyPersistenceInput} from "../src/modules/workforce/infrastructure/reception-ready-receipt-store";

const id = <T extends string>(n:number) => parseCanonicalId<T>(
  `00000000-0000-7000-8000-${String(n).padStart(12,"0")}`);
const center=id<"center">(1), other=id<"center">(2);
const template=id<"shift_template">(3), second=id<"shift_template">(4);
const staff=id<"staff_member">(5), coworker=id<"staff_member">(6);
const day="2026-11-14", at="2026-11-14T01:00:00.000Z";
function input(n=11,c=center,date=day,t=template,s=staff,receipt=21):ReceptionReadyPersistenceInput {
  const receiptId=id<"receipt">(receipt), photoId=id<"photo">(receipt+100), assetId=id<"asset">(receipt+200);
  return {
    firstPhoto:{receipt:{kind:"OPENING_PHOTO_CONFIRMED",source:"PRIVATE_MEDIA_REPOSITORY",
      receiptId:photoId,firstOpeningReceiptId:receiptId,centerId:c,submittedByStaffId:s,
      privateAssetId:assetId,submittedAt:date+"T00:59:00.000Z"},
      bucketIdentity:"private",objectKey:"delivery/opening-evidence/"+c+"/"+receiptId+"/"+assetId,
      mimeType:"image/jpeg",byteSize:512,etag:"etag",version:"v1",checksumSha256:"a".repeat(64)},
    slot:{kind:"WFM_SCHEDULED_RECEPTION_SLOT",key:{centerId:c,workDate:date,shiftTemplateId:t},
      templateScope:"GLOBAL",startLocalTime:"08:00",endLocalTime:"12:00",
      readyState:"NOT_READ",readyWriteAuthorization:"NOT_EVALUATED"},
    assignmentId:id<"shift_assignment">(n),staffId:s,receiptId:id<"receipt">(receipt),confirmedAt:date+"T01:00:00.000Z",
  };
}
function fixture() {
  const sql=new DatabaseSync(":memory:");
  sql.exec(`
    CREATE TABLE workforce_shift_templates(id TEXT PRIMARY KEY,scope_type TEXT,center_id TEXT,start_local_time TEXT,end_local_time TEXT,status TEXT DEFAULT 'ACTIVE');
    CREATE TABLE workforce_shift_assignments(id TEXT PRIMARY KEY,staff_member_id TEXT,center_id TEXT,work_date TEXT,shift_template_id TEXT,status TEXT,coverage_mode TEXT,effective_start_local TEXT,effective_end_local TEXT);
    CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,status TEXT);
    CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT,time_zone TEXT);
    CREATE TABLE workforce_shift_role_assignments(shift_assignment_id TEXT,status TEXT,role_type TEXT,target_type TEXT,target_id TEXT);

  `);
  sql.exec("PRAGMA foreign_keys=ON");
  sql.exec(readFileSync(new URL("../migrations/0180_workforce_reception_ready_receipts.sql",import.meta.url),"utf8"));
  const run=(s:string,...args:SQLInputValue[])=>sql.prepare(s).run(...args);
  for(const c of [center,other]) run("INSERT INTO centers VALUES(?,'active','Asia/Ho_Chi_Minh')",c);
  for(const s of [staff,coworker]) run("INSERT INTO workforce_staff_members VALUES(?,'active')",s);
  for(const t of [template,second]) run("INSERT INTO workforce_shift_templates(id,scope_type,center_id,start_local_time,end_local_time) VALUES(?,'GLOBAL',NULL,'08:00','12:00')",t);
  for(const a of [input(),input(12,center,day,template,coworker),input(13,other),
    input(14,center,"2026-11-15"),input(15,center,day,second)]) {
    const k=a.slot.key;
    run("INSERT INTO workforce_shift_assignments VALUES(?,?,?,?,?,'ACTIVE','FULL_SHIFT',?,?)",a.assignmentId,a.staffId,k.centerId,k.workDate,k.shiftTemplateId,k.workDate+"T08:00",k.workDate+"T12:00");
    run("INSERT INTO workforce_shift_role_assignments VALUES(?,'ACTIVE','FRONT_DESK','CENTER',?)",a.assignmentId,k.centerId);
  }
  type Statement={statement:string,args:SQLInputValue[]};
  const db={
    prepare(statement:string){return {bind(...args:SQLInputValue[]){return {statement,args,first:()=>Promise.resolve(sql.prepare(statement).get(...args)??null)};}};},
    batch(stmts:Statement[]){
      sql.exec("BEGIN IMMEDIATE");
      try{
        const results=stmts.map(({statement,args})=>{
          const query=sql.prepare(statement);
          if(statement.trimStart().startsWith("INSERT")){
            return {success:true,meta:{changes:Number(query.run(...args).changes)},results:[]};
          }
          return {success:true,meta:{changes:0},results:query.all(...args)};
        });
        sql.exec("COMMIT");
        return Promise.resolve(results);
      }catch(error){sql.exec("ROLLBACK");return Promise.reject(error instanceof Error ? error : new Error(String(error)));}
    },
  } as unknown as D1Database;
  const bucket={head:(key:string)=>{
    const [, ,c,openingReceiptId,privateAssetId]=key.split("/");
    const number=Number(privateAssetId?.slice(-12))-200;
    const a=number===21 ? input() : number===22 && c===center ?
      input(12,center,day,template,coworker,22) : input(11,center,day,template,staff,number);
    const staffId=number===22 && c===center ? coworker : a.staffId;
    return Promise.resolve({size:512,etag:"etag",version:"v1",httpMetadata:{contentType:"image/jpeg"},
      customMetadata:{source:"PAP-761/OPENING-EVIDENCE-V1",centerId:c,openingReceiptId,privateAssetId,
        staffId,receiptId:id<"photo">(number+100),contentSha256:"a".repeat(64)}});
  }} as unknown as Pick<R2Bucket,"head">;
  return {sql,db,run,store:new ReceptionReadyReceiptStore(db,bucket,"private"),count:()=>sql.prepare(
    "SELECT COUNT(*) n FROM workforce_reception_ready_receipts").get()?.n};
}

void test("PAP-763 same operation tuple replays original receipt across co-staff with original actor/time",async()=>{
  const {sql,store,count}=fixture();
  try{
    const first=await store.persistAdmitted(input());
    assert.equal(first?.outcome,"CREATED");
    const again=await store.persistAdmitted({...input(12,center,day,template,coworker,22),
      confirmedAt:"2026-11-14T02:00:00.000Z"});
    assert.equal(again?.outcome,"REPLAYED");
    assert.deepEqual(again?.receipt,first?.receipt);
    assert.equal(first?.receipt.opened_by_staff_id,staff);
    assert.equal(first?.receipt.opened_at,at);
    assert.equal(count(),1);
  }finally{sql.close();}
});
void test("PAP-763 reused global template is separate by Center/date and other templates",async()=>{
  const {sql,store,count}=fixture();
  try{
    for(const a of [input(),input(13,other,day,template,staff,22),
      input(14,center,"2026-11-15",template,staff,23),
      input(15,center,day,second,staff,24)]) {
      assert.equal((await store.persistAdmitted(a))?.outcome,"CREATED");
    }
    assert.equal(count(),4);
  }finally{sql.close();}
});
void test("PAP-763 revoked role or cancelled assignment cannot create or replay even if receipt exists",async()=>{
  const {sql,store,run,count}=fixture();
  try{
    assert.equal((await store.persistAdmitted(input()))?.outcome,"CREATED");
    run("UPDATE workforce_shift_role_assignments SET status='CANCELLED' WHERE shift_assignment_id=?",input().assignmentId);
    assert.equal(await store.persistAdmitted(input()),null);
    run("UPDATE workforce_shift_assignments SET status='CANCELLED' WHERE id=?",input(12).assignmentId);
    assert.equal(await store.persistAdmitted(input(12,center,day,template,coworker,22)),null);
    assert.equal(count(),1);
  }finally{sql.close();}
});
void test("PAP-763 active role target, staff, Center and historical template bounds rechecked",async()=>{
  const {sql,store,run,count}=fixture();
  try{
    assert.equal(await store.persistAdmitted(input(11,other)),null);
    run("UPDATE workforce_shift_role_assignments SET target_id=? WHERE shift_assignment_id=?",other,input().assignmentId);
    assert.equal(await store.persistAdmitted(input()),null);
    run("UPDATE workforce_shift_role_assignments SET target_id=? WHERE shift_assignment_id=?",center,input().assignmentId);
    run("UPDATE workforce_staff_members SET status='inactive' WHERE id=?",staff);
    assert.equal(await store.persistAdmitted(input()),null);
    run("UPDATE workforce_staff_members SET status='active' WHERE id=?",staff);
    run("UPDATE centers SET status='inactive' WHERE id=?",center);
    assert.equal(await store.persistAdmitted(input()),null);
    run("UPDATE centers SET status='active' WHERE id=?",center);
    run("UPDATE workforce_shift_templates SET end_local_time='13:00' WHERE id=?",template);
    assert.equal(await store.persistAdmitted(input()),null);
    assert.equal(count(),0);
  }finally{sql.close();}
});
void test("PAP-763 different-slot receipt ID collision fails instead of suppressing error",async()=>{
  const {sql,store,count}=fixture();
  try{
    await store.persistAdmitted(input());
    await assert.rejects(store.persistAdmitted(input(13,other)),/UNIQUE/);
    assert.equal(count(),1);
    assert.equal((await store.persistAdmitted(input(13,other,day,template,staff,22)))?.outcome,"CREATED");
  }finally{sql.close();}
});
void test("PAP-763 invalid canonical actor or clock rejected before persistence",async()=>{
  const {sql,store,count}=fixture();
  try{
    await assert.rejects(store.persistAdmitted({...input(),staffId:"client-name"}),/Invalid trusted/);
    await assert.rejects(store.persistAdmitted({...input(),confirmedAt:"2026-02-30T01:00:00.000Z"}),/Invalid trusted/);
    assert.equal(count(),0);
  }finally{sql.close();}
});

void test("PAP-1982 rehearsal SQL preserves first receipt and prevents orphan or invalid historical facts",async()=>{
  const {sql,store,run,count}=fixture();
  try{
    assert.equal((await store.persistAdmitted(input()))?.outcome,"CREATED");
    assert.throws(()=>run("UPDATE workforce_reception_ready_receipts SET opened_by_staff_id=?",coworker),/IMMUTABLE/);
    assert.throws(()=>run("DELETE FROM workforce_reception_ready_receipts"),/IMMUTABLE/);
    assert.throws(()=>run("DELETE FROM workforce_staff_members WHERE id=?",staff),/FOREIGN KEY/);
    const append=(c:string,t:string,s:string,date:string,time:string,start:string,end:string)=>
      run("INSERT INTO workforce_reception_ready_receipts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",id<"receipt">(99),c,date,t,s,time,start,end,id<"photo">(99),id<"asset">(99),"private","delivery/opening-evidence/"+c+"/"+id<"receipt">(99)+"/"+id<"asset">(99),"image/jpeg",512,"etag","v1","a".repeat(64),"2026-11-14T00:59:00.000Z");
    assert.throws(()=>append(id<"center">(97),template,staff,day,at,"08:00","12:00"),/FOREIGN KEY/);
    assert.throws(()=>append(center,id<"shift_template">(97),staff,day,at,"08:00","12:00"),/FOREIGN KEY/);
    assert.throws(()=>append(center,second,id<"staff_member">(97),day,at,"08:00","12:00"),/FOREIGN KEY/);
    assert.throws(()=>append(center,second,staff,"2026-02-30",at,"08:00","12:00"),/CHECK/);
    assert.throws(()=>append(center,second,staff,day,"2026-02-30T01:00:00.000Z","08:00","12:00"),/CHECK/);
    assert.throws(()=>append(center,second,staff,day,at,"12:00","08:00"),/CHECK/);
    assert.equal(count(),1);
    assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{sql.close();}
});
void test("PAP-763 approved shift window is Center-local, start inclusive and end exclusive",async()=>{
  const {sql,store,count}=fixture();
  try{
    assert.equal(await store.persistAdmitted({...input(),confirmedAt:"2026-11-14T00:59:59.999Z"}),null);
    assert.equal(await store.persistAdmitted({...input(),confirmedAt:"2026-11-14T05:00:00.000Z"}),null);
    assert.equal(await store.persistAdmitted({...input(),confirmedAt:"2026-11-13T01:00:00.000Z"}),null);
    assert.equal(count(),0);
    assert.equal((await store.persistAdmitted(input()))?.outcome,"CREATED");
    assert.equal(await store.persistAdmitted({...input(),confirmedAt:"2026-11-14T05:00:00.000Z"}),null);
  }finally{sql.close();}
});
void test("PAP-763 actual staff coverage and Center time zone are required",async()=>{
  const {sql,store,run,count}=fixture();
  try{
    run("UPDATE workforce_shift_assignments SET coverage_mode='CUSTOM_RANGE',effective_start_local=?,effective_end_local=? WHERE id=?",day+"T09:00",day+"T10:00",input().assignmentId);
    const custom={...input(),slot:{...input().slot,startLocalTime:"09:00",endLocalTime:"10:00"}};
    assert.equal(await store.persistAdmitted(custom),null);
    assert.equal(await store.persistAdmitted({...custom,confirmedAt:"2026-11-14T03:00:00.000Z"}),null);
    run("UPDATE centers SET time_zone='Invalid/Zone' WHERE id=?",center);
    assert.equal(await store.persistAdmitted({...custom,confirmedAt:"2026-11-14T02:00:00.000Z"}),null);
    run("UPDATE centers SET time_zone='Asia/Ho_Chi_Minh' WHERE id=?",center);
    assert.equal((await store.persistAdmitted({...custom,confirmedAt:"2026-11-14T02:00:00.000Z"}))?.outcome,"CREATED");
    assert.equal(count(),1);
  }finally{sql.close();}
});
void test("PAP-763 first photo mandatory for new READY; replay returns original immutable evidence",async()=>{
  const {sql,store,count}=fixture();
  try{
    assert.equal(await store.persistAdmitted({...input(),firstPhoto:undefined}),null);
    const photo=input().firstPhoto!;
    assert.equal(await store.persistAdmitted({...input(),firstPhoto:{...photo,etag:"wrong"}}),null);
    assert.equal(await store.persistAdmitted({...input(),firstPhoto:{...photo,receipt:{...photo.receipt,submittedByStaffId:coworker}}}),null);
    assert.equal(count(),0);
    const first=await store.persistAdmitted(input());
    assert.equal(first?.outcome,"CREATED");
    assert.equal(first?.receipt.first_photo_receipt_id,photo.receipt.receiptId);
    const again=await store.persistAdmitted({...input(12,center,day,template,coworker,22),firstPhoto:undefined});
    assert.equal(again?.outcome,"REPLAYED");
    assert.deepEqual(again?.receipt,first?.receipt);
    assert.equal(count(),1);
  }finally{sql.close();}
});

void test("PAP-763 command saves actual atomic receipt with uploaded private photo and replays without PUT",async()=>{
  const {sql,db,count}=fixture();
  try{
    let puts=0,auth=0;
    const objects=new Map<string,unknown>();
    const bucket={
      put:(key:string,bytes:Uint8Array,options:R2PutOptions)=>{
        puts++;
        const object={size:bytes.length,etag:"etag",version:"v1",httpMetadata:options.httpMetadata,
          customMetadata:options.customMetadata};
        objects.set(key,object);
        return Promise.resolve(object);
      },
      head:(key:string)=>Promise.resolve(objects.get(key)??null),
    } as unknown as Pick<R2Bucket,"put"|"head">;
    const store=new ReceptionReadyReceiptStore(db,bucket,"private");
    const principal={staffMemberId:staff} as AccessPrincipal;
    const request={centerId:center,workDate:day,shiftTemplateId:template,
      photo:{mimeType:"image/jpeg" as const,bytes:Uint8Array.of(255,216,255,224)}};
    const reader={resolveOwnFrontDeskAssignment:()=>Promise.resolve({slot:input().slot,assignmentId:input().assignmentId})};
    const command=new ReceptionReadyCommand(()=>{auth++;return Promise.resolve();},reader,store,bucket,"private",()=>new Date(at));
    const denied=new ReceptionReadyCommand(()=>Promise.reject(new Error("WRITE_DENIED")),reader,store,bucket,"private",()=>new Date(at));
    await assert.rejects(denied.confirm(principal,request),/WRITE_DENIED/);
    assert.equal(puts,0);
    const late=new ReceptionReadyCommand(()=>Promise.resolve(),reader,store,bucket,"private",()=>new Date("2026-11-14T05:00:00.000Z"));
    assert.equal(await late.confirm(principal,request),null);
    assert.equal(puts,0);
    const first=await command.confirm(principal,request);
    assert.equal(first?.outcome,"CREATED");
    assert.equal(count(),1);
    assert.equal(puts,1);
    assert.equal(auth,2);
    const replay=await command.confirm(principal,{centerId:center,workDate:day,shiftTemplateId:template});
    assert.equal(replay?.outcome,"REPLAYED");
    assert.deepEqual(replay?.receipt,first?.receipt);
    assert.equal(puts,1);
    assert.equal(count(),1);
  }finally{sql.close();}
});
void test("PAP-763 revocation after upload cannot save a READY receipt",async()=>{
  const {sql,db,count}=fixture();
  try{
    let object:unknown=null;
    const bucket={
      put:(_key:string,bytes:Uint8Array,options:R2PutOptions)=>{
        object={size:bytes.length,etag:"etag",version:"v1",httpMetadata:options.httpMetadata,customMetadata:options.customMetadata};
        sql.exec("UPDATE workforce_shift_role_assignments SET status='CANCELLED'");
        return Promise.resolve(object);
      },
      head:()=>Promise.resolve(object),
    } as unknown as Pick<R2Bucket,"put"|"head">;
    const command=new ReceptionReadyCommand(()=>Promise.resolve(),
      {resolveOwnFrontDeskAssignment:()=>Promise.resolve({slot:input().slot,assignmentId:input().assignmentId})},
      new ReceptionReadyReceiptStore(db,bucket,"private"),bucket,"private",()=>new Date(at));
    const result=await command.confirm({staffMemberId:staff} as AccessPrincipal,
      {centerId:center,workDate:day,shiftTemplateId:template,
      photo:{mimeType:"image/jpeg",bytes:Uint8Array.of(255,216,255,224)}});
    assert.equal(result,null);
    assert.equal(count(),0);
  }finally{sql.close();}
});

void test("PAP-763 READY read is guarded by current own slot, active role and template",async()=>{
  const {sql,store,run}=fixture();
  try{
    const first=await store.persistAdmitted(input());
    assert.ok(first);
    assert.deepEqual(await store.readAdmitted(input().slot,input().assignmentId,staff),first.receipt);
    assert.equal(await store.readAdmitted(input().slot,input().assignmentId,coworker),null);
    run("UPDATE workforce_shift_templates SET status='INACTIVE' WHERE id=?",template);
    assert.equal(await store.readAdmitted(input().slot,input().assignmentId,staff),null);
    assert.equal(await store.persistAdmitted(input()),null);
  }finally{sql.close();}
});

void test("PAP-2966 Reception custom hours replace a disjoint template and revalidate before commit",async()=>{
  const {sql,store,run,count}=fixture();
  try{
    run("UPDATE workforce_shift_assignments SET coverage_mode='CUSTOM_RANGE',effective_start_local=?,effective_end_local=? WHERE id=?",day+"T17:15",day+"T23:59",input().assignmentId);
    const req={...input(),slot:{...input().slot,startLocalTime:"17:15",endLocalTime:"23:59"},confirmedAt:day+"T10:15:00.000Z"};
    assert.equal(await store.canPersistAdmitted({...req,confirmedAt:day+"T10:14:59.000Z"}),false);
    assert.equal(await store.canPersistAdmitted({...req,confirmedAt:day+"T16:59:00.000Z"}),false);
    assert.equal(await store.canPersistAdmitted(req),true);
    run("UPDATE workforce_shift_assignments SET effective_start_local=? WHERE id=?",day+"T17:16",req.assignmentId);
    assert.equal(await store.persistAdmitted(req),null);
    assert.equal(count(),0);
    run("UPDATE workforce_shift_assignments SET effective_start_local=? WHERE id=?",day+"T17:15",req.assignmentId);
    assert.equal((await store.persistAdmitted(req))?.outcome,"CREATED");
    assert.equal(count(),1);
  }finally{sql.close();}
});
