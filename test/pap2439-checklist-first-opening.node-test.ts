import {ClassClosing} from "../src/modules/delivery/application/class-closing";
/** PAP-2439 / PAP-761. Actual Core command/store over local SQLite and verified R2 adapter doubles. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync,type SQLInputValue} from "node:sqlite";
import {readFileSync} from "node:fs";
import {parseCanonicalId,createCanonicalId} from "../src/platform/ids/canonical-id";
import type {ProjectedOccurrence} from "../src/modules/delivery/domain/occurrence";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {ClassFirstOpeningStore} from "../src/modules/delivery/application/class-first-opening-store";
import {OpeningChecklistConfigurationStore} from "../src/modules/delivery/application/opening-checklist-configuration-store";
import {ClassChecklistOpeningCommand,type ChecklistOpeningInput} from "../src/modules/delivery/application/class-checklist-opening-command";
import {putAdmittedOpeningPhoto,type OpeningPhotoUpload} from "../src/modules/delivery/application/private-opening-photo-producer";
import {OpeningEvidenceEventStore} from "../src/modules/delivery/application/opening-evidence-event-store";
import {OriginalClassChecklistReader} from "../src/modules/delivery/application/original-class-checklist-reader";
import {ClassChecklistCorrectionCommand} from "../src/modules/delivery/application/class-checklist-correction-command";
import {ClassChecklistHistoryReader,type ClassChecklistHistory} from "../src/modules/delivery/application/class-checklist-history-reader";
import {dispatchClassOpening} from "../src/transport/workforce/class-opening-transport";
import {dispatchBoOpeningEvidence} from "../src/transport/bo/opening-evidence-transport";
import {OccurrenceResolver} from "../src/modules/delivery/application/occurrence-resolver";
import {WorkforceStaffMemberAccessProofProvider} from "../src/modules/workforce/application/staff-member-access-proof-provider";
import {StaffCenterAssignmentReader} from "../src/modules/access-control/application/staff-center-assignment";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";
import {ClassChecklistMediaPolicy} from "../src/modules/delivery/application/class-checklist-media-policy";
import {ClassEntryAuditHistoryReader} from "../src/modules/delivery/application/class-entry-audit-history-reader";
import {ClassOccurrenceEvidenceListReader} from "../src/modules/delivery/application/class-occurrence-evidence-list-reader";
import {OpeningEvidenceReadService} from "../src/modules/delivery/application/opening-evidence-read-service";
import {ClassFirstOpeningCommand} from "../src/modules/delivery/application/class-first-opening-command";
import {verifyPrivateOpeningPhoto} from "../src/modules/delivery/application/private-opening-photo";

const id=<T extends string>(n:number)=>parseCanonicalId<T>("00000000-0000-7000-8000-"+String(n).padStart(12,"0"));
const center=id<"center">(1),other=id<"center">(2),klass=id<"running_class">(3),path=id<"path_program">(4),space=id(5),
 staff=id<"staff_member">(6),coworker=id<"staff_member">(7),template=id(8),assignment=id(9),assignment2=id(10),user=id(11),a=id(12),b=id(13),c=id(14);
const day="2026-11-30",at=day+"T00:40:00.000Z",scope={centerId:center,runningClassId:klass,localDate:day};
const projected={status:"PROJECTED",occurrenceKey:klass+":"+day,runningClassId:klass,centerId:center,localDate:day,
 pathProgramId:path,timeZone:"Asia/Ho_Chi_Minh",runningClassVersion:1,
 utcInterval:{startsAt:day+"T00:00:00.000Z",endsAt:day+"T04:00:00.000Z"},localInterval:{startsAt:day+"T07:00",endsAt:day+"T11:00"}} as ProjectedOccurrence;
const principal={staffMemberId:staff} as AccessPrincipal,coPrincipal={staffMemberId:coworker} as AccessPrincipal;
const upload:OpeningPhotoUpload={mimeType:"image/png",bytes:Uint8Array.of(137,80,78,71,13,10,26,10,1)};
const item=(itemId:string,mode:"CHECK"|"CHECK_PHOTO"="CHECK")=>({itemId,label:"Item "+itemId.slice(-2),mode,status:"PUBLISHED" as const});
type Stmt={statement:string;args:SQLInputValue[]};
type Stored={size:number;etag:string;version:string;httpMetadata:R2PutOptions["httpMetadata"];customMetadata:Record<string,string>};
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT,time_zone TEXT); CREATE TABLE learning_spaces(id TEXT PRIMARY KEY,center_id TEXT,status TEXT); CREATE TABLE running_classes(id TEXT PRIMARY KEY,center_id TEXT,learning_space_id TEXT,path_program_id TEXT,version INTEGER,status TEXT,weekday_iso INTEGER,window_starts_local TEXT,window_ends_local TEXT); CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT); CREATE TABLE workforce_shift_templates(id TEXT PRIMARY KEY,status TEXT,scope_type TEXT,center_id TEXT,start_local_time TEXT,end_local_time TEXT); CREATE TABLE workforce_shift_assignments(id TEXT PRIMARY KEY,staff_member_id TEXT,center_id TEXT,work_date TEXT,shift_template_id TEXT,status TEXT,coverage_mode TEXT,effective_start_local TEXT,effective_end_local TEXT); CREATE TABLE workforce_running_class_responsibilities(shift_assignment_id TEXT,running_class_id TEXT,status TEXT,role_type TEXT); CREATE TABLE calendar_exclusions(center_id TEXT,status TEXT,starts_on_local_date TEXT,ends_before_local_date TEXT,scope_type TEXT,path_program_id TEXT,running_class_id TEXT);");
 for(const p of ["../migrations/0180_workforce_reception_ready_receipts.sql","../migrations/0183_delivery_opening_evidence.sql","./fixtures/pap2439-checklist-configuration-schema.sql","./fixtures/pap2439-checklist-opening-schema.sql","./fixtures/pap2439-checklist-correction-schema.sql"])
  sql.exec(readFileSync(new URL(p,import.meta.url),"utf8"));
 const run=(statement:string,...args:SQLInputValue[])=>sql.prepare(statement).run(...args);
 for(const x of [center,other])run("INSERT INTO centers VALUES(?,'active','Asia/Ho_Chi_Minh')",x);
 run("INSERT INTO learning_spaces VALUES(?,?,'ACTIVE')",space,center);
 run("INSERT INTO running_classes VALUES(?,?,?,?,1,'ACTIVE',1,'07:00','11:00')",klass,center,space,path);
 run("INSERT INTO workforce_shift_templates VALUES(?,'ACTIVE','GLOBAL',NULL,'07:00','12:00')",template);
 for(const [x,s,r] of [[assignment,staff,"TEACHER"],[assignment2,coworker,"TEACHING_ASSISTANT"]] as const){
  run("INSERT INTO workforce_staff_members VALUES(?,'active')",s);
  run("INSERT INTO workforce_shift_assignments VALUES(?,?,?,?,?,'ACTIVE','FULL_SHIFT',?,?)",x,s,center,day,template,day+"T07:00",day+"T12:00");
  run("INSERT INTO workforce_running_class_responsibilities VALUES(?,?,'ACTIVE',?)",x,klass,r);
 }
 run("INSERT INTO access_users VALUES(?,?,'active')",user,staff);
 let beforeCommit:(()=>void)|undefined,afterPut:((n:number)=>void)|undefined,failPut=0,puts=0;
 const execute=({statement,args}:Stmt)=>{
  const q=sql.prepare(statement);
  return statement.trimStart().startsWith("INSERT")?{success:true,meta:{changes:Number(q.run(...args).changes)},results:[]}:
   {success:true,meta:{changes:0},results:q.all(...args)};
 };
 const bind=(statement:string,args:SQLInputValue[])=>({statement,args,first:()=>Promise.resolve(sql.prepare(statement).get(...args)??null),all:()=>Promise.resolve(execute({statement,args}))});
 const db={prepare(statement:string){return {...bind(statement,[]),bind:(...args:SQLInputValue[])=>bind(statement,args)};},batch(stmts:Stmt[]){
  if(beforeCommit&&stmts.some(s=>s.statement.startsWith("INSERT INTO delivery_class_opening_receipts"))){const f=beforeCommit;beforeCommit=undefined;f();}
  sql.exec("BEGIN IMMEDIATE");
  try{const result=stmts.map(execute);sql.exec("COMMIT");return Promise.resolve(result);}catch(e){sql.exec("ROLLBACK");return Promise.reject(e instanceof Error?e:new Error(String(e)));}
 }} as unknown as D1Database;
 const objects=new Map<string,Stored>();
 const bucket={put:(key:string,bytes:Uint8Array,options:R2PutOptions)=>{
  puts++;if(puts===failPut||objects.has(key))return Promise.resolve(null);
  const stored={size:bytes.length,etag:"etag-"+puts,version:"v1",httpMetadata:options.httpMetadata,customMetadata:{...options.customMetadata}};
  objects.set(key,stored);afterPut?.(puts);return Promise.resolve(stored);
 },head:(key:string)=>Promise.resolve(objects.get(key)??null)} as unknown as Pick<R2Bucket,"head"|"put">;
 const configuration=new OpeningChecklistConfigurationStore(db),store=new ClassFirstOpeningStore(db,bucket,"private");
 const actor={userId:user,changedAt:at};
 const configure=async(items:ReturnType<typeof item>[])=>{
  for(const i of items)await configuration.saveItem(i,0,actor);
  if(items.length)await configuration.saveAssignment(center,klass,items.map(i=>i.itemId),0,actor);
  return configuration.readRequirements(projected);
 };
 const build=(auth:(p:AccessPrincipal,o:ProjectedOccurrence)=>Promise<void>=()=>Promise.resolve(),media=true)=>
  new ClassChecklistOpeningCommand(auth,{resolve:()=>Promise.resolve(projected)},configuration,
   media?store:new ClassFirstOpeningStore(db,null,null),()=>new Date(at),media?bucket:null,media?"private":null);
 const count=(table:string)=>Number(sql.prepare("SELECT COUNT(*) n FROM "+table).get()?.n);
 const counts=()=>["delivery_class_opening_receipts","delivery_class_checklist_snapshots","delivery_opening_evidence_events","delivery_opening_evidence_photos"].map(count);
 const input=async(answers:ChecklistOpeningInput["answers"]):Promise<ChecklistOpeningInput>=>({...scope,fingerprint:(await configuration.readRequirements(projected)).fingerprint,answers});
 return {sql,run,db,configuration,configure,actor,store,bucket,objects,build,counts,input,puts:()=>puts,
  onCommit:(f:()=>void)=>{beforeCommit=f;},onPut:(f:(n:number)=>void)=>{afterPut=f;},failAt:(n:number)=>{failPut=n;}};
}
void test("no requirements needs no R2 binding, exact canonical OPEN and one zero-photo round, replay despite later config",async()=>{
 const f=fixture();try{
  const result=await f.build(undefined,false).confirm(principal,await f.input([]));
  assert.equal(result?.outcome,"CREATED");assert.deepEqual(f.counts(),[1,1,1,0]);assert.equal(f.puts(),0);
  await f.configure([item(a,"CHECK_PHOTO")]);
  const replay=await f.build(undefined,false).confirm(coPrincipal,await f.input([]));
  assert.equal(replay?.outcome,"REPLAYED");assert.deepEqual(replay?.receipt,result?.receipt);assert.deepEqual(f.counts(),[1,1,1,0]);
 }finally{f.sql.close();}
});
void test("CHECK-only requires tick, not photo, and shares ordinary evidence review",async()=>{
 const f=fixture();try{
  await f.configure([item(a)]);
  assert.equal(await f.build(undefined,false).confirm(principal,await f.input([{itemId:a,checked:false}])),null);
  assert.equal(await f.build(undefined,false).confirm(principal,await f.input([{itemId:a,checked:true,photo:upload}])),null);
  assert.deepEqual(f.counts(),[0,0,0,0]);
  const opened=await f.build(undefined,false).confirm(principal,await f.input([{itemId:a,checked:true}]));
  assert.equal(opened?.outcome,"CREATED");assert.deepEqual(f.counts(),[1,1,1,0]);
  const evidence=new OpeningEvidenceEventStore(f.db,null,null),eScope={subjectType:"CLASS" as const,openingReceiptId:opened.receipt.receiptId,centerId:center};
  const actor={staffId:coworker,effectiveCenterId:center};
  const events=await evidence.historyAdmitted(eScope,actor);assert.equal(events.length,1);assert.deepEqual(events[0]?.private_asset_ids,[]);
  const approved=await evidence.reviewAdmitted(eScope,actor,{expectedVersion:1,requestKey:createCanonicalId(),occurredAt:at,roundId:events[0].round_id,verdict:"APPROVED"});
  assert.equal(approved?.event.verdict,"APPROVED");assert.deepEqual(f.counts(),[1,1,2,0]);
 }finally{f.sql.close();}
});
void test("two required item photos have exact independent R2 bindings and one review round",async()=>{
 const f=fixture();try{
  await f.configure([item(a),item(b,"CHECK_PHOTO"),item(c,"CHECK_PHOTO")]);
  const result=await f.build().confirm(principal,await f.input([{itemId:c,checked:true,photo:upload},{itemId:a,checked:true},{itemId:b,checked:true,photo:upload}]));
  assert.equal(result?.outcome,"CREATED");assert.deepEqual(f.counts(),[1,1,1,2]);assert.equal(f.puts(),2);
  const objects=[...f.objects.values()];
  assert.deepEqual(objects.map(o=>o.customMetadata.checklistItemId),[b,c]);
  assert.ok(objects.every(o=>o.customMetadata.checklistOccurrenceKey===projected.occurrenceKey&&o.customMetadata.checklistItemVersion==="1"&&o.customMetadata.openingReceiptId===result?.receipt.receiptId));
  const snapshot=JSON.parse(String(f.sql.prepare("SELECT items_json FROM delivery_class_checklist_snapshots").get()?.items_json)) as {itemId:string;privateAssetId:string|null}[];
  assert.deepEqual(snapshot.map(x=>x.itemId),[a,b,c]);assert.equal(snapshot[0]?.privateAssetId,null);assert.equal(snapshot[1]?.privateAssetId,objects[0]?.customMetadata.privateAssetId);
  assert.equal(snapshot[2]?.privateAssetId,objects[1]?.customMetadata.privateAssetId);
  const evidence=new OpeningEvidenceEventStore(f.db,f.bucket,"private"),eScope={subjectType:"CLASS" as const,openingReceiptId:result.receipt.receiptId,centerId:center};
  const history=await evidence.historyAdmitted(eScope,{staffId:coworker,effectiveCenterId:center});
  assert.equal(history.length,1);assert.deepEqual(history[0]?.private_asset_ids,snapshot.slice(1).map(x=>x.privateAssetId));
  const assetId=snapshot[2]?.privateAssetId;assert.ok(assetId);assert.ok(await evidence.photoRecordForAuthorizedCenter(eScope,assetId));
 }finally{f.sql.close();}
});
void test("bad answers, stale fingerprint and wrong Center denied before R2",async()=>{
 const f=fixture();try{
  await f.configure([item(a),item(b,"CHECK_PHOTO")]);
  const cases=[
   await f.input([{itemId:a,checked:true},{itemId:b,checked:true}]),
   await f.input([{itemId:a,checked:true},{itemId:a,checked:true}]),
   await f.input([{itemId:a,checked:true,photo:upload},{itemId:b,checked:true,photo:upload}]),
   await f.input([{itemId:a,checked:true},{itemId:c,checked:true,photo:upload}]),
   {...await f.input([{itemId:a,checked:true},{itemId:b,checked:true,photo:upload}]),fingerprint:"old"},
   {...await f.input([{itemId:a,checked:true},{itemId:b,checked:true,photo:upload}]),centerId:other}
  ];
  for(const i of cases)assert.equal(await f.build().confirm(principal,i),null);
  assert.equal(f.puts(),0);assert.deepEqual(f.counts(),[0,0,0,0]);
 }finally{f.sql.close();}
});
void test("failed second R2 object cannot persist any opening, snapshot or round",async()=>{
 const f=fixture();try{
  await f.configure([item(b,"CHECK_PHOTO"),item(c,"CHECK_PHOTO")]);f.failAt(2);
  assert.equal(await f.build().confirm(principal,await f.input([{itemId:b,checked:true,photo:upload},{itemId:c,checked:true,photo:upload}])),null);
  assert.deepEqual(f.counts(),[0,0,0,0]);assert.equal(f.objects.size,1);
 }finally{f.sql.close();}
});
void test("item binding tamper after producer verification is rejected by store",async()=>{
 const f=fixture();try{
  const snapshot=await f.configure([item(b,"CHECK_PHOTO")]),opening=createCanonicalId();
  const record=await putAdmittedOpeningPhoto({centerId:center,openingReceiptId:opening,staffId:staff,photoReceiptId:createCanonicalId(),privateAssetId:createCanonicalId(),
   checklistBinding:{occurrenceKey:projected.occurrenceKey,itemId:b,itemVersion:1}},upload,f.bucket,"private",()=>new Date(at));
  assert.ok(record);f.objects.get(record.objectKey)!.customMetadata.checklistItemVersion="2";
  const result=await f.store.persistChecklistAdmitted(projected,staff,at,{openingReceiptId:opening,snapshot,fingerprint:snapshot.fingerprint,
   answers:[{itemId:b,checked:true,photoReceiptId:record.receipt.receiptId}],photos:[{itemId:b,record}]});
  assert.equal(result,null);assert.deepEqual(f.counts(),[0,0,0,0]);
 }finally{f.sql.close();}
});
void test("catalog edit during upload fails fresh snapshot proof",async()=>{
 const f=fixture();try{
  await f.configure([item(b,"CHECK_PHOTO")]);
  f.onPut(()=>f.run("INSERT INTO delivery_checklist_item_revisions VALUES(?,2,'Changed','CHECK_PHOTO','PUBLISHED',?,?)",b,user,at));
  assert.equal(await f.build().confirm(principal,await f.input([{itemId:b,checked:true,photo:upload}])),null);
  assert.deepEqual(f.counts(),[0,0,0,0]);
 }finally{f.sql.close();}
});
void test("catalog edit inside D1 admission causes atomic rollback",async()=>{
 const f=fixture();try{
  await f.configure([item(b,"CHECK_PHOTO")]);
  f.onCommit(()=>f.run("INSERT INTO delivery_checklist_item_revisions VALUES(?,2,'Changed','CHECK_PHOTO','PUBLISHED',?,?)",b,user,at));
  await assert.rejects(f.build().confirm(principal,await f.input([{itemId:b,checked:true,photo:upload}])),/CHECKLIST_OPEN_REQUIREMENTS_STALE/);
  assert.deepEqual(f.counts(),[0,0,0,0]);
 }finally{f.sql.close();}
});
void test("assignment revoked at D1 commit cannot create an opening",async()=>{
 const f=fixture();try{
  await f.configure([item(b,"CHECK_PHOTO")]);
  f.onCommit(()=>f.run("UPDATE workforce_running_class_responsibilities SET status='INACTIVE' WHERE shift_assignment_id=?",assignment));
  assert.equal(await f.build().confirm(principal,await f.input([{itemId:b,checked:true,photo:upload}])),null);
  assert.deepEqual(f.counts(),[0,0,0,0]);
 }finally{f.sql.close();}
});
void test("actual authorization checked twice; denied principal cannot create receipt",async()=>{
 const f=fixture();try{
  await f.configure([item(b,"CHECK_PHOTO")]);let calls=0;
  const command=f.build(()=>{calls++;return calls===2?Promise.reject(new Error("DENIED")):Promise.resolve();});
  await assert.rejects(command.confirm(principal,await f.input([{itemId:b,checked:true,photo:upload}])),/DENIED/);
  assert.equal(calls,2);assert.deepEqual(f.counts(),[0,0,0,0]);
 }finally{f.sql.close();}
});
void test("two admitted staff concurrent opening yields one canonical receipt and one review round",async()=>{
 const f=fixture();try{
  await f.configure([item(a)]);const input=await f.input([{itemId:a,checked:true}]),command=f.build(undefined,false);
  const [first,second]=await Promise.all([command.confirm(principal,input),command.confirm(coPrincipal,input)]);
  assert.deepEqual([first?.outcome,second?.outcome].sort(),["CREATED","REPLAYED"]);assert.deepEqual(first?.receipt,second?.receipt);assert.deepEqual(f.counts(),[1,1,1,0]);
 }finally{f.sql.close();}
});

void test("original read distinguishes empty checklist from legacy, exact Center and immutable photo mapping",async()=>{
 const f=fixture();try{
  const reader=new OriginalClassChecklistReader(f.db);
  assert.equal(await reader.readAdmitted(center,id(99)),null);
  await f.configure([item(a),item(b,"CHECK_PHOTO"),item(c,"CHECK_PHOTO")]);
  const opened=await f.build().confirm(principal,await f.input([{itemId:a,checked:true},{itemId:b,checked:true,photo:upload},{itemId:c,checked:true,photo:upload}]));
  assert.ok(opened);
  const receipt=opened.receipt.receiptId;
  assert.equal(await reader.readAdmitted(other,receipt),null);
  const result=await reader.readAdmitted(center,receipt);
  assert.equal(result?.kind,"CHECKLIST");assert.ok(result?.kind==="CHECKLIST");
  assert.deepEqual(result.items.map(x=>[x.itemId,x.itemVersion,x.mode,x.checked]),[[a,1,"CHECK",true],[b,1,"CHECK_PHOTO",true],[c,1,"CHECK_PHOTO",true]]);
  assert.equal(result.items[0]?.privateAssetId,null);assert.ok(result.items[1]?.privateAssetId);assert.ok(result.items[2]?.privateAssetId);
  assert.ok(Object.isFrozen(result.items)&&Object.isFrozen(result.items[0]));
  assert.ok(!JSON.stringify(result).includes("object_key")&&!JSON.stringify(result).includes("photoReceiptId")&&!JSON.stringify(result).includes("bucket"));
  await f.configuration.saveItem({...item(b,"CHECK_PHOTO"),label:"Revised later"},1,f.actor);
  assert.deepEqual(await reader.readAdmitted(center,receipt),result);
 }finally{f.sql.close();}
});
void test("empty checklist reader does not fabricate media or legacy result",async()=>{
 const f=fixture();try{
  const opened=await f.build(undefined,false).confirm(principal,await f.input([]));assert.ok(opened);
  const reader=new OriginalClassChecklistReader(f.db),result=await reader.readAdmitted(center,opened.receipt.receiptId);
  assert.equal(result?.kind,"CHECKLIST");assert.ok(result?.kind==="CHECKLIST");assert.deepEqual(result.items,[]);assert.equal(result.assignmentVersion,0);
 }finally{f.sql.close();}
});
void test("reader rejects missing or tampered snapshot instead of treating it as empty",async()=>{
 const f=fixture();try{
  const opened=await f.build(undefined,false).confirm(principal,await f.input([]));assert.ok(opened);
  const reader=new OriginalClassChecklistReader(f.db);
  f.sql.exec("DROP TRIGGER delivery_class_checklist_snapshot_no_delete;DELETE FROM delivery_class_checklist_snapshots;");
  await assert.rejects(reader.readAdmitted(center,opened.receipt.receiptId),/CHECKLIST_EVIDENCE_READ_CONFLICT/);
 }finally{f.sql.close();}
});
void test("reader fails closed when immutable item/photo relationship is corrupted",async()=>{
 const f=fixture();try{
  await f.configure([item(b,"CHECK_PHOTO")]);
  const opened=await f.build().confirm(principal,await f.input([{itemId:b,checked:true,photo:upload}]));assert.ok(opened);
  const reader=new OriginalClassChecklistReader(f.db);
  f.sql.exec("DROP TRIGGER delivery_class_checklist_snapshot_no_update;");
  f.run("UPDATE delivery_class_checklist_snapshots SET items_json=json_set(items_json,'$[0].privateAssetId',?)",id(99));
  await assert.rejects(reader.readAdmitted(center,opened.receipt.receiptId),/CHECKLIST_EVIDENCE_READ_CONFLICT/);
 }finally{f.sql.close();}
});

void test("correction command binds original item, appends one round, exact replay without new PUT",async()=>{
 const f=fixture();try{
  await f.configure([item(a),item(b,"CHECK_PHOTO"),item(c,"CHECK_PHOTO")]);
  const opened=await f.build().confirm(principal,await f.input([{itemId:a,checked:true},{itemId:b,checked:true,photo:upload},{itemId:c,checked:true,photo:upload}]));assert.ok(opened);
  const eScope={subjectType:"CLASS" as const,openingReceiptId:opened.receipt.receiptId,centerId:center};
  const evidence=new OpeningEvidenceEventStore(f.db,f.bucket,"private"),reviewActor={staffId:coworker,effectiveCenterId:center};
  const history=await evidence.historyAdmitted(eScope,reviewActor);
  const first=history[0];assert.ok(first); const rejected=await evidence.reviewAdmitted(eScope,reviewActor,{expectedVersion:1,requestKey:createCanonicalId(),occurredAt:at,roundId:first.round_id,verdict:"REJECTED",reason:"Retake tools"});assert.equal(rejected?.event.verdict,"REJECTED");
  await f.configuration.saveItem({...item(c,"CHECK_PHOTO"),status:"RETIRED"},1,f.actor);
  const cmd=new ClassChecklistCorrectionCommand(()=>Promise.resolve({staffId:staff,effectiveCenterId:center}),f.db,f.bucket,"private",()=>new Date(at));
  const req={expectedVersion:2,requestKey:createCanonicalId(),photos:[{itemId:c,itemVersion:1,upload}],note:"New photo"};
  const result=await cmd.append(principal,eScope,req);
  assert.equal(result?.outcome,"CREATED");assert.equal(result.event.version,3);assert.equal(result.event.items[0]?.itemId,c);assert.equal(result.event.items[0]?.itemVersion,1);
  assert.deepEqual(f.counts(),[1,1,3,3]);assert.equal(f.puts(),3);
  const replay=await cmd.append(principal,eScope,req);
  assert.equal(replay?.outcome,"REPLAYED");assert.deepEqual(replay.event,result.event);assert.equal(f.puts(),3);
  assert.ok(!JSON.stringify(result).includes("object_key")&&!JSON.stringify(result).includes("bucket"));
  await assert.rejects(cmd.append(principal,eScope,{...req,note:"Changed"}),/CHECKLIST_CORRECTION_IDEMPOTENCY_CONFLICT/);
  assert.equal(await cmd.append(principal,eScope,{...req,requestKey:createCanonicalId()}),null);assert.equal(f.puts(),3);
  const end=await evidence.historyAdmitted(eScope,reviewActor);assert.equal(end[1]?.verdict,"REJECTED");assert.equal(end[2]?.kind,"SUBMISSION");
 }finally{f.sql.close();}
});
void test("correction denied after upload and concurrent exact retries cannot create duplicate rounds",async()=>{
 const f=fixture();try{
  await f.configure([item(b,"CHECK_PHOTO")]);const opened=await f.build().confirm(principal,await f.input([{itemId:b,checked:true,photo:upload}]));assert.ok(opened);
  const eScope={subjectType:"CLASS" as const,openingReceiptId:opened.receipt.receiptId,centerId:center};
  const req={expectedVersion:1,requestKey:createCanonicalId(),photos:[{itemId:b,itemVersion:1,upload}]};
  let calls=0;
  const denied=new ClassChecklistCorrectionCommand(()=>++calls===2?Promise.reject(new Error("DENIED")):Promise.resolve({staffId:staff,effectiveCenterId:center}),f.db,f.bucket,"private",()=>new Date(at));
  await assert.rejects(denied.append(principal,eScope,req),/DENIED/);assert.deepEqual(f.counts(),[1,1,1,1]);
  const cmd=new ClassChecklistCorrectionCommand(()=>Promise.resolve({staffId:staff,effectiveCenterId:center}),f.db,f.bucket,"private",()=>new Date(at));
  const both=await Promise.all([cmd.append(principal,eScope,req),cmd.append(principal,eScope,req)]);
  assert.deepEqual(both.map(x=>x?.outcome).sort(),["CREATED","REPLAYED"]);assert.deepEqual(both[0]?.event,both[1]?.event);assert.deepEqual(f.counts(),[1,1,2,2]);
 }finally{f.sql.close();}
});
void test("correction R2 failure and staff deactivation at commit do not add a round",async()=>{
 const f=fixture();try{
  await f.configure([item(b,"CHECK_PHOTO"),item(c,"CHECK_PHOTO")]);const opened=await f.build().confirm(principal,await f.input([{itemId:b,checked:true,photo:upload},{itemId:c,checked:true,photo:upload}]));assert.ok(opened);
  const eScope={subjectType:"CLASS" as const,openingReceiptId:opened.receipt.receiptId,centerId:center};
  const req={expectedVersion:1,requestKey:createCanonicalId(),photos:[{itemId:b,itemVersion:1,upload},{itemId:c,itemVersion:1,upload}]};
  const cmd=new ClassChecklistCorrectionCommand(()=>Promise.resolve({staffId:staff,effectiveCenterId:center}),f.db,f.bucket,"private",()=>new Date(at));
  f.failAt(4);assert.equal(await cmd.append(principal,eScope,req),null);assert.deepEqual(f.counts(),[1,1,1,2]);
  f.onPut(n=>{if(n===6)f.run("UPDATE workforce_staff_members SET status='inactive' WHERE id=?",staff)});
  assert.equal(await cmd.append(principal,eScope,req),null);assert.deepEqual(f.counts(),[1,1,1,2]);
 }finally{f.sql.close();}
});

void test("history projection retains original photos, rejection, correction mapping and review",async()=>{
 const f=fixture();try{
  await f.configure([item(a),item(b,"CHECK_PHOTO"),item(c,"CHECK_PHOTO")]);
  const opened=await f.build().confirm(principal,await f.input([{itemId:a,checked:true},{itemId:b,checked:true,photo:upload},{itemId:c,checked:true,photo:upload}]));assert.ok(opened);
  const eScope={subjectType:"CLASS" as const,openingReceiptId:opened.receipt.receiptId,centerId:center};
  const store=new OpeningEvidenceEventStore(f.db,f.bucket,"private"),reviewer={staffId:coworker,effectiveCenterId:center};
  const first=(await store.historyAdmitted(eScope,reviewer))[0];assert.ok(first);
  const rejection=await store.reviewAdmitted(eScope,reviewer,{expectedVersion:1,requestKey:createCanonicalId(),occurredAt:at,roundId:first.round_id,verdict:"REJECTED",reason:"Retake tools"});assert.ok(rejection);
  const cmd=new ClassChecklistCorrectionCommand(()=>Promise.resolve({staffId:staff,effectiveCenterId:center}),f.db,f.bucket,"private",()=>new Date(at));
  const correction=await cmd.append(principal,eScope,{expectedVersion:2,requestKey:createCanonicalId(),photos:[{itemId:b,itemVersion:1,upload}],note:"Corrected tools"});assert.ok(correction);
  const accepted=await store.reviewAdmitted(eScope,reviewer,{expectedVersion:3,requestKey:createCanonicalId(),occurredAt:at,roundId:correction.event.roundId,verdict:"APPROVED"});assert.ok(accepted);
  const reader=new ClassChecklistHistoryReader(f.db),result=await reader.readAdmitted(center,eScope.openingReceiptId);
  assert.ok(result?.kind==="CHECKLIST");assert.equal(result.version,4);
  const [initial,rejected,second,approved]=result.history;
  assert.ok(initial?.kind==="SUBMISSION"&&rejected?.kind==="REVIEW"&&second?.kind==="SUBMISSION"&&approved?.kind==="REVIEW");
  assert.deepEqual(initial.items.map(x=>x.itemId),[b,c]);assert.equal(rejected.verdict,"REJECTED");
  assert.deepEqual(second.items,correction.event.items);assert.equal(second.note,"Corrected tools");assert.equal(approved.verdict,"APPROVED");
  assert.ok(Object.isFrozen(result.history));assert.ok(!JSON.stringify(result).includes("object_key")&&!JSON.stringify(result).includes("bucket"));
  await f.configuration.saveItem({...item(b,"CHECK_PHOTO"),label:"Changed later"},1,f.actor);
  assert.deepEqual(await reader.readAdmitted(center,eScope.openingReceiptId),result);
  assert.equal(await reader.readAdmitted(other,eScope.openingReceiptId),null);
 }finally{f.sql.close();}
});
void test("zero-photo opening projects an empty initial media set without inventing a correction",async()=>{
 const f=fixture();try{
  const opened=await f.build(undefined,false).confirm(principal,await f.input([]));assert.ok(opened);
  const result=await new ClassChecklistHistoryReader(f.db).readAdmitted(center,opened.receipt.receiptId);
  assert.ok(result?.kind==="CHECKLIST");assert.equal(result.version,1);
  const first=result.history[0];assert.ok(first?.kind==="SUBMISSION");assert.deepEqual(first.items,[]);
 }finally{f.sql.close();}
});
void test("history fails closed on corrupted correction map even though the original snapshot remains intact",async()=>{
 const f=fixture();try{
  await f.configure([item(b,"CHECK_PHOTO")]);const opened=await f.build().confirm(principal,await f.input([{itemId:b,checked:true,photo:upload}]));assert.ok(opened);
  const eScope={subjectType:"CLASS" as const,openingReceiptId:opened.receipt.receiptId,centerId:center};
  const cmd=new ClassChecklistCorrectionCommand(()=>Promise.resolve({staffId:staff,effectiveCenterId:center}),f.db,f.bucket,"private",()=>new Date(at));
  assert.ok(await cmd.append(principal,eScope,{expectedVersion:1,requestKey:createCanonicalId(),photos:[{itemId:b,itemVersion:1,upload}]}));
  f.sql.exec("DROP TRIGGER delivery_opening_evidence_immutable_update;");
  f.run("UPDATE delivery_opening_evidence_events SET checklist_correction_json=json_set(checklist_correction_json,'$[0].itemVersion',2) WHERE version=2");
  await assert.rejects(new ClassChecklistHistoryReader(f.db).readAdmitted(center,eScope.openingReceiptId),/CHECKLIST_HISTORY_READ_CONFLICT/);
 }finally{f.sql.close();}
});

void test("media policy blocks generic append for checklist receipts and binds initial and correction assets",async()=>{
 const f=fixture();try{
  await f.configure([item(b,"CHECK_PHOTO"),item(c,"CHECK_PHOTO")]);
  const opened=await f.build().confirm(principal,await f.input([{itemId:b,checked:true,photo:upload},{itemId:c,checked:true,photo:upload}]));assert.ok(opened);
  const s={subjectType:"CLASS" as const,centerId:center,openingReceiptId:opened.receipt.receiptId};
  const policy=new ClassChecklistMediaPolicy(f.db);
  await assert.rejects(policy.requireLegacyAppend(s),/CHECKLIST_ITEM_BOUND_APPEND_REQUIRED/);
  assert.equal(f.puts(),2);
  const original=await new OriginalClassChecklistReader(f.db).readAdmitted(center,s.openingReceiptId);assert.ok(original?.kind==="CHECKLIST");
  const originalAsset=original.items[0]?.privateAssetId;assert.ok(originalAsset);
  const proof=await policy.photoAdmitted(s,originalAsset);assert.ok(proof?.kind==="CHECKLIST");
  assert.deepEqual(proof.binding,{occurrenceKey:klass+":"+day,itemId:b,itemVersion:1});
  const command=new ClassChecklistCorrectionCommand(()=>Promise.resolve({staffId:staff,effectiveCenterId:center}),f.db,f.bucket,"private",()=>new Date(at));
  const result=await command.append(principal,s,{expectedVersion:1,requestKey:createCanonicalId(),photos:[{itemId:c,itemVersion:1,upload}]});assert.ok(result);
  const asset=result.event.items[0]?.privateAssetId;assert.ok(asset);
  const admission=await policy.photoAdmitted(s,asset);assert.ok(admission?.kind==="CHECKLIST");assert.equal(admission.binding.itemId,c);
  const record=await new OpeningEvidenceEventStore(f.db,f.bucket,"private").photoRecordForAuthorizedCenter(s,asset);assert.ok(record);
  const scopeForStorage={centerId:center,openingReceiptId:s.openingReceiptId,staffId:staff,checklistBinding:admission.binding};
  assert.ok(await verifyPrivateOpeningPhoto(record,scopeForStorage,f.bucket,"private"));
  const stored=f.objects.get(record.objectKey);assert.ok(stored);stored.customMetadata.checklistItemId=b;
  assert.equal(await verifyPrivateOpeningPhoto(record,scopeForStorage,f.bucket,"private"),null);
  assert.equal(await policy.photoAdmitted({...s,centerId:other},asset),null);
  assert.equal(await policy.photoAdmitted(s,id(99)),null);
 }finally{f.sql.close();}
});
void test("empty checklist is not a legacy receipt and absent/foreign records cannot authorize upload",async()=>{
 const f=fixture();try{
  const opened=await f.build(undefined,false).confirm(principal,await f.input([]));assert.ok(opened);
  const s={subjectType:"CLASS" as const,centerId:center,openingReceiptId:opened.receipt.receiptId};
  const policy=new ClassChecklistMediaPolicy(f.db);
  for(const scope of [s,{...s,centerId:other},{...s,openingReceiptId:id(99)}])
   await assert.rejects(policy.requireLegacyAppend(scope),/CHECKLIST_ITEM_BOUND_APPEND_REQUIRED/);
  assert.equal(await policy.photoAdmitted(s,id(99)),null);assert.equal(f.puts(),0);
 }finally{f.sql.close();}
});
void test("existing photo-only CLASS remains legacy, but failed lookup cannot fall back to legacy",async()=>{
 const f=fixture();try{
  const command=new ClassFirstOpeningCommand(()=>Promise.resolve(),{resolve:()=>Promise.resolve(projected)},f.store,()=>new Date(at),f.bucket,"private");
  const opened=await command.confirm(principal,{...scope,photo:upload});assert.ok(opened);
  const s={subjectType:"CLASS" as const,centerId:center,openingReceiptId:opened.receipt.receiptId};
  const policy=new ClassChecklistMediaPolicy(f.db);
  await policy.requireLegacyAppend(s);
  const photos=await new OpeningEvidenceEventStore(f.db,f.bucket,"private").historyAdmitted(s,{staffId:staff,effectiveCenterId:center});
  const asset=photos[0]?.private_asset_id;assert.ok(asset);
  assert.deepEqual(await policy.photoAdmitted(s,asset),{kind:"LEGACY"});
  assert.equal(await policy.photoAdmitted(s,id(99)),null);
  f.sql.exec("DROP TABLE delivery_class_checklist_snapshots");
  await assert.rejects(policy.requireLegacyAppend(s));
 }finally{f.sql.close();}
});

void test("TOS and BO transport require scoped item correction, replay, and verified private photo bytes",async t=>{
 const f=fixture();try{
  t.mock.timers.enable({apis:["Date"],now:new Date(at)});
  f.sql.exec("ALTER TABLE running_classes ADD COLUMN operational_name TEXT DEFAULT 'QA class'; ALTER TABLE workforce_shift_templates ADD COLUMN display_label TEXT DEFAULT 'QA shift'; ALTER TABLE workforce_staff_members ADD COLUMN display_label TEXT DEFAULT 'QA staff'; CREATE TABLE workforce_staff_registration_requests(id TEXT,approved_staff_member_id TEXT,approved_access_user_id TEXT,status TEXT,reviewed_at TEXT,reviewed_by_user_id TEXT,government_id_last4 TEXT,display_label TEXT); CREATE TABLE workforce_staff_registration_documents(registration_request_id TEXT,document_kind TEXT,side TEXT)");
  t.mock.method(OccurrenceResolver.prototype,"resolve",()=>Promise.resolve(projected));
  t.mock.method(WorkforceStaffMemberAccessProofProvider.prototype,"getProof",()=>Promise.resolve({active:true,staffMemberId:staff}));
  t.mock.method(StaffCenterAssignmentReader.prototype,"require",()=>Promise.resolve());
  let allowAppend=true,allowView=true;
  const access={validatePrincipal:()=>Promise.resolve(principal),authorizeSurface:()=>Promise.resolve(),authorize:(_actor:unknown,permission:string)=>{
   if((permission==="delivery.class_opening.append_self"&&!allowAppend)||(!allowView&&permission.endsWith("view")))return Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"ACL denied",category:"forbidden",httpStatus:403}));
   return Promise.resolve();
  }} as unknown as AccessService;
  const env={DB:f.db,MEMBER_MEDIA:{...f.bucket,get:(key:string)=>{
   const stored=f.objects.get(key);return Promise.resolve(stored?{...stored,arrayBuffer:()=>Promise.resolve(Uint8Array.from(upload.bytes).buffer)}:null);
  }},MEMBER_MEDIA_BUCKET_IDENTITY:"private",APP_ENV:"development",CLASS_OPENING_CHECKLIST_MODE:"CHECKLIST_V1"} as unknown as Env;
  await f.configure([item(a),item(b,"CHECK_PHOTO")]);const opened=await f.build().confirm(principal,await f.input([{itemId:a,checked:true},{itemId:b,checked:true,photo:upload}]));assert.ok(opened);
  const openingReceiptId=opened.receipt.receiptId,photo={mimeType:upload.mimeType,base64:Buffer.from(upload.bytes).toString("base64")};
  const req={...scope,openingReceiptId,expectedVersion:1,requestKey:createCanonicalId(),itemPhotos:[{itemId:b,itemVersion:1,photo}]};
  const append=(payload:Record<string,unknown>)=>dispatchClassOpening(env,access,principal,"POST","class-opening/append",payload);
  const status=(n:number)=>(e:unknown)=>e instanceof DomainError&&e.httpStatus===n;
  const {itemPhotos:unused,...base}=req;assert.ok(unused.length);
  await assert.rejects(append({...base,photo}),status(409));
  await assert.rejects(append({...req,itemPhotos:[{itemId:a,itemVersion:1,photo}]}),status(400));
  await assert.rejects(append({...req,itemPhotos:[{itemId:b,itemVersion:2,photo}]}),status(400));
  await assert.rejects(append({...req,centerId:other}),status(403));
  allowAppend=false;await assert.rejects(append(req),status(403));allowAppend=true;
  assert.equal(f.puts(),1);
  const result=await append(req);
  assert.ok(result);const data=result.data as {checklist:Extract<ClassChecklistHistory,{kind:"CHECKLIST"}>};
  assert.equal(data.checklist.version,2);const correction=data.checklist.history[1];assert.ok(correction?.kind==="SUBMISSION");
  const asset=correction.items[0]?.privateAssetId;assert.ok(asset);
  assert.equal(f.puts(),2);assert.deepEqual(f.counts(),[1,1,2,2]);
  assert.deepEqual((await append(req))?.data,result.data);assert.equal(f.puts(),2);
  await assert.rejects(append({...req,requestKey:createCanonicalId()}),status(409));
  await assert.rejects(append({...req,note:"changed"}),status(409));assert.equal(f.puts(),2);
  const tosRead=()=>dispatchClassOpening(env,access,principal,"GET","class-opening/photo",{...scope,openingReceiptId,assetId:asset});
  const boRead=(cId:string)=>dispatchBoOpeningEvidence(env,access,principal,{method:"GET",path:"opening-evidence/CLASS/"+openingReceiptId+"/photo/"+asset,resource:{centerId:cId}});
  const expected={mimeType:photo.mimeType,base64:photo.base64};
  assert.deepEqual((await tosRead())?.data,expected);
  assert.deepEqual((await boRead(center))?.body,{data:expected});
  const detail=await dispatchBoOpeningEvidence(env,access,principal,{method:"GET",path:"opening-evidence/CLASS/"+openingReceiptId,resource:{centerId:center}});
  assert.ok(detail);assert.deepEqual((detail.body.data as {checklist:unknown}).checklist,data.checklist);
  await assert.rejects(boRead(other),status(404));
  allowView=false;await assert.rejects(boRead(center),status(403));allowView=true;
  const record=await new OpeningEvidenceEventStore(f.db,f.bucket,"private").photoRecordForAuthorizedCenter({subjectType:"CLASS",centerId:center,openingReceiptId},asset);assert.ok(record);
  const stored=f.objects.get(record.objectKey);assert.ok(stored);stored.customMetadata.checklistItemId=a;
  await assert.rejects(tosRead(),status(404));await assert.rejects(boRead(center),status(404));
  assert.deepEqual(f.counts(),[1,1,2,2]);assert.equal(f.puts(),2);
 }finally{f.sql.close();}
});

void test("TOS initial opening transport requires exact current checklist; CHECK-only and empty need no R2",async t=>{
 t.mock.timers.enable({apis:["Date"],now:new Date(at)});
 t.mock.method(OccurrenceResolver.prototype,"resolve",()=>Promise.resolve(projected));
 t.mock.method(WorkforceStaffMemberAccessProofProvider.prototype,"getProof",()=>Promise.resolve({active:true,staffMemberId:staff}));
 t.mock.method(StaffCenterAssignmentReader.prototype,"require",()=>Promise.resolve());
 let allowConfirm=true;
 const access={validatePrincipal:()=>Promise.resolve(principal),authorizeSurface:()=>Promise.resolve(),authorize:(_actor:unknown,permission:string)=>{
  if(permission==="delivery.class_opening.confirm_self"&&!allowConfirm)return Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"ACL denied",category:"forbidden",httpStatus:403}));
  return Promise.resolve();
 }} as unknown as AccessService;
 for(const items of [[],[item(a)],[item(b,"CHECK_PHOTO")]]){
  const f=fixture();try{
   f.sql.exec("ALTER TABLE workforce_staff_members ADD COLUMN display_label TEXT DEFAULT 'QA staff'; CREATE TABLE workforce_staff_registration_requests(id TEXT,approved_staff_member_id TEXT,approved_access_user_id TEXT,status TEXT,reviewed_at TEXT,reviewed_by_user_id TEXT,government_id_last4 TEXT,display_label TEXT); CREATE TABLE workforce_staff_registration_documents(registration_request_id TEXT,document_kind TEXT,side TEXT)");
   const requirements=await f.configure(items),requiresPhoto=items.some(i=>i.mode==="CHECK_PHOTO");
   const env={DB:f.db,APP_ENV:"development",CLASS_OPENING_CHECKLIST_MODE:"CHECKLIST_V1",...(requiresPhoto?{MEMBER_MEDIA:f.bucket,MEMBER_MEDIA_BUCKET_IDENTITY:"private"}:{})} as unknown as Env;
   const read=()=>dispatchClassOpening(env,access,principal,"GET","class-opening",scope);
   const confirm=(body:Record<string,unknown>)=>dispatchClassOpening(env,access,principal,"POST","class-opening",{...scope,...body});
   const status=(n:number)=>(e:unknown)=>e instanceof DomainError&&e.httpStatus===n;
   const data=(await read())?.data as {state:string;canConfirm:boolean;requirements:typeof requirements};
   assert.equal(data.state,"NOT_OPENED");assert.equal(data.canConfirm,true);assert.deepEqual(data.requirements,requirements);
   const photo={mimeType:upload.mimeType,base64:Buffer.from(upload.bytes).toString("base64")};
   const answers=items.map(i=>({itemId:i.itemId,checked:true,...(i.mode==="CHECK_PHOTO"?{photo}:{})}));
   const req={fingerprint:requirements.fingerprint,answers};
   await assert.rejects(confirm({photo}),status(409));await assert.rejects(confirm({}),status(400));
   await assert.rejects(confirm({...req,fingerprint:"stale"}),status(409));
   allowConfirm=false;await assert.rejects(confirm(req),status(403));allowConfirm=true;
   if(items.length)await assert.rejects(confirm({...req,answers:answers.map(x=>({...x,checked:false}))}),status(409));
   if(requiresPhoto)await assert.rejects(confirm({...req,answers:items.map(i=>({itemId:i.itemId,checked:true}))}),status(409));
   assert.deepEqual(f.counts(),[0,0,0,0]);assert.equal(f.puts(),0);
   const result=await confirm(req);assert.ok(result);
   const opened=result.data as {state:string;receipt:unknown;requirements:unknown;canConfirm:boolean;checklist:Extract<ClassChecklistHistory,{kind:"CHECKLIST"}>};
   assert.equal(opened.state,"OPENED");assert.equal(opened.canConfirm,false);assert.equal(opened.requirements,null);
   assert.deepEqual(opened.checklist.original.items.map(i=>[i.itemId,i.checked]),items.map(i=>[i.itemId,true]));
   assert.deepEqual(f.counts(),[1,1,1,requiresPhoto?1:0]);assert.equal(f.puts(),requiresPhoto?1:0);
   assert.deepEqual((await confirm(req))?.data,result.data);assert.deepEqual((await confirm({photo}))?.data,result.data);
   assert.equal(f.puts(),requiresPhoto?1:0);
  }finally{f.sql.close();}
 }
});

void test("class audit reader projects bypass-only and later real opening without fabricating a receipt",async()=>{
 const f=fixture();try{
  f.sql.exec(readFileSync(new URL("../migrations/0001_platform_foundation.sql",import.meta.url),"utf8"));
  const record=(when:string,who:string,staffId:string)=>{const auditId=createCanonicalId();f.run("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json) VALUES(?,?,?,'user',?,'CLASS_ENTRY_WITHOUT_OPENING','running_class',?,'succeeded','development',?)",auditId,when,createCanonicalId(),who,klass,JSON.stringify({kind:"CLASS_ENTRY_WITHOUT_OPENING",...scope,occurrenceKey:klass+":"+day,runningClassVersion:1,staffId,actorUserId:who,occurredAt:when,actorEmail:"private@example.invalid"}));return auditId;};
  const reader=new ClassEntryAuditHistoryReader(f.db);
  assert.equal(await reader.readAdmitted(scope),null);
  const first=record(at,user,staff),second=record(day+"T00:41:00.000Z",user,staff);
  const before=await reader.readAdmitted(scope);assert.ok(before);
  assert.equal(before.openingState,"NOT_OPENED");assert.equal(before.openingReceiptId,null);assert.equal(before.openedAt,null);assert.equal(before.canReviewWithoutSubmission,false);
  assert.equal(before.bypassCount,2);assert.deepEqual(before.history.map(h=>h.eventId),[first,second]);assert.deepEqual(f.counts(),[0,0,0,0]);assert.equal(f.puts(),0);
  assert.equal(JSON.stringify(before).includes("private@example.invalid"),false);
  assert.equal((await reader.readAdmitted(scope,1,1))?.history[0]?.eventId,second);
  assert.equal(await reader.readAdmitted({...scope,centerId:other}),null);
  assert.equal(await reader.readAdmitted({...scope,localDate:"2026-12-01"}),null);
  const opened=await f.build(undefined,false).confirm(principal,await f.input([]));assert.ok(opened);
  const after=await reader.readAdmitted(scope);assert.ok(after);assert.equal(after.openingState,"OPENED");assert.equal(after.openingReceiptId,opened.receipt.receiptId);assert.deepEqual(after.history,before.history);
  assert.equal(after.bypassCount,2);assert.deepEqual(f.counts(),[1,1,1,0]);
  assert.throws(()=>f.run("DELETE FROM audit_events WHERE id=?",first),/append-only/);
 }finally{f.sql.close();}
});

void test("confirmed entry persists only immutable audit and replay receipt, later OPEN retains history",async()=>{
 const f=fixture();try{
  f.sql.exec(readFileSync(new URL("../migrations/0001_platform_foundation.sql",import.meta.url),"utf8"));
  const migration=readFileSync(new URL("../migrations/0003_open_studio_delivery_foundation.sql",import.meta.url),"utf8");
  f.sql.exec(migration.slice(migration.indexOf("CREATE TABLE command_receipts ("),migration.indexOf("CREATE TRIGGER command_receipt_registration_state")));
  const context={requestId:createCanonicalId<"request">(),environment:"development" as const,actor:{actorType:"user" as const,actorId:parseCanonicalId<"access_user">(user),subject:"synthetic"}};
  const key=createCanonicalId(),record=(k:string,time=at)=>f.store.recordConfirmedEntryAdmitted(context,projected,staff,k,time);
  const [first,retry]=await Promise.all([record(key),record(key)]);
  assert.ok(first&&retry);assert.deepEqual(first.event,retry.event);assert.deepEqual([first.outcome,retry.outcome].sort(),["CREATED","REPLAYED"]);
  assert.deepEqual((await record(key,day+"T00:42:00.000Z"))?.event,first.event);
  const second=await record(createCanonicalId(),day+"T00:43:00.000Z");assert.ok(second);assert.notEqual(second.event.eventId,first.event.eventId);
  assert.deepEqual(f.counts(),[0,0,0,0]);assert.equal(f.puts(),0);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM audit_events").get()?.n,2);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM command_receipts").get()?.n,2);
  assert.equal(await f.store.recordConfirmedEntryAdmitted(context,projected,coworker,createCanonicalId(),at),null);
  assert.equal(await f.store.recordConfirmedEntryAdmitted(context,{...projected,centerId:other},staff,createCanonicalId(),at),null);
  f.run("UPDATE access_users SET status='inactive' WHERE id=?",user);assert.equal(await record(key),null);
  f.run("UPDATE access_users SET status='active' WHERE id=?",user);
  const opened=await f.build(undefined,false).confirm(principal,await f.input([]));assert.ok(opened);
  assert.equal(await record(createCanonicalId()),null);assert.deepEqual((await record(key))?.event,first.event);
  const history=await new ClassEntryAuditHistoryReader(f.db).readAdmitted(scope);assert.equal(history?.bypassCount,2);assert.equal(history?.openingReceiptId,opened.receipt.receiptId);
  assert.deepEqual(f.counts(),[1,1,1,0]);
 }finally{f.sql.close();}
});

function auditFixture(){
 const f=fixture();
 f.sql.exec(readFileSync(new URL("../migrations/0001_platform_foundation.sql",import.meta.url),"utf8"));
 const migration=readFileSync(new URL("../migrations/0003_open_studio_delivery_foundation.sql",import.meta.url),"utf8");
 f.sql.exec(migration.slice(migration.indexOf("CREATE TABLE command_receipts ("),migration.indexOf("CREATE TRIGGER command_receipt_registration_state")));
 const context={requestId:createCanonicalId<"request">(),environment:"development" as const,actor:{actorType:"user" as const,actorId:parseCanonicalId<"access_user">(user),subject:"synthetic"}};
 return {...f,record:(key:string)=>f.store.recordConfirmedEntryAdmitted(context,projected,staff,key,at),auditCounts:()=>["audit_events","command_receipts"].map(table=>Number(f.sql.prepare("SELECT count(*) n FROM "+table).get()?.n))};
}
void test("audit receipt failure rolls back the audit and permits a clean retry",async()=>{
 const f=auditFixture();try{
  f.sql.exec("CREATE TRIGGER qa_reject_entry_receipt BEFORE INSERT ON command_receipts BEGIN SELECT RAISE(ABORT,'QA_RECEIPT_FAILURE'); END");
  const key=createCanonicalId();
  await assert.rejects(f.record(key),/QA_RECEIPT_FAILURE/);
  assert.deepEqual(f.auditCounts(),[0,0]);assert.deepEqual(f.counts(),[0,0,0,0]);assert.equal(f.puts(),0);
  f.sql.exec("DROP TRIGGER qa_reject_entry_receipt");
  const saved=await f.record(key);assert.equal(saved?.outcome,"CREATED");
  assert.deepEqual(f.auditCounts(),[1,1]);
  assert.equal((await f.record(key))?.outcome,"REPLAYED");assert.deepEqual(f.auditCounts(),[1,1]);
 }finally{f.sql.close();}
});
void test("concurrent confirmed entry and canonical opening never fabricate or duplicate opening",async()=>{
 for(const openingFirst of [true,false]){
  const f=auditFixture();try{
   const input=await f.input([]),key=createCanonicalId();
   const opening=()=>f.build(undefined,false).confirm(principal,input),entry=()=>f.record(key);
   const [opened,entered]=openingFirst?await Promise.all([opening(),entry()]):await Promise.all([entry(),opening()]).then(([e,o])=>[o,e] as const);
   assert.ok(opened);assert.deepEqual(f.counts(),[1,1,1,0]);assert.equal(f.puts(),0);
   assert.deepEqual(f.auditCounts(),entered?[1,1]:[0,0]);
   const history=await new ClassEntryAuditHistoryReader(f.db).readAdmitted(scope);assert.ok(history);
   assert.equal(history.openingState,"OPENED");assert.equal(history.openingReceiptId,opened.receipt.receiptId);
   assert.equal(history.bypassCount,entered?1:0);
   assert.equal(await f.record(createCanonicalId()),null);
   assert.deepEqual((await f.record(key))?.event,entered?.event);
   assert.deepEqual(f.auditCounts(),entered?[1,1]:[0,0]);
  }finally{f.sql.close();}
 }
});

void test("class occurrence list preserves one stable row across repeated audit and later OPEN",async()=>{
 const f=auditFixture();try{
  f.sql.exec("ALTER TABLE running_classes ADD COLUMN operational_name TEXT DEFAULT 'QA Class'");
  const reader=new ClassOccurrenceEvidenceListReader(f.db),query={centerId:center,offset:0,limit:10};
  assert.deepEqual(await reader.listAdmitted(query),{total:0,rows:[]});
  const first=await f.record(createCanonicalId()),second=await f.record(createCanonicalId());assert.ok(first&&second);
  const before=await reader.listAdmitted(query);assert.equal(before.total,1);assert.equal(before.rows[0]?.bypassCount,2);assert.equal(before.rows[0]?.openingReceiptId,null);assert.equal(before.rows[0]?.openingState,"NOT_OPENED");
  assert.equal(before.rows[0]?.occurrenceKey,klass+":"+day);assert.equal(before.rows[0]?.latestBypass?.eventId,second.event.eventId);
  assert.deepEqual(await reader.listAdmitted({...query,centerId:other}),{total:0,rows:[]});
  assert.deepEqual(await reader.listAdmitted({...query,startDate:"2026-12-01"}),{total:0,rows:[]});
  assert.deepEqual(await reader.listAdmitted({...query,offset:1}),{total:1,rows:[]});
  const opened=await f.build(undefined,false).confirm(principal,await f.input([]));assert.ok(opened);
  const after=await reader.listAdmitted(query);assert.equal(after.total,1);assert.equal(after.rows[0]?.openingState,"OPENED");assert.equal(after.rows[0]?.openingReceiptId,opened.receipt.receiptId);assert.equal(after.rows[0]?.occurrenceKey,before.rows[0]?.occurrenceKey);assert.equal(after.rows[0]?.bypassCount,2);
  assert.deepEqual(after.rows[0]?.latestBypass,before.rows[0]?.latestBypass);
  assert.equal(Object.hasOwn(after.rows[0],"reviewStatus"),false);
 }finally{f.sql.close();}
});

void test("stable occurrence detail preserves bypass history and actual CHECK-only review without invented evidence",async()=>{
 const f=auditFixture();try{
  f.sql.exec("ALTER TABLE running_classes ADD COLUMN operational_name TEXT DEFAULT 'QA class'; ALTER TABLE workforce_shift_templates ADD COLUMN display_label TEXT DEFAULT 'QA shift'; ALTER TABLE workforce_staff_members ADD COLUMN display_label TEXT DEFAULT 'QA staff'; CREATE TABLE workforce_staff_registration_requests(id TEXT,approved_staff_member_id TEXT,approved_access_user_id TEXT,status TEXT,reviewed_at TEXT,reviewed_by_user_id TEXT,government_id_last4 TEXT,display_label TEXT); CREATE TABLE workforce_staff_registration_documents(registration_request_id TEXT,document_kind TEXT,side TEXT)");
  const reads=new OpeningEvidenceReadService(f.db);
  assert.equal(await reads.detailClassOccurrence(scope,coworker),null);
  const first=await f.record(createCanonicalId()),second=await f.record(createCanonicalId());assert.ok(first&&second);
  const before=await reads.detailClassOccurrence(scope,coworker);assert.ok(before);
  assert.equal(before.audit.openingState,"NOT_OPENED");assert.equal(before.audit.openingReceiptId,null);assert.equal(before.audit.bypassCount,2);
  assert.equal(before.evidence,null);assert.equal(before.checklist,null);
  assert.equal(await reads.detailClassOccurrence({...scope,centerId:other},coworker),null);
  assert.equal(await reads.detailClassOccurrence({...scope,localDate:"2026-12-01"},coworker),null);
  assert.equal((await reads.detailClassOccurrence(scope,coworker,false,1,1))?.audit.history.length,1);
  assert.deepEqual((await reads.detailClassOccurrence(scope,coworker,false,1,2))?.audit.history,[]);
  await assert.rejects(reads.detailClassOccurrence(scope,coworker,false,101),/CLASS_ENTRY_AUDIT_READ_CONFLICT/);
  await f.configure([item(a)]);
  const opened=await f.build(undefined,false).confirm(principal,await f.input([{itemId:a,checked:true}]));assert.ok(opened);
  const actual=await reads.detailClassOccurrence(scope,coworker);assert.ok(actual?.evidence&&actual.checklist);
  assert.equal(actual.audit.occurrenceKey,before.audit.occurrenceKey);
  assert.equal(actual.audit.openingReceiptId,opened.receipt.receiptId);
  assert.deepEqual(actual.audit.history,before.audit.history);
  assert.equal(actual.evidence.row.status,"PENDING");assert.equal(actual.evidence.row.canReview,true);
  assert.equal(actual.checklist.version,1);assert.equal(actual.checklist.original.items[0]?.itemId,a);
  assert.equal(actual.checklist.original.items[0]?.privateAssetId,null);
  assert.deepEqual(actual.evidence.history[0]?.privateAssetIds,[]);
  assert.equal((await reads.detailClassOccurrence(scope,staff))?.evidence?.row.canReview,false);
  const store=new OpeningEvidenceEventStore(f.db,null,null);
  const decision=await store.reviewAdmitted({subjectType:"CLASS",openingReceiptId:opened.receipt.receiptId,centerId:center},{staffId:coworker,effectiveCenterId:center},{expectedVersion:1,requestKey:createCanonicalId(),occurredAt:day+"T00:45:00.000Z",roundId:actual.evidence.row.latestRoundId,verdict:"APPROVED"});assert.ok(decision);
  const final=await reads.detailClassOccurrence(scope,coworker);assert.ok(final?.evidence&&final.checklist);
  assert.equal(final.evidence.row.status,"APPROVED");assert.equal(final.evidence.row.canReview,false);
  assert.equal(final.checklist.version,2);assert.equal(final.checklist.history.at(-1)?.kind,"REVIEW");
  assert.deepEqual(final.audit.history,before.audit.history);assert.equal(f.puts(),0);
 }finally{f.sql.close();}
});

void test("occurrence detail rejects a real review committed between its receipt, checklist and final head reads",async()=>{
 for(const phase of ["BEFORE_CHECKLIST_BATCH","BEFORE_FINAL_HEAD"] as const){
  const f=auditFixture();try{
   f.sql.exec("ALTER TABLE running_classes ADD COLUMN operational_name TEXT DEFAULT 'QA class'; ALTER TABLE workforce_shift_templates ADD COLUMN display_label TEXT DEFAULT 'QA shift'; ALTER TABLE workforce_staff_members ADD COLUMN display_label TEXT DEFAULT 'QA staff'; CREATE TABLE workforce_staff_registration_requests(id TEXT,approved_staff_member_id TEXT,approved_access_user_id TEXT,status TEXT,reviewed_at TEXT,reviewed_by_user_id TEXT,government_id_last4 TEXT,display_label TEXT); CREATE TABLE workforce_staff_registration_documents(registration_request_id TEXT,document_kind TEXT,side TEXT)");
   const entry=await f.record(createCanonicalId());assert.ok(entry);
   await f.configure([item(a)]);
   const opened=await f.build(undefined,false).confirm(principal,await f.input([{itemId:a,checked:true}]));assert.ok(opened);
   const stable=new OpeningEvidenceReadService(f.db);
   const initial=await stable.detailClassOccurrence(scope,coworker);assert.ok(initial?.evidence&&initial.checklist);
   const store=new OpeningEvidenceEventStore(f.db,null,null);
   let injected=false;
   async function approve(){
    assert.equal(injected,false);injected=true;
    assert.ok(await store.reviewAdmitted({subjectType:"CLASS",openingReceiptId:opened!.receipt.receiptId,centerId:center},{staffId:coworker,effectiveCenterId:center},{expectedVersion:1,requestKey:createCanonicalId(),occurredAt:day+"T00:45:00.000Z",roundId:initial!.evidence!.row.latestRoundId,verdict:"APPROVED"}));
   }
   const racing={
    prepare(statement:string){
     const stmt=f.db.prepare(statement);
     if(phase!=="BEFORE_FINAL_HEAD"||!statement.startsWith("SELECT version,round_id FROM delivery_opening_evidence_timeline"))return stmt;
     return {bind(...args:unknown[]){
      const bound=stmt.bind(...args);
      return {first:async()=>{await approve();return bound.first();}};
     }};
    },
    async batch(stmts:D1PreparedStatement[]){
     if(phase==="BEFORE_CHECKLIST_BATCH"&&stmts.some(s=>(s as unknown as Stmt).statement.includes("checklist_correction_json FROM delivery_opening_evidence_events")))await approve();
     return f.db.batch(stmts);
    }
   } as unknown as D1Database;
   await assert.rejects(new OpeningEvidenceReadService(racing).detailClassOccurrence(scope,coworker),/OCCURRENCE_DETAIL_CONFLICT/,phase);
   assert.equal(injected,true,phase);
   const fresh=await stable.detailClassOccurrence(scope,coworker);assert.ok(fresh?.evidence&&fresh.checklist);
   assert.equal(fresh.evidence.row.status,"APPROVED");assert.equal(fresh.evidence.row.version,2);assert.equal(fresh.checklist.version,2);
   assert.deepEqual(fresh.audit.history,initial.audit.history);assert.equal(f.puts(),0);
  }finally{f.sql.close();}
 }
});

/** Mixed-version storage rehearsal only. The legacy command/persistAdmitted
 * path is retained from the predecessor. This does not prove full old Worker
 * or Team rollback; old Team cannot parse a zero-photo opening. */
