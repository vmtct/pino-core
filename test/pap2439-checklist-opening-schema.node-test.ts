/** PAP-2439 / PAP-761. Real SQLite rehearsal of the unnumbered candidate after actual MIG-0180/0183. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync,type SQLInputValue} from "node:sqlite";
import {readFileSync} from "node:fs";

const id=(n:number)=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
const center=id(1),other=id(2),staff=id(3),reviewer=id(4),klass=id(5),template=id(6),user=id(7),a=id(8),b=id(9),c=id(10);
const day="2026-11-30",at=day+"T00:40:00.000Z",later=day+"T00:41:00.000Z";
const read=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");
type Item={itemId:string;itemVersion:number;label:string;mode:"CHECK"|"CHECK_PHOTO";checked:boolean;photoReceiptId:string|null;privateAssetId:string|null};
const tick:Item={itemId:a,itemVersion:1,label:"Desk",mode:"CHECK",checked:true,photoReceiptId:null,privateAssetId:null};
const photoItem=(itemId:string,label:string,n:number):Item=>({itemId,itemVersion:1,label,mode:"CHECK_PHOTO",checked:true,photoReceiptId:id(n),privateAssetId:id(n+100)});
const photo1=photoItem(b,"Tools",40),photo2=photoItem(c,"Light",41);
function attachment(opening:string,item:Item){
 return {photo_receipt_id:item.photoReceiptId,private_asset_id:item.privateAssetId,bucket_identity:"private",
  object_key:"delivery/opening-evidence/"+center+"/"+opening+"/"+item.privateAssetId,mime_type:"image/png",byte_size:8,etag:"etag",object_version:"v1",sha256:"a".repeat(64)};
}
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);CREATE TABLE running_classes(id TEXT PRIMARY KEY,center_id TEXT NOT NULL REFERENCES centers(id),version INTEGER,status TEXT);CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY);CREATE TABLE workforce_shift_templates(id TEXT PRIMARY KEY);CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT);");
 sql.exec(read("../migrations/0180_workforce_reception_ready_receipts.sql"));sql.exec(read("../migrations/0183_delivery_opening_evidence.sql"));
 sql.exec(read("./fixtures/pap2439-checklist-configuration-schema.sql"));
 const run=(s:string,...args:SQLInputValue[])=>sql.prepare(s).run(...args);
 const all=(s:string,...args:SQLInputValue[])=>sql.prepare(s).all(...args);
 run("INSERT INTO centers VALUES(?,'active'),(?,'active')",center,other);
 run("INSERT INTO running_classes VALUES(?,?,1,'ACTIVE')",klass,center);
 run("INSERT INTO workforce_staff_members VALUES(?),(?)",staff,reviewer);
 run("INSERT INTO workforce_shift_templates VALUES(?)",template);
 run("INSERT INTO access_users VALUES(?,?,'active')",user,reviewer);
 const parent=(opening:string,localDate=day)=>run("INSERT INTO delivery_class_opening_receipts VALUES(?,?,?,?,?,?,1)",opening,center,klass,localDate,staff,at);
 const saveItem=(i:Item,version=1,status="PUBLISHED")=>run("INSERT INTO delivery_checklist_item_revisions VALUES(?,?,?,?,?,?,?)",i.itemId,version,i.label,i.mode,status,user,at);
 const assign=(ids:string[],version=1)=>run("INSERT INTO delivery_running_class_checklist_revisions VALUES(?,?,?,?,?,?)",klass,center,version,JSON.stringify(ids),user,at);
 const round=(opening:string,event:string,photos:Item[],subject="CLASS",version=1,actor=staff,time=at)=>{
  const [first,...rest]=photos.map(i=>attachment(opening,i));
  return run("INSERT INTO delivery_opening_evidence_events(event_id,subject_type,opening_receipt_id,class_receipt_id,reception_receipt_id,center_id,version,request_key,kind,round_id,actor_staff_id,occurred_at,photo_receipt_id,private_asset_id,bucket_identity,object_key,mime_type,byte_size,etag,object_version,sha256,additional_photos_json) VALUES(?,?,?,?,?,?,?,?,'SUBMISSION',?,?,?,?,?,?,?,?,?,?,?,?,?)",event,subject,opening,subject==="CLASS"?opening:null,subject==="RECEPTION"?opening:null,center,version,event,event,actor,time,first?.photo_receipt_id??null,first?.private_asset_id??null,first?.bucket_identity??null,first?.object_key??null,first?.mime_type??null,first?.byte_size??null,first?.etag??null,first?.object_version??null,first?.sha256??null,JSON.stringify(rest));
 };
 const review=(opening:string,event:string,roundId:string,subject="CLASS",version=2,actor=reviewer)=>run("INSERT INTO delivery_opening_evidence_events(event_id,subject_type,opening_receipt_id,class_receipt_id,reception_receipt_id,center_id,version,request_key,kind,round_id,actor_staff_id,occurred_at,verdict,reason) VALUES(?,?,?,?,?,?,?,?,'REVIEW',?,?,?,'APPROVED','')",event,subject,opening,subject==="CLASS"?opening:null,subject==="RECEPTION"?opening:null,center,version,event,roundId,actor,later);
 const ready=(opening:string,i:Item)=>{const p=attachment(opening,i);return run("INSERT INTO workforce_reception_ready_receipts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",opening,center,day,template,staff,at,"07:00","12:00",p.photo_receipt_id,p.private_asset_id,p.bucket_identity,p.object_key,p.mime_type,p.byte_size,p.etag,p.object_version,p.sha256,at);};
 const migrate=()=>{sql.exec("BEGIN IMMEDIATE");try{sql.exec(read("./fixtures/pap2439-checklist-opening-schema.sql"));sql.exec("COMMIT");}catch(e){sql.exec("ROLLBACK");throw e;}};
 const snapshot=(opening:string,version:number,items:Item[],localDate=day,scope=center)=>run("INSERT INTO delivery_class_checklist_snapshots VALUES(?,?,?,?,?,?,?)",opening,scope,klass,localDate,1,version,JSON.stringify(items));
 const atomic=(f:()=>void)=>{sql.exec("BEGIN IMMEDIATE");try{f();sql.exec("COMMIT");}catch(e){sql.exec("ROLLBACK");throw e;}};
 const count=(table:string)=>Number(sql.prepare("SELECT COUNT(*) n FROM "+table).get()?.n);
 return {sql,run,all,parent,saveItem,assign,round,review,ready,migrate,snapshot,atomic,count};
}
void test("migration preserves every preexisting class/reception row, media and review exactly",()=>{
 const f=fixture();try{
  const old=id(20),r=id(21);f.parent(old);f.round(old,id(22),[photo1]);f.review(old,id(23),id(22));
  const rp=photoItem(c,"Reception",60);f.ready(r,rp);f.review(r,id(24),rp.photoReceiptId!,"RECEPTION");
  const tables=["delivery_class_opening_receipts","workforce_reception_ready_receipts","delivery_opening_evidence_events","delivery_opening_evidence_timeline","delivery_opening_evidence_photos"];
  const before=tables.map(t=>f.all("SELECT * FROM "+t));f.migrate();
  for(const [i,t] of tables.entries())assert.deepEqual(f.all("SELECT * FROM "+t),before[i]);
  assert.deepEqual(f.all("PRAGMA foreign_key_check"),[]);
  assert.throws(()=>f.run("DELETE FROM delivery_opening_evidence_events"),/EVIDENCE_HISTORY_IMMUTABLE/);
 }finally{f.sql.close();}
});
void test("no requirements and CHECK-only create exactly one OPEN and one whole-instance zero-photo round",()=>{
 for(const items of [[],[tick]]){const f=fixture();try{
  f.migrate();for(const i of items)f.saveItem(i);if(items.length)f.assign(items.map(i=>i.itemId));
  const o=id(20),r=id(21);
  f.atomic(()=>{f.parent(o);f.snapshot(o,items.length?1:0,items);f.round(o,r,[]);});
  assert.equal(f.count("delivery_class_opening_receipts"),1);assert.equal(f.count("delivery_class_checklist_snapshots"),1);assert.equal(f.count("delivery_opening_evidence_events"),1);
  assert.equal(f.count("delivery_opening_evidence_photos"),0);
  assert.throws(()=>f.review(o,id(22),r,"CLASS",2,staff),/EVIDENCE_REVIEW_NOT_LATEST_PENDING_OR_SELF/);
  f.review(o,id(22),r);assert.equal(f.count("delivery_class_opening_receipts"),1);assert.equal(f.count("delivery_opening_evidence_timeline"),2);
  assert.throws(()=>f.run("DELETE FROM delivery_class_checklist_snapshots"),/CHECKLIST_OPEN_IMMUTABLE/);
 }finally{f.sql.close();}}
});
void test("multiple required photos share one round and retain ordered item mapping",()=>{
 const f=fixture();try{f.migrate();[tick,photo1,photo2].forEach(i=>f.saveItem(i));f.assign([a,b,c]);
  const o=id(20);f.atomic(()=>{f.parent(o);f.snapshot(o,1,[tick,photo1,photo2]);f.round(o,id(21),[photo1,photo2]);});
  assert.equal(f.count("delivery_opening_evidence_timeline"),1);
  assert.deepEqual(f.all("SELECT private_asset_id FROM delivery_opening_evidence_photos ORDER BY private_asset_id").map(x=>x.private_asset_id),[photo1.privateAssetId,photo2.privateAssetId]);
  f.saveItem({...tick,label:"Revised"},2);
  const stored=JSON.parse(String(f.all("SELECT items_json FROM delivery_class_checklist_snapshots")[0]?.items_json)) as Item[];
  assert.equal(stored[0]?.label,"Desk");
 }finally{f.sql.close();}
});
void test("legacy no-snapshot photo still admitted for unconfigured class; no-photo and reception photo removal rejected",()=>{
 const f=fixture();try{f.migrate();const o=id(20);f.atomic(()=>{f.parent(o);f.round(o,id(21),[photo1]);});
  const x=id(22);assert.throws(()=>f.atomic(()=>{f.parent(x,"2026-12-07");f.round(x,id(23),[]);}),/CHECKLIST_OPEN_SNAPSHOT_REQUIRED/);
  const r=id(24),rp=photoItem(c,"Reception",60);f.ready(r,rp);
  assert.throws(()=>f.round(r,id(25),[],"RECEPTION",2),/CHECK constraint failed/);
  assert.throws(()=>f.snapshot(o,0,[]),/CHECKLIST_OPEN_ALREADY_SUBMITTED/);
  assert.equal(f.count("delivery_class_opening_receipts"),1);assert.equal(f.count("workforce_reception_ready_receipts"),1);
 }finally{f.sql.close();}
});
void test("atomic failure for stale assignment, edited item, missing/foreign/unchecked item or wrong Center",()=>{
 const f=fixture();try{f.migrate();f.saveItem(tick);f.saveItem(photo1);f.assign([a,b]);const o=id(20);
  const badCases:[()=>void,RegExp][]=[
   [()=>f.snapshot(o,0,[tick,photo1]),/CHECKLIST_OPEN_ASSIGNMENT_STALE/],
   [()=>f.snapshot(o,1,[tick]),/CHECKLIST_OPEN_REQUIREMENTS_STALE/],
   [()=>f.snapshot(o,1,[photo1,tick]),/CHECKLIST_OPEN_REQUIREMENTS_STALE/],
   [()=>f.snapshot(o,1,[{...tick,checked:false},photo1]),/CHECKLIST_OPEN_ANSWER_INVALID/],
   [()=>f.snapshot(o,1,[tick,photo1],day,other),/CHECKLIST_OPEN_SCOPE_INVALID/],
   [()=>f.snapshot(o,1,[{...tick,photoReceiptId:id(44)},photo1]),/CHECKLIST_OPEN_ANSWER_INVALID/],
  ];
  for(const [attempt,pattern] of badCases){
   assert.throws(()=>f.atomic(()=>{f.parent(o);attempt();f.round(o,id(21),[photo1]);}),pattern);assert.equal(f.count("delivery_class_opening_receipts"),0);
  }
  f.saveItem({...tick,label:"Revised"},2);
  assert.throws(()=>f.atomic(()=>{f.parent(o);f.snapshot(o,1,[tick,photo1]);f.round(o,id(21),[photo1]);}),/CHECKLIST_OPEN_REQUIREMENTS_STALE/);
  assert.equal(f.count("delivery_class_checklist_snapshots"),0);assert.equal(f.count("delivery_opening_evidence_events"),0);
 }finally{f.sql.close();}
});
void test("photo count/mapping mismatch and old generic photo writer cannot commit configured OPEN",()=>{
 const f=fixture();try{f.migrate();f.saveItem(photo1);f.saveItem(photo2);f.assign([b,c]);const o=id(20);
  assert.throws(()=>f.atomic(()=>{f.parent(o);f.round(o,id(21),[photo1]);}),/CHECKLIST_OPEN_SNAPSHOT_REQUIRED/);
  assert.throws(()=>f.atomic(()=>{f.parent(o);f.snapshot(o,1,[photo1,photo2]);f.round(o,id(21),[photo1]);}),/CHECKLIST_OPEN_MEDIA_COUNT/);
  assert.throws(()=>f.atomic(()=>{f.parent(o);f.snapshot(o,1,[photo1,photo2]);f.round(o,id(21),[photo1,{...photo2,privateAssetId:id(999)}]);}),/CHECKLIST_OPEN_MEDIA_MAPPING/);
  assert.equal(f.count("delivery_class_opening_receipts"),0);assert.equal(f.count("delivery_class_checklist_snapshots"),0);assert.equal(f.count("delivery_opening_evidence_events"),0);
 }finally{f.sql.close();}
});
void test("retired items excluded from future snapshot without rewriting previous history",()=>{
 const f=fixture();try{f.migrate();f.saveItem(tick);f.saveItem(photo1);f.assign([a,b]);const o=id(20);
  f.atomic(()=>{f.parent(o);f.snapshot(o,1,[tick,photo1]);f.round(o,id(21),[photo1]);});
  f.saveItem(tick,2,"RETIRED");const x=id(22),fresh={...photo1,photoReceiptId:id(70),privateAssetId:id(170)};f.atomic(()=>{f.parent(x,"2026-12-07");f.snapshot(x,1,[fresh],"2026-12-07");f.round(x,id(23),[fresh]);});
  assert.equal(f.count("delivery_class_checklist_snapshots"),2);
 }finally{f.sql.close();}
});
