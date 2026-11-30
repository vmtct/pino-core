import {OpeningEvidenceReadService} from "../src/modules/delivery/application/opening-evidence-read-service";
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync,type SQLInputValue} from "node:sqlite";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import {OpeningEvidenceCommand} from "../src/modules/delivery/application/opening-evidence-command";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {OpeningEvidenceEventStore,type EvidenceScope} from "../src/modules/delivery/application/opening-evidence-event-store";
import type {OpeningPhotoStorageRecord} from "../src/modules/delivery/application/private-opening-photo";

const id=<T extends string>(n:number)=>parseCanonicalId<T>("00000000-0000-7000-8000-"+String(n).padStart(12,"0"));
const center=id(1),other=id(2),staff=id(3),reviewer=id(4),klass=id(5),template=id(6),classReceipt=id(7),readyReceipt=id(8);
const day="2026-11-14",at=day+"T01:00:00.000Z",later=day+"T01:01:00.000Z",decisionAt=day+"T01:02:00.000Z";
const cls:EvidenceScope={subjectType:"CLASS",openingReceiptId:classReceipt,centerId:center};
const reception:EvidenceScope={subjectType:"RECEPTION",openingReceiptId:readyReceipt,centerId:center};
const submitter={staffId:staff,effectiveCenterId:center},manager={staffId:reviewer,effectiveCenterId:center};
const photo=(scope:EvidenceScope,n:number,who=staff,submittedAt=later):OpeningPhotoStorageRecord=>({
  receipt:{kind:"OPENING_PHOTO_CONFIRMED",source:"PRIVATE_MEDIA_REPOSITORY",receiptId:id(n),privateAssetId:id(n+100),
    firstOpeningReceiptId:scope.openingReceiptId,centerId:scope.centerId,submittedByStaffId:who,submittedAt},
  bucketIdentity:"private",objectKey:"delivery/opening-evidence/"+scope.centerId+"/"+scope.openingReceiptId+"/"+id(n+100),
  mimeType:"image/jpeg",byteSize:4,etag:"etag",version:"v1",checksumSha256:"a".repeat(64),
});
function fixture(){
  const sql=new DatabaseSync(":memory:");
  sql.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE centers(id TEXT PRIMARY KEY);
    CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY);
    CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT);
    CREATE TABLE running_classes(id TEXT PRIMARY KEY);
    CREATE TABLE workforce_shift_templates(id TEXT PRIMARY KEY);`);
  const read=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");
  sql.exec(read("../migrations/0180_workforce_reception_ready_receipts.sql"));
  sql.exec(read("../test/fixtures/pap761-class-opening-schema.sql"));
  sql.exec(read("../test/fixtures/pap765-opening-evidence-events-schema.sql"));
  const run=(statement:string,...args:SQLInputValue[])=>sql.prepare(statement).run(...args);
  for(const c of [center,other])run("INSERT INTO centers VALUES(?)",c);
  for(const s of [staff,reviewer])run("INSERT INTO workforce_staff_members VALUES(?)",s);
  run("INSERT INTO running_classes VALUES(?)",klass);
  run("INSERT INTO workforce_shift_templates VALUES(?)",template);
  run("INSERT INTO delivery_class_opening_receipts VALUES(?,?,?,?,?,?,1)",classReceipt,center,klass,day,staff,at);
  const p=photo(reception,20,staff,at);
  run("INSERT INTO workforce_reception_ready_receipts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",readyReceipt,center,day,template,staff,at,"08:00","12:00",
    p.receipt.receiptId,p.receipt.privateAssetId,p.bucketIdentity,p.objectKey,p.mimeType,p.byteSize,p.etag,p.version,p.checksumSha256,p.receipt.submittedAt);
  type Stmt={statement:string;args:SQLInputValue[]};
  const db={
    prepare(statement:string){return{bind(...args:SQLInputValue[]){return{statement,args,
      first:()=>Promise.resolve(sql.prepare(statement).get(...args)??null),all:()=>Promise.resolve({success:true,results:sql.prepare(statement).all(...args)})};}};},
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
  const objects=new Map<string,OpeningPhotoStorageRecord>();
  let putCount=0;
  type Stored={size:number;etag:string;version:string;httpMetadata:unknown;customMetadata:unknown;bytes:Uint8Array<ArrayBuffer>};
  const stored=new Map<string,Stored>();
  const bucket={
    put:(key:string,bytes:Uint8Array,options:R2PutOptions)=>{
      putCount++;
      if(stored.has(key))return Promise.resolve(null);
      const item={size:bytes.length,etag:"new-etag",version:"new-v1",httpMetadata:options.httpMetadata,
        customMetadata:options.customMetadata,bytes:Uint8Array.from(bytes)};
      stored.set(key,item);
      return Promise.resolve(item);
    },
    get:(key:string)=>{
      const item=stored.get(key);
      return Promise.resolve(item?{...item,arrayBuffer:()=>Promise.resolve(item.bytes.buffer)}:null);
    },
    head:(key:string)=>{
    if(stored.has(key))return Promise.resolve(stored.get(key));
    const o=objects.get(key);
    if(!o)return Promise.resolve(null);
    return Promise.resolve({size:o.byteSize,etag:o.etag,version:o.version,httpMetadata:{contentType:o.mimeType},customMetadata:{
      source:"PAP-761/OPENING-EVIDENCE-V1",centerId:o.receipt.centerId,openingReceiptId:o.receipt.firstOpeningReceiptId,
      staffId:o.receipt.submittedByStaffId,receiptId:o.receipt.receiptId,privateAssetId:o.receipt.privateAssetId,contentSha256:o.checksumSha256}});
  }} as unknown as Pick<R2Bucket,"head"|"put"|"get">;
  const store=new OpeningEvidenceEventStore(db,bucket,"private");
  function upload(scope:EvidenceScope,n:number,who=staff,submittedAt=later){
    const p=photo(scope,n,who,submittedAt);objects.set(p.objectKey,p);return p;
  }
  return {sql,db,store,upload,run,bucket,puts:()=>putCount};
}
void test("PAP-765 class append, reject, correction, approve and immutable history with exact stale replay",async()=>{
  const {sql,store,upload}=fixture();
  try{
    assert.deepEqual(await store.historyAdmitted(cls,submitter),[]);
    const a={expectedVersion:0,requestKey:id(30),occurredAt:later,photo:upload(cls,31)};
    const opened=await store.appendAdmitted(cls,submitter,a);
    assert.equal(opened?.outcome,"CREATED");
    assert.equal(opened?.event.version,1);
    const reject={expectedVersion:1,requestKey:id(32),occurredAt:decisionAt,roundId:opened.event.round_id,verdict:"REJECTED" as const,reason:"Ảnh chưa đủ sáng"};
    assert.equal(await store.reviewAdmitted(cls,submitter,reject),null);
    assert.equal((await store.reviewAdmitted(cls,manager,reject))?.event.verdict,"REJECTED");
    const correction=await store.appendAdmitted(cls,submitter,{expectedVersion:2,requestKey:id(33),occurredAt:decisionAt,photo:upload(cls,34,staff,decisionAt)});
    assert.equal(correction?.event.version,3);
    assert.equal(await store.reviewAdmitted(cls,manager,{...reject,expectedVersion:3,requestKey:id(35)}),null);
    const approved=await store.reviewAdmitted(cls,manager,{expectedVersion:3,requestKey:id(36),occurredAt:decisionAt,
      roundId:correction.event.round_id,verdict:"APPROVED"});
    assert.equal(approved?.event.version,4);
    assert.equal((await store.reviewAdmitted(cls,manager,{...reject,occurredAt:day+"T01:03:00.000Z"}))?.outcome,"REPLAYED");
    assert.equal((await store.appendAdmitted(cls,submitter,a))?.outcome,"REPLAYED");
    await assert.rejects(store.reviewAdmitted(cls,manager,{...reject,reason:"Lý do khác hợp lệ"}),/IDEMPOTENCY/);
    const events=await store.historyAdmitted(cls,manager);
    assert.deepEqual(events.map(e=>[e.version,e.kind,e.verdict]),[[1,"SUBMISSION",null],[2,"REVIEW","REJECTED"],[3,"SUBMISSION",null],[4,"REVIEW","APPROVED"]]);
    assert.equal(events[0]?.private_asset_id,a.photo.receipt.privateAssetId);
    assert.ok(!JSON.stringify(events).includes("delivery/opening-evidence/"));
    assert.throws(()=>sql.exec("UPDATE delivery_opening_evidence_events SET verdict='REJECTED'"),/IMMUTABLE/);
    assert.throws(()=>sql.exec("DELETE FROM delivery_opening_evidence_events"),/IMMUTABLE/);
    assert.equal(sql.prepare("SELECT COUNT(*) n FROM delivery_class_opening_receipts").get()?.n,1);
  }finally{sql.close();}
});
void test("PAP-765 reception first photo is existing READY baseline, not duplicate event",async()=>{
  const {sql,store,upload}=fixture();
  try{
    const initial=await store.historyAdmitted(reception,manager);
    assert.equal(initial.length,1);assert.equal(initial[0]?.version,1);assert.equal(initial[0]?.private_asset_id,id(120));
    assert.equal(await store.appendAdmitted(reception,submitter,{expectedVersion:0,requestKey:id(41),occurredAt:later,photo:upload(reception,42)}),null);
    const review=await store.reviewAdmitted(reception,manager,{expectedVersion:1,requestKey:id(43),occurredAt:later,
      roundId:initial[0].round_id,verdict:"APPROVED"});
    assert.equal(review?.event.version,2);
    assert.equal(sql.prepare("SELECT COUNT(*) n FROM delivery_opening_evidence_events").get()?.n,1);
    assert.equal(sql.prepare("SELECT COUNT(*) n FROM workforce_reception_ready_receipts").get()?.n,1);
  }finally{sql.close();}
});
void test("PAP-765 fail closed on forged proof, scope, stale version and cross-center actor",async()=>{
  const {sql,store,upload}=fixture();
  try{
    const p=upload(cls,50);
    await assert.rejects(store.historyAdmitted(cls,{...manager,effectiveCenterId:other}),/SCOPE_DENIED/);
    assert.equal(await store.appendAdmitted({...cls,centerId:other},{...submitter,effectiveCenterId:other},{expectedVersion:0,requestKey:id(51),occurredAt:later,photo:p}),null);
    assert.equal(await store.appendAdmitted(cls,submitter,{expectedVersion:0,requestKey:id(52),occurredAt:later,photo:{...p,etag:"wrong"}}),null);
    const res=await store.appendAdmitted(cls,submitter,{expectedVersion:0,requestKey:id(53),occurredAt:later,photo:p});
    assert.equal(res?.outcome,"CREATED");
    assert.equal(await store.appendAdmitted(cls,submitter,{expectedVersion:0,requestKey:id(54),occurredAt:later,photo:upload(cls,55)}),null);
    await assert.rejects(store.reviewAdmitted(cls,manager,{expectedVersion:1,requestKey:id(56),roundId:res.event.round_id,occurredAt:decisionAt,verdict:"REJECTED",reason:"bad"}),/INVALID_EVIDENCE_REVIEW/);
    assert.equal((await store.historyAdmitted(cls,manager)).length,1);
  }finally{sql.close();}
});

void test("PAP-765 command replays content without second R2 PUT and serves only authorized verified bytes",async()=>{
  const {sql,store,bucket,puts}=fixture();
  try{
    const principal={staffMemberId:staff} as AccessPrincipal;
    const managerPrincipal={staffMemberId:reviewer} as AccessPrincipal;
    const auth=(p:AccessPrincipal,scope:EvidenceScope,op: "READ"|"APPEND"|"REVIEW")=>{
      if(scope.centerId!==center||!p.staffMemberId||(op==="REVIEW"&&p.staffMemberId!==reviewer))return Promise.reject(new Error("DENIED"));
      return Promise.resolve({staffId:p.staffMemberId,effectiveCenterId:center});
    };
    const command=new OpeningEvidenceCommand(auth,store,bucket,"private",()=>new Date(later));
    const request={expectedVersion:0,requestKey:id(60),photo:{mimeType:"image/jpeg" as const,bytes:Uint8Array.of(255,216,255,224)}};
    const saved=await command.append(principal,cls,request);
    assert.equal(saved?.outcome,"CREATED");
    assert.equal(puts(),1);
    assert.equal((await command.append(principal,cls,request))?.outcome,"REPLAYED");
    assert.equal(puts(),1);
    await assert.rejects(command.append(principal,cls,{...request,photo:{...request.photo,bytes:Uint8Array.of(255,216,255,225)}}),/IDEMPOTENCY/);
    assert.equal(puts(),1);
    const asset=saved.event.private_asset_id!;
    const preview=await command.privatePhoto(managerPrincipal,cls,asset);
    assert.equal(preview?.mimeType,"image/jpeg");
    assert.deepEqual(new Uint8Array(preview.bytes),request.photo.bytes);
    assert.equal(await command.privatePhoto(managerPrincipal,reception,asset),null);
    await assert.rejects(command.privatePhoto(managerPrincipal,{...cls,centerId:other},asset),/DENIED/);
    await assert.rejects(command.review(principal,cls,{expectedVersion:1,requestKey:id(61),roundId:saved.event.round_id,verdict:"APPROVED"}),/DENIED/);
    assert.equal((await command.review(managerPrincipal,cls,{expectedVersion:1,requestKey:id(61),roundId:saved.event.round_id,verdict:"APPROVED"}))?.event.verdict,"APPROVED");
  }finally{sql.close();}
});
void test("PAP-765 loss of append admission during upload leaves no ledger mutation",async()=>{
  const {sql,store,bucket,puts}=fixture();
  try{
    const principal={staffMemberId:staff} as AccessPrincipal;
    const command=new OpeningEvidenceCommand(()=>puts()?Promise.reject(new Error("REVOKED")):Promise.resolve(submitter),store,bucket,"private",()=>new Date(later));
    await assert.rejects(command.append(principal,cls,{expectedVersion:0,requestKey:id(70),
      photo:{mimeType:"image/jpeg",bytes:Uint8Array.of(255,216,255,224)}}),/REVOKED/);
    assert.equal(puts(),1);
    assert.deepEqual(await store.historyAdmitted(cls,submitter),[]);
  }finally{sql.close();}
});

void test("PAP-765 BO projection unifies committed subjects, filters Center, latest status and self review",async()=>{
  const {sql,db,store,upload,run}=fixture();
  try{
    sql.exec("ALTER TABLE running_classes ADD COLUMN center_id TEXT; ALTER TABLE running_classes ADD COLUMN operational_name TEXT; ALTER TABLE workforce_shift_templates ADD COLUMN display_label TEXT; ALTER TABLE workforce_staff_members ADD COLUMN status TEXT; ALTER TABLE workforce_staff_members ADD COLUMN display_label TEXT;");
    run("UPDATE running_classes SET center_id=?, operational_name='Art class'",center);
    run("UPDATE workforce_shift_templates SET display_label='Morning'");
    run("UPDATE workforce_staff_members SET status='active',display_label='Unverified alias'");
    sql.exec("CREATE TABLE workforce_staff_registration_requests(id TEXT PRIMARY KEY,approved_staff_member_id TEXT,approved_access_user_id TEXT,status TEXT,reviewed_at TEXT,reviewed_by_user_id TEXT,government_id_last4 TEXT,display_label TEXT); CREATE TABLE workforce_staff_registration_documents(registration_request_id TEXT,document_kind TEXT,side TEXT);");
    const reads=new OpeningEvidenceReadService(db);
    const filter={centerId:center,offset:0,limit:25};
    assert.equal((await reads.list(filter,reviewer)).total,1);
    const first=await store.appendAdmitted(cls,submitter,{expectedVersion:0,requestKey:id(60),occurredAt:later,photo:upload(cls,61)});
    assert.ok(first);
    const all=await reads.list(filter,reviewer);
    assert.equal(all.total,2);
    assert.ok(all.rows.every(r=>r.canReview&&r.submittedByLegalFullName===null&&r.status==="PENDING"));
    assert.ok((await reads.list(filter,staff)).rows.every(r=>!r.canReview));
    assert.equal((await reads.list({...filter,centerId:other},reviewer)).total,0);
    assert.equal((await reads.list({...filter,search:"Art",subjectType:"CLASS"},reviewer)).total,1);
    assert.equal(await reads.detail({...cls,centerId:other},reviewer),null);
    const detail=await reads.detail(cls,reviewer);
    assert.equal(detail?.history.length,1);
    assert.equal(detail?.row.latestRoundId,first.event.round_id);
    assert.ok(await store.reviewAdmitted(cls,manager,{expectedVersion:1,requestKey:id(62),occurredAt:decisionAt,roundId:first.event.round_id,verdict:"REJECTED",reason:"Ảnh chưa đủ sáng"}));
    assert.equal((await reads.list({...filter,status:"REJECTED"},reviewer)).total,1);
    const after=await reads.detail(cls,reviewer);
    assert.equal(after?.row.status,"REJECTED");assert.equal(after?.row.canReview,false);assert.equal(after?.history.length,2);
    assert.equal(after?.row.lastModifiedReviewAccountRecorded,undefined);assert.equal(after?.history[1]?.reviewAccountRecorded,undefined);
  }finally{sql.close();}
});

void test("PAP-765 multi-photo round is one CAS version, exact replay and private attachment read",async()=>{
 const {sql,store,bucket,puts}=fixture();
 try{
  const p={staffMemberId:staff} as AccessPrincipal;
  const command=new OpeningEvidenceCommand(()=>Promise.resolve(submitter),store,bucket,"private",()=>new Date(later));
  const photo={mimeType:"image/jpeg" as const,bytes:Uint8Array.of(255,216,255,224)};
  const second={mimeType:"image/jpeg" as const,bytes:Uint8Array.of(255,216,255,225)};
  const req={expectedVersion:0,requestKey:id(90),photo,additionalPhotos:[second],note:"Bổ sung góc bàn"};
  const result=await command.append(p,cls,req);assert.ok(result);
  assert.equal(result.event.version,1);assert.equal(result.event.private_asset_ids.length,2);assert.equal(puts(),2);
  assert.equal(result.event.submission_note,req.note);
  assert.equal((await command.append(p,cls,req))?.outcome,"REPLAYED");assert.equal(puts(),2);
  await assert.rejects(command.append(p,cls,{...req,note:"changed"}),/IDEMPOTENCY/);
  await assert.rejects(command.append(p,cls,{...req,additionalPhotos:[]}),/IDEMPOTENCY/);
  const bytes=await command.privatePhoto(p,cls,result.event.private_asset_ids[1]!);
  assert.deepEqual(new Uint8Array(bytes!.bytes),second.bytes);
  assert.equal(await command.privatePhoto(p,reception,result.event.private_asset_ids[1]!),null);
  const history=await command.history(p,cls);assert.equal(history?.length,1);assert.deepEqual(history?.[0]?.private_asset_ids,result.event.private_asset_ids);
  assert.equal((await store.reviewAdmitted(cls,manager,{expectedVersion:1,requestKey:id(91),occurredAt:decisionAt,roundId:result.event.round_id,verdict:"APPROVED"}))?.event.version,2);
 }finally{sql.close();}
});

void test("PAP-765 unlinked Founder review records canonical Access User without synthetic Staff",async()=>{
 const {sql,db,store,upload,run}=fixture();
 try{
  sql.exec("ALTER TABLE running_classes ADD COLUMN center_id TEXT; ALTER TABLE running_classes ADD COLUMN operational_name TEXT; ALTER TABLE workforce_shift_templates ADD COLUMN display_label TEXT; ALTER TABLE workforce_staff_members ADD COLUMN status TEXT; ALTER TABLE workforce_staff_members ADD COLUMN display_label TEXT;");
  run("UPDATE running_classes SET center_id=?, operational_name='Art class'",center);
  run("UPDATE workforce_shift_templates SET display_label='Morning'");
  run("UPDATE workforce_staff_members SET status='active',display_label='Unverified alias'");
  sql.exec("CREATE TABLE workforce_staff_registration_requests(id TEXT PRIMARY KEY,approved_staff_member_id TEXT,approved_access_user_id TEXT,status TEXT,reviewed_at TEXT,reviewed_by_user_id TEXT,government_id_last4 TEXT,display_label TEXT); CREATE TABLE workforce_staff_registration_documents(registration_request_id TEXT,document_kind TEXT,side TEXT);");
  const reads=new OpeningEvidenceReadService(db);
  const filter={centerId:center,offset:0,limit:25};
  const user=id(92),otherUser=id(93);
  run("INSERT INTO access_users VALUES(?,NULL,'active')",user);
  run("INSERT INTO access_users VALUES(?,NULL,'active')",otherUser);
  const first=await store.appendAdmitted(cls,submitter,{expectedVersion:0,requestKey:id(94),occurredAt:later,photo:upload(cls,95)});
  assert.ok(first);
  const request={expectedVersion:1,requestKey:id(96),occurredAt:decisionAt,roundId:first.event.round_id,verdict:"APPROVED" as const};
  const found={staffId:null,userId:user,effectiveCenterId:center};
  await assert.rejects(store.reviewAdmitted(cls,{staffId:null,effectiveCenterId:center},request),/SCOPE_DENIED/);
  // A formerly unlinked user must not bypass self-review after linking to the submitter.
  run("UPDATE access_users SET staff_member_id=? WHERE id=?",staff,user);
  assert.equal(await store.reviewAdmitted(cls,found,request),null);
  assert.equal(await store.reviewAdmitted(cls,{...found,staffId:staff},request),null);
  run("UPDATE access_users SET staff_member_id=NULL,status='suspended' WHERE id=?",user);
  assert.equal(await store.reviewAdmitted(cls,found,request),null);
  run("UPDATE access_users SET status='active' WHERE id=?",user);
  const result=await store.reviewAdmitted(cls,found,request);
  assert.equal(result?.event.actor_staff_id,null);assert.equal(result?.event.actor_user_id,user);assert.equal(result?.event.verdict,"APPROVED");
  assert.equal((await store.reviewAdmitted(cls,found,request))?.outcome,"REPLAYED");
  await assert.rejects(store.reviewAdmitted(cls,{...found,userId:otherUser},request),/IDEMPOTENCY/);
  assert.equal((await store.historyAdmitted(cls,submitter)).length,2);
  const detail=await reads.detail(cls,null,true);assert.ok(detail);
  assert.equal(detail.row.lastModifiedByLegalFullName,null);
  assert.equal(detail.row.lastModifiedReviewAccountRecorded,true);
  assert.equal(detail.history[0]?.reviewAccountRecorded,undefined);
  assert.equal(detail.history[1]?.actorLegalFullName,null);
  assert.equal(detail.history[1]?.reviewAccountRecorded,true);
  assert.equal(JSON.stringify(detail).includes(user),false);
  assert.equal((await reads.list(filter,null,true)).rows.find(r=>r.openingReceiptId===cls.openingReceiptId)?.lastModifiedReviewAccountRecorded,true);
  assert.equal(await reads.detail({...cls,centerId:other},null,true),null);
  run("UPDATE access_users SET status='suspended' WHERE id=?",user);
  assert.equal((await reads.detail(cls,null,true))?.history[1]?.reviewAccountRecorded,true);
 }finally{sql.close();}
});

void test("PAP-2439 unified candidate keeps bypass-only, OPEN and Reception review truth in a single page",async()=>{
 const {sql,db,store,upload,run}=fixture();
 try{
  sql.exec("ALTER TABLE running_classes ADD COLUMN center_id TEXT; ALTER TABLE running_classes ADD COLUMN operational_name TEXT; ALTER TABLE workforce_shift_templates ADD COLUMN display_label TEXT; ALTER TABLE workforce_staff_members ADD COLUMN status TEXT; ALTER TABLE workforce_staff_members ADD COLUMN display_label TEXT;");
  run("UPDATE running_classes SET center_id=?, operational_name='Art class'",center);
  run("UPDATE workforce_shift_templates SET display_label='Morning'");
  run("UPDATE workforce_staff_members SET status='active',display_label='Unverified alias'");
  sql.exec("CREATE TABLE workforce_staff_registration_requests(id TEXT PRIMARY KEY,approved_staff_member_id TEXT,approved_access_user_id TEXT,status TEXT,reviewed_at TEXT,reviewed_by_user_id TEXT,government_id_last4 TEXT,display_label TEXT); CREATE TABLE workforce_staff_registration_documents(registration_request_id TEXT,document_kind TEXT,side TEXT);");
  sql.exec(readFileSync(new URL("../migrations/0001_platform_foundation.sql",import.meta.url),"utf8"));
  const nextDay="2026-11-15",entryAt=nextDay+"T01:00:00.000Z",entryLater=nextDay+"T01:01:00.000Z",user=id(130);
  const audit=(n:number,when:string)=>run("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json) VALUES(?,?,?,'user',?,'CLASS_ENTRY_WITHOUT_OPENING','running_class',?,'succeeded','development',?)",id(n),when,id(n+10),user,klass,JSON.stringify({kind:"CLASS_ENTRY_WITHOUT_OPENING",centerId:center,runningClassId:klass,localDate:nextDay,occurrenceKey:klass+":"+nextDay,runningClassVersion:1,staffId:staff,actorUserId:user,occurredAt:when,actorEmail:"private@example.invalid"}));
  audit(131,entryAt);audit(132,entryLater);
  const reads=new OpeningEvidenceReadService(db),filter={centerId:center,offset:0,limit:25};
  const initial=await reads.listOccurrenceLedger(filter,reviewer);
  assert.equal(initial.total,3);
  const bypass=initial.rows[0];assert.ok(bypass?.subjectType==="CLASS");
  assert.equal(bypass.openingState,"NOT_OPENED");assert.equal(bypass.openingReceiptId,null);assert.equal(bypass.review,null);
  assert.equal(bypass.bypassCount,2);assert.equal(bypass.latestBypass?.eventId,id(132));
  assert.equal(JSON.stringify(bypass).includes("private@example.invalid"),false);
  const priorOpen=initial.rows.find(r=>r.openingReceiptId===classReceipt);assert.ok(priorOpen?.subjectType==="CLASS");
  assert.equal(priorOpen.openingState,"OPENED");assert.equal(priorOpen.review,null);
  const receptionRow=initial.rows.find(r=>r.subjectType==="RECEPTION");assert.deepEqual(receptionRow?.review,(await reads.list(filter,reviewer)).rows[0]);
  assert.equal((await reads.listOccurrenceLedger({...filter,status:"PENDING"},reviewer)).total,1);
  assert.deepEqual(await reads.listOccurrenceLedger({...filter,centerId:other},reviewer),{total:0,rows:[]});
  assert.equal((await reads.listOccurrenceLedger({...filter,search:"Art",subjectType:"CLASS"},reviewer)).total,2);
  assert.equal((await reads.listOccurrenceLedger({...filter,startDate:nextDay,endDate:nextDay},reviewer)).total,1);
  const first=await store.appendAdmitted(cls,submitter,{expectedVersion:0,requestKey:id(150),occurredAt:later,photo:upload(cls,151)});assert.ok(first);
  assert.equal((await reads.listOccurrenceLedger({...filter,status:"PENDING"},reviewer)).total,2);
  assert.ok(await store.reviewAdmitted(cls,manager,{expectedVersion:1,requestKey:id(152),occurredAt:decisionAt,roundId:first.event.round_id,verdict:"APPROVED"}));
  assert.equal((await reads.listOccurrenceLedger({...filter,status:"APPROVED"},reviewer)).rows[0]?.review?.status,"APPROVED");
  const newReceipt=id(160);
  run("INSERT INTO delivery_class_opening_receipts VALUES(?,?,?,?,?,?,1)",newReceipt,center,klass,nextDay,staff,entryLater);
  const final=await reads.listOccurrenceLedger(filter,reviewer);assert.equal(final.total,3);
  const opened=final.rows[0];assert.ok(opened?.subjectType==="CLASS");
  assert.equal(opened.occurrenceKey,bypass.occurrenceKey);assert.equal(opened.openingReceiptId,newReceipt);
  assert.equal(opened.openingState,"OPENED");assert.equal(opened.bypassCount,2);assert.equal(opened.review,null);
  assert.deepEqual(opened.latestBypass,bypass.latestBypass);
  const paged=await reads.listOccurrenceLedger({...filter,offset:1,limit:1},reviewer);assert.equal(paged.total,3);assert.deepEqual(paged.rows,[final.rows[1]]);
  assert.deepEqual(await reads.listOccurrenceLedger({...filter,offset:3},reviewer),{total:3,rows:[]});
 }finally{sql.close();}
});

void test("PAP-2439 Reception occurrence detail preserves exact audit before and after real READY and review",async()=>{
 const {sql,db,store,run,puts}=fixture();
 try{
  sql.exec("ALTER TABLE running_classes ADD COLUMN center_id TEXT; ALTER TABLE running_classes ADD COLUMN operational_name TEXT; ALTER TABLE workforce_shift_templates ADD COLUMN display_label TEXT; ALTER TABLE workforce_staff_members ADD COLUMN status TEXT; ALTER TABLE workforce_staff_members ADD COLUMN display_label TEXT;");
  run("UPDATE running_classes SET center_id=?,operational_name='Art'",center);run("UPDATE workforce_shift_templates SET display_label='Morning'");run("UPDATE workforce_staff_members SET status='active',display_label='Unverified'");
  sql.exec("CREATE TABLE workforce_staff_registration_requests(id TEXT PRIMARY KEY,approved_staff_member_id TEXT,approved_access_user_id TEXT,status TEXT,reviewed_at TEXT,reviewed_by_user_id TEXT,government_id_last4 TEXT,display_label TEXT); CREATE TABLE workforce_staff_registration_documents(registration_request_id TEXT,document_kind TEXT,side TEXT);");
  sql.exec(readFileSync(new URL("../migrations/0001_platform_foundation.sql",import.meta.url),"utf8"));
  sql.exec("CREATE TABLE workforce_shift_assignments(id TEXT PRIMARY KEY,center_id TEXT,work_date TEXT,shift_template_id TEXT,staff_member_id TEXT,status TEXT);CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT,subject_id TEXT,result_json TEXT,completed_at TEXT,request_fingerprint TEXT);");
  const workDate="2026-11-15",when=workDate+"T01:00:00.000Z",openedAt=workDate+"T01:01:00.000Z",reviewAt=workDate+"T01:02:00.000Z";
  const key={centerId:id<"center">(1),workDate,shiftTemplateId:template};
  const context={environment:"development" as const,requestId:id<"request">(200),actor:{actorType:"user" as const,actorId:id<"access_user">(201),subject:"synthetic"}};
  let checks=0,injectReady=false,injected=false;
  const receiptId=id(202),scope:EvidenceScope={subjectType:"RECEPTION",openingReceiptId:receiptId,centerId:center};
  const makeReady=()=>{
   const p=photo(scope,203,staff,openedAt);
   run("INSERT INTO workforce_reception_ready_receipts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",receiptId,center,workDate,template,staff,openedAt,"08:00","12:00",
    p.receipt.receiptId,p.receipt.privateAssetId,p.bucketIdentity,p.objectKey,p.mimeType,p.byteSize,p.etag,p.version,p.checksumSha256,p.receipt.submittedAt);
  };
  const authorize=(_context:typeof context,selected:string)=>{
   checks++;if(selected!==center)return Promise.reject(Error("CENTER_DENIED"));
   if(injectReady&&checks===3){makeReady();injected=true;}
   return Promise.resolve();
  };
  // The callback accepts the full request-context union in production.
  const authorizeCenter:Parameters<OpeningEvidenceReadService["detailReceptionOccurrence"]>[2]=(_ctx,selected)=>authorize(context,selected);
  const reads=new OpeningEvidenceReadService(db);
  assert.equal(await reads.detailReceptionOccurrence(context,key,authorizeCenter,reviewer),null);
  const action="workforce.reception.enter_without_opening";
  const assignmentId=id(204),eventId=id(205),actorId=context.actor.actorId;
  run("INSERT INTO workforce_shift_assignments VALUES(?,?,?,?,?,'CANCELLED')",assignmentId,center,workDate,template,staff);
  const payload={centerId:center,workDate,shiftTemplateId:template,staffId:staff,assignmentId,readyStateAtEntry:"NOT_READY"};
  const fact={eventId,occurredAt:when,actorId,...payload};
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(["ENTER_WITHOUT_OPENING",actorId,staff,center,workDate,template,assignmentId])));
  const fingerprint=Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,"0")).join("");
  run("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json) VALUES(?,?,?,'user',?,?,'workforce_shift_assignment',?,'succeeded','development',?)",eventId,when,context.requestId,actorId,action,assignmentId,JSON.stringify(payload));
  run("INSERT INTO command_receipts VALUES(?,?,?,?,?,?)",id(206),action,assignmentId,JSON.stringify(fact),when,fingerprint);
  const bypass=await reads.detailReceptionOccurrence(context,key,authorizeCenter,reviewer);assert.ok(bypass);
  assert.equal(bypass.readyState,"NOT_READY");assert.equal(bypass.openingReceiptId,null);assert.equal(bypass.evidence,null);assert.equal(bypass.checklist,null);assert.equal(bypass.bypassCount,1);assert.deepEqual(bypass.facts,[{kind:"ENTRY_AUDIT",receipt:fact}]);
  await assert.rejects(reads.detailReceptionOccurrence(context,{...key,centerId:id<"center">(2)},authorizeCenter,reviewer),/CENTER_DENIED/);
  assert.equal(await reads.detailReceptionOccurrence(context,{...key,workDate:"2026-11-16"},authorizeCenter,reviewer),null);
  checks=0;injectReady=true;
  await assert.rejects(reads.detailReceptionOccurrence(context,key,authorizeCenter,reviewer),/RECEPTION_OCCURRENCE_DETAIL_CONFLICT/);
  assert.equal(injected,true);injectReady=false;
  const pending=await reads.detailReceptionOccurrence(context,key,authorizeCenter,reviewer);assert.ok(pending?.evidence);
  assert.equal(pending.occurrenceKey,bypass.occurrenceKey);assert.equal(pending.readyState,"READY");assert.equal(pending.openingReceiptId,receiptId);assert.deepEqual(pending.facts,bypass.facts);assert.equal(pending.evidence.row.status,"PENDING");assert.equal(pending.evidence.row.canReview,true);
  assert.equal((await reads.detailReceptionOccurrence(context,key,authorizeCenter,staff))?.evidence?.row.canReview,false);
  const approval=await store.reviewAdmitted(scope,manager,{expectedVersion:1,requestKey:id(207),occurredAt:reviewAt,roundId:pending.evidence.row.latestRoundId,verdict:"APPROVED"});assert.ok(approval);
  const approved=await reads.detailReceptionOccurrence(context,key,authorizeCenter,reviewer);assert.ok(approved?.evidence);
  assert.equal(approved.evidence.row.status,"APPROVED");assert.equal(approved.evidence.row.version,2);assert.equal(approved.evidence.row.canReview,false);assert.deepEqual(approved.facts,bypass.facts);
  const filter={centerId:center,offset:0,limit:25};
  const listed=await reads.listVerifiedOccurrenceLedger(context,filter,authorizeCenter,reviewer);
  assert.equal(listed.total,3);
  const current=listed.rows[0];assert.ok(current?.subjectType==="RECEPTION");
  assert.equal(current.occurrenceKey,approved.occurrenceKey);assert.equal(current.readyState,"READY");assert.equal(current.bypassCount,1);assert.equal(current.review?.status,"APPROVED");
  assert.deepEqual((await reads.listVerifiedOccurrenceLedger(context,{...filter,offset:1,limit:1},authorizeCenter,reviewer)),{total:3,rows:[listed.rows[1]]});
  assert.equal((await reads.listVerifiedOccurrenceLedger(context,{...filter,status:"PENDING"},authorizeCenter,reviewer)).total,1);
  assert.equal((await reads.listVerifiedOccurrenceLedger(context,{...filter,subjectType:"CLASS"},authorizeCenter,reviewer)).total,1);
  assert.equal((await reads.listVerifiedOccurrenceLedger(context,{...filter,subjectType:"RECEPTION",startDate:workDate,endDate:workDate},authorizeCenter,reviewer)).total,1);
  await assert.rejects(reads.listVerifiedOccurrenceLedger(context,{...filter,centerId:other},authorizeCenter,reviewer),/CENTER_DENIED/);
  const older={...key,workDate:"2026-11-13"},olderAt=older.workDate+"T01:00:00.000Z",olderAssignment=id(208),olderEvent=id(209);
  const olderPayload={centerId:center,workDate:older.workDate,shiftTemplateId:template,staffId:staff,assignmentId:olderAssignment,readyStateAtEntry:"NOT_READY"};
  const olderFact={eventId:olderEvent,occurredAt:olderAt,actorId,...olderPayload};
  const olderBytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(["ENTER_WITHOUT_OPENING",actorId,staff,center,older.workDate,template,olderAssignment])));
  const olderFingerprint=Array.from(new Uint8Array(olderBytes),v=>v.toString(16).padStart(2,"0")).join("");
  let readChecks=0;
  const injectFact:Parameters<OpeningEvidenceReadService["listVerifiedOccurrenceLedger"]>[2]=(_ctx,selected)=>{
   if(selected!==center)return Promise.reject(Error("CENTER_DENIED"));
   if(++readChecks===3){
    run("INSERT INTO workforce_shift_assignments VALUES(?,?,?,?,?,'CANCELLED')",olderAssignment,center,older.workDate,template,staff);
    run("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json) VALUES(?,?,?,'user',?,?,'workforce_shift_assignment',?,'succeeded','development',?)",olderEvent,olderAt,context.requestId,actorId,action,olderAssignment,JSON.stringify(olderPayload));
    run("INSERT INTO command_receipts VALUES(?,?,?,?,?,?)",id(210),action,olderAssignment,JSON.stringify(olderFact),olderAt,olderFingerprint);
   }
   return Promise.resolve();
  };
  await assert.rejects(reads.listVerifiedOccurrenceLedger(context,{...filter,limit:1},injectFact,reviewer),/OCCURRENCE_LEDGER_CONFLICT/);
  const expanded=await reads.listVerifiedOccurrenceLedger(context,filter,authorizeCenter,reviewer);
  assert.equal(expanded.total,4);
  const onlyBypass=expanded.rows.at(-1);assert.ok(onlyBypass?.subjectType==="RECEPTION");assert.equal(onlyBypass.readyState,"NOT_READY");assert.equal(onlyBypass.openingReceiptId,null);assert.equal(onlyBypass.review,null);
  assert.equal((await reads.listVerifiedOccurrenceLedger(context,{...filter,status:"APPROVED"},authorizeCenter,reviewer)).total,1);
  run("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json) VALUES(?,?,?,'user',?,?,'workforce_shift_assignment',?,'succeeded','development',?)",id(211),olderAt,context.requestId,actorId,action,olderAssignment,JSON.stringify(olderPayload));
  await assert.rejects(reads.listVerifiedOccurrenceLedger(context,{...filter,limit:1},authorizeCenter,reviewer),/RECEPTION_FACT_UNVERIFIED/);
  assert.equal((await reads.listVerifiedOccurrenceLedger(context,{...filter,startDate:day},authorizeCenter,reviewer)).total,3);
  assert.equal(puts(),0);
 }finally{sql.close();}
});