void test("rollout: old photo writer survives schema expansion only while no active requirements exist",async()=>{
 const empty=fixture(),configured=fixture();
 try{
  const legacy=(f:ReturnType<typeof fixture>)=>new ClassFirstOpeningCommand(()=>Promise.resolve(),{resolve:()=>Promise.resolve(projected)},f.store,()=>new Date(at),f.bucket,"private");
  const opened=await legacy(empty).confirm(principal,{...scope,photo:upload});
  assert.ok(opened);assert.equal(opened.outcome,"CREATED");
  assert.deepEqual(empty.counts(),[1,0,1,1]);
  assert.equal((await new OriginalClassChecklistReader(empty.db).readAdmitted(center,opened.receipt.receiptId))?.kind,"LEGACY");
  await configured.configure([item(a)]);
  await assert.rejects(legacy(configured).confirm(principal,{...scope,photo:upload}),/CHECKLIST_OPEN_SNAPSHOT_REQUIRED/);
  assert.deepEqual(configured.counts(),[0,0,0,0]);
  // A rejected legacy attempt can upload a private object before D1 refuses.
  // It is not evidence, and is not safe justification for unbounded retries.
  assert.equal(configured.puts(),1);
  const checked=await configured.build(undefined,false).confirm(principal,await configured.input([{itemId:a,checked:true}]));
  assert.ok(checked);assert.deepEqual(configured.counts(),[1,1,1,0]);
  const replay=await legacy(configured).confirm(principal,{...scope,photo:upload});
  assert.equal(replay?.outcome,"REPLAYED");assert.deepEqual(replay?.receipt,checked.receipt);
  const evidence=new OpeningEvidenceEventStore(configured.db,configured.bucket,"private");
  const history=await evidence.historyAdmitted({subjectType:"CLASS",openingReceiptId:checked.receipt.receiptId,centerId:center},{staffId:staff,effectiveCenterId:center});
  assert.equal(history.length,1);assert.equal(history[0]?.private_asset_id,null);assert.deepEqual(history[0]?.private_asset_ids,[]);
  assert.equal(configured.puts(),1);
 }finally{empty.sql.close();configured.sql.close();}
});
void test("rollout: generic predecessor append is rejected atomically for item-bound receipt, retained for legacy",async()=>{
 const legacy=fixture(),checklist=fixture();
 try{
  const old=await new ClassFirstOpeningCommand(()=>Promise.resolve(),{resolve:()=>Promise.resolve(projected)},legacy.store,()=>new Date(at),legacy.bucket,"private").confirm(principal,{...scope,photo:upload});
  assert.ok(old);
  await checklist.configure([item(b,"CHECK_PHOTO")]);
  const current=await checklist.build().confirm(principal,await checklist.input([{itemId:b,checked:true,photo:upload}]));
  assert.ok(current);
  const genericAppend=async(f:ReturnType<typeof fixture>,receiptId:string)=>{
   const photo=await putAdmittedOpeningPhoto({centerId:center,openingReceiptId:receiptId,staffId:staff,photoReceiptId:createCanonicalId(),privateAssetId:createCanonicalId()},upload,f.bucket,"private",()=>new Date(at));
   assert.ok(photo);
   return new OpeningEvidenceEventStore(f.db,f.bucket,"private").appendAdmitted({subjectType:"CLASS",centerId:center,openingReceiptId:receiptId},{staffId:staff,effectiveCenterId:center},{expectedVersion:1,requestKey:createCanonicalId(),occurredAt:at,photo,note:"Legacy correction"});
  };
  const appended=await genericAppend(legacy,old.receipt.receiptId);
  assert.equal(appended?.outcome,"CREATED");assert.deepEqual(legacy.counts(),[1,0,2,2]);
  await assert.rejects(genericAppend(checklist,current.receipt.receiptId),/CHECKLIST_CORRECTION_MAPPING_REQUIRED/);
  assert.deepEqual(checklist.counts(),[1,1,1,1]);assert.equal(checklist.puts(),2);
  const history=await new ClassChecklistHistoryReader(checklist.db).readAdmitted(center,current.receipt.receiptId);
  assert.ok(history?.kind==="CHECKLIST");assert.equal(history.version,1);
 }finally{legacy.sql.close();checklist.sql.close();}
});

void test("rollout bridge preserves legacy wire, pauses new checklist writes, reads immutable checklist proof in rollback",async t=>{
 t.mock.timers.enable({apis:["Date"],now:new Date(at)});
 t.mock.method(OccurrenceResolver.prototype,"resolve",()=>Promise.resolve(projected));
 t.mock.method(WorkforceStaffMemberAccessProofProvider.prototype,"getProof",()=>Promise.resolve({active:true,staffMemberId:staff}));
 t.mock.method(StaffCenterAssignmentReader.prototype,"require",()=>Promise.resolve());
 let allowed=true;
 const access={validatePrincipal:()=>Promise.resolve(principal),authorizeSurface:()=>Promise.resolve(),authorize:()=>allowed?Promise.resolve():Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"ACL denied",category:"forbidden",httpStatus:403}))} as unknown as AccessService;
 for(const configured of [false,true]){
  const f=fixture();try{
   f.sql.exec("ALTER TABLE workforce_staff_members ADD COLUMN display_label TEXT DEFAULT 'QA staff'; CREATE TABLE workforce_staff_registration_requests(id TEXT,approved_staff_member_id TEXT,approved_access_user_id TEXT,status TEXT,reviewed_at TEXT,reviewed_by_user_id TEXT,government_id_last4 TEXT,display_label TEXT); CREATE TABLE workforce_staff_registration_documents(registration_request_id TEXT,document_kind TEXT,side TEXT)");
   const requirements=await f.configure(configured?[item(a)]:[]);
   const env={DB:f.db,APP_ENV:"development",MEMBER_MEDIA:f.bucket,MEMBER_MEDIA_BUCKET_IDENTITY:"private"} as unknown as Env;
   const active={...env,CLASS_OPENING_CHECKLIST_MODE:"CHECKLIST_V1"} as Env;
   const hold={...env,CLASS_OPENING_CHECKLIST_MODE:"unexpected"} as unknown as Env;
   const invoke=(e:Env,method:string,body:Record<string,unknown>={})=>dispatchClassOpening(e,access,principal,method,"class-opening",{...scope,...body});
   const photo={mimeType:upload.mimeType,base64:Buffer.from(upload.bytes).toString("base64")},req={fingerprint:requirements.fingerprint,answers:configured?[{itemId:a,checked:true}]:[]};
   const status=(n:number)=>(e:unknown)=>e instanceof DomainError&&e.httpStatus===n;
   const first=(await invoke(env,"GET"))?.data as Record<string,unknown>;
   assert.equal(first.canConfirm,!configured);assert.equal("requirements" in first,false);assert.equal("checklist" in first,false);
   assert.equal(((await invoke(hold,"GET"))?.data as Record<string,unknown>).canConfirm,false);
   await assert.rejects(invoke(hold,"POST",{photo}),status(409));
   await assert.rejects(invoke(env,"POST",req),status(409));
   allowed=false;await assert.rejects(invoke(env,"POST",{photo}),status(403));allowed=true;
   assert.equal(f.puts(),0);
   if(!configured){
    const created=(await invoke(env,"POST",{photo}))?.data as Record<string,unknown>;
    assert.equal(created.state,"OPENED");assert.equal("checklist" in created,false);
    assert.deepEqual(f.counts(),[1,0,1,1]);
    const upgraded=(await invoke(active,"GET"))?.data as Record<string,unknown>;
    assert.equal(upgraded.checklist,null);assert.equal(upgraded.requirements,null);
    assert.deepEqual(upgraded.receipt,created.receipt);
    assert.deepEqual((await invoke(env,"POST",{photo}))?.data,created);
    assert.equal(f.puts(),1);
   }else{
    await assert.rejects(invoke(env,"POST",{photo}),status(409));
    assert.equal(f.puts(),0);assert.deepEqual(f.counts(),[0,0,0,0]);
    const opened=(await invoke(active,"POST",req))?.data as Record<string,unknown>;
    assert.ok(opened.checklist);assert.deepEqual(f.counts(),[1,1,1,0]);
    const rolled=(await invoke(env,"GET"))?.data as Record<string,unknown>;
    assert.deepEqual(rolled.checklist,opened.checklist);assert.deepEqual(rolled.receipt,opened.receipt);assert.equal(rolled.requirements,null);assert.equal(rolled.canAppend,false);
    assert.deepEqual((await invoke(env,"POST",{photo}))?.data,rolled);
    const receipt=rolled.receipt as {receiptId:string};
    await assert.rejects(dispatchClassOpening(env,access,principal,"POST","class-opening/append",{...scope,openingReceiptId:receipt.receiptId,expectedVersion:1,requestKey:createCanonicalId(),itemPhotos:[{itemId:a,itemVersion:1,photo}]}),status(409));
    assert.deepEqual(f.counts(),[1,1,1,0]);assert.equal(f.puts(),0);
   }
  }finally{f.sql.close();}
 }
});

for(const assigned of [true,false])void test("PAP-3015 isolated closing configuration, scoped private proof, rejection and immutable correction; assigned="+assigned,async()=>{
 const f=fixture();try{
  f.sql.exec(readFileSync(new URL("../migrations/0247_delivery_class_closing.sql",import.meta.url),"utf8"));
  const opened=await f.build().confirm(principal,await f.input([]));assert.ok(opened);
  const config=new OpeningChecklistConfigurationStore(f.db,"CLOSING");
  await f.configuration.saveItem(item(a,"CHECK_PHOTO"),0,f.actor);
  await config.saveAssignment(center,klass,[a],0,f.actor);
  assert.equal((await f.configuration.readRequirements(projected)).requirements.length,0);
  const current=()=>config.readRequirements(projected),snapshot=await current();
  const env={DB:f.db,MEMBER_MEDIA:f.bucket,MEMBER_MEDIA_BUCKET_IDENTITY:"private"} as unknown as Env;
  const actor=assigned?{userId:user,staffId:staff}:{userId:id(92),staffId:id<"staff_member">(91)},manager={userId:id(90),staffId:coworker};
  if(!assigned){
    f.run("INSERT INTO workforce_staff_members VALUES(?,'active')",actor.staffId);
    f.run("INSERT INTO access_users VALUES(?,?,'active')",actor.userId,actor.staffId);
    assert.equal(await f.store.readAdmitted(projected,actor.staffId,at),null);
    assert.equal(await f.store.canPersistAdmitted(projected,actor.staffId,at),false);
  }
  assert.equal(await f.store.openingForClosing(projected,actor.staffId,at),opened.receipt.receiptId);
  assert.equal(await f.store.openingForClosing({...projected,centerId:other},actor.staffId,at),null);
  assert.equal(await f.store.openingForClosing(projected,actor.staffId,"2026-12-01T00:40:00.000Z"),null);
  f.run("INSERT INTO access_users VALUES(?,?,'active')",manager.userId,coworker);
  const openingReceiptId=opened.receipt.receiptId;
  const svc=new ClassClosing(env,{centerId:center,openingReceiptId});
  f.sql.exec("ALTER TABLE running_classes ADD COLUMN operational_name TEXT DEFAULT 'QA class'; ALTER TABLE workforce_shift_templates ADD COLUMN display_label TEXT DEFAULT 'QA shift'; ALTER TABLE workforce_staff_members ADD COLUMN display_label TEXT DEFAULT 'QA staff'; CREATE TABLE workforce_staff_registration_requests(id TEXT,approved_staff_member_id TEXT,approved_access_user_id TEXT,status TEXT,reviewed_at TEXT,reviewed_by_user_id TEXT,government_id_last4 TEXT,display_label TEXT); CREATE TABLE workforce_staff_registration_documents(registration_request_id TEXT,document_kind TEXT,side TEXT)");
  const reads=new OpeningEvidenceReadService(f.db);
  const page={centerId:center,offset:0,limit:10,phase:"CLOSING" as const};
  assert.equal((await reads.list({...page,unclosed:"UNCLOSED"},coworker)).total,1);
  assert.equal((await reads.list({...page,centerId:other},coworker)).total,0);
  const submit=(expectedVersion:number,photo:unknown,who=actor)=>svc.submit(who,{expectedVersion,fingerprint:snapshot.fingerprint,answers:[{itemId:a,checked:true,photo}]},current,v=>v as OpeningPhotoUpload,async()=>{});
  await assert.rejects(submit(0,undefined));
  assert.equal((await submit(0,upload))?.status,"PENDING");
  await assert.rejects(submit(0,upload));
  assert.equal(await new ClassClosing(env,{centerId:other,openingReceiptId}).read(),null);
  await assert.rejects(svc.review(actor,{expectedVersion:1,verdict:"APPROVED"}));
  await svc.review(manager,{expectedVersion:1,verdict:"REJECTED",reason:"Ảnh chưa rõ"});
  await assert.rejects(submit(2,upload));
  await assert.rejects(submit(2,upload,manager));
  await submit(2,{...upload,bytes:Uint8Array.from([...upload.bytes,2])});
  const approved=await svc.review(manager,{expectedVersion:3,verdict:"APPROVED"});
  assert.equal((await reads.list({...page,status:"APPROVED"},coworker)).rows[0]?.closing?.status,"APPROVED");
  assert.equal((await reads.list({...page,status:"PENDING"},coworker)).total,0);
  assert.equal((await reads.list({...page,phase:"BOTH",status:"PENDING"},coworker)).total,1);
  assert.equal(approved?.history.length,4);assert.equal(approved?.status,"APPROVED");
  assert.equal(JSON.stringify(approved).includes("objectKey"),false);
  assert.throws(()=>f.sql.exec("DELETE FROM delivery_class_closing_events"));
  assert.deepEqual(f.counts(),[1,1,1,0]);
 }finally{f.sql.close()}
});
