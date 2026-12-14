/// <reference types="vite/client" />
/** PAP-761 / PAP-2439. Upgrade populated canonical local D1 only; no live binding
 * or migration ordinal is allocated by this rehearsal. */
import {applyD1Migrations,env} from "cloudflare:test";
import type {D1Migration} from "@cloudflare/vitest-pool-workers";
import {expect,it} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {OpeningEvidenceReadService} from "../src/modules/delivery/application/opening-evidence-read-service";
import {OpeningChecklistConfigurationStore} from "../src/modules/delivery/application/opening-checklist-configuration-store";
import configuration from "./fixtures/pap2439-checklist-configuration-schema.sql?raw";
import opening from "./fixtures/pap2439-checklist-opening-schema.sql?raw";
import correction from "./fixtures/pap2439-checklist-correction-schema.sql?raw";
import numbered from "../migrations/0217_delivery_opening_checklist.sql?raw";

it("applies exact numbered MIG-0217 to populated D1, preserves legacy CLASS/RECEPTION history and enforces new CHECK-only evidence",async()=>{
 const rehearsal=env as typeof env & {TEST_MIGRATIONS:D1Migration[];MIGRATION_REHEARSAL_DB:D1Database};
 const db=rehearsal.MIGRATION_REHEARSAL_DB,day="2026-11-30",nextDay="2026-12-01",at=day+"T00:40:00.000Z",later=day+"T00:41:00.000Z",legacySubmittedAt=day+"T00:40:30.000Z",nextAt=nextDay+"T00:40:00.000Z";
 const index=rehearsal.TEST_MIGRATIONS.findIndex(m=>m.name==="0217_delivery_opening_checklist.sql");
 expect(index).toBeGreaterThan(0);
 expect(rehearsal.TEST_MIGRATIONS[index-1]?.name).toBe("0216_person_view_origin_bindings.sql");
 await applyD1Migrations(db,rehearsal.TEST_MIGRATIONS.slice(0,index));
 const center=createCanonicalId<"center">(),other=createCanonicalId<"center">(),path=createCanonicalId<"path_program">(),space=createCanonicalId<"learning_space">(),klass=createCanonicalId<"running_class">(),staff=createCanonicalId<"staff_member">(),reviewer=createCanonicalId<"staff_member">(),legacySubmitter=createCanonicalId<"staff_member">(),user=createCanonicalId<"access_user">(),template=createCanonicalId(),old=createCanonicalId(),ready=createCanonicalId();
 await db.batch([
  ...[center,other].map(id=>db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,id,"QA Migration Center",at,at)),
  db.prepare("INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)").bind(path,path,"QA Migration Path",at,at),
  db.prepare("INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,5,'ACTIVE',1,?,?)").bind(space,center,space,"QA Migration Space",at,at),
  db.prepare("INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,1,'07:00','11:00','FIXED_COHORT',240,5,'ACTIVE',1,?,?)").bind(klass,center,path,space,"QA Migration Class",at,at),
  ...[staff,reviewer,legacySubmitter].map(id=>db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(id,"QA Migration Staff",at,at)),
  db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(user,at,at),
  db.prepare("INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,'QA Migration Shift','07:00','12:00','ACTIVE',?,?)").bind(template,center,"QA-"+template.slice(-8),at,at)
 ]);
 const photo=(receipt:string)=>{const id=createCanonicalId(),asset=createCanonicalId();return [id,asset,"private-rehearsal","delivery/opening-evidence/"+center+"/"+receipt+"/"+asset,"image/png",8,"etag","v1","a".repeat(64)] as const;};
 const oldPhoto=photo(old),readyPhoto=photo(ready),round=createCanonicalId();
 const parent=(receipt:string,date:string,time:string)=>db.prepare("INSERT INTO delivery_class_opening_receipts VALUES(?,?,?,?,?,?,1)").bind(receipt,center,klass,date,staff,time);
 const review=(receipt:string,subject:"CLASS"|"RECEPTION",roundId:string,time:string)=>{const event=createCanonicalId();return db.prepare("INSERT INTO delivery_opening_evidence_events(event_id,subject_type,opening_receipt_id,class_receipt_id,reception_receipt_id,center_id,version,request_key,kind,round_id,actor_staff_id,occurred_at,verdict,reason) VALUES(?,?,?,?,?,?,2,?,'REVIEW',?,?,?,'APPROVED','')").bind(event,subject,receipt,subject==="CLASS"?receipt:null,subject==="RECEPTION"?receipt:null,center,event,roundId,reviewer,time);};
 await db.batch([
  parent(old,day,at),
  db.prepare("INSERT INTO delivery_opening_evidence_events(event_id,subject_type,opening_receipt_id,class_receipt_id,center_id,version,request_key,kind,round_id,actor_staff_id,occurred_at,photo_receipt_id,private_asset_id,bucket_identity,object_key,mime_type,byte_size,etag,object_version,sha256) VALUES(?,'CLASS',?,?,?,1,?,'SUBMISSION',?,?,?,?,?,?,?,?,?,?,?,?)").bind(round,old,old,center,round,round,legacySubmitter,legacySubmittedAt,...oldPhoto),
  review(old,"CLASS",round,later),
  db.prepare("INSERT INTO workforce_reception_ready_receipts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(ready,center,day,template,staff,at,"07:00","12:00",...readyPhoto,at),
  review(ready,"RECEPTION",readyPhoto[0],later)
 ]);
 const tables=["delivery_class_opening_receipts","workforce_reception_ready_receipts","delivery_opening_evidence_events","delivery_opening_evidence_timeline","delivery_opening_evidence_photos"];
 const capture=async()=>Promise.all(tables.map(async t=>{
  const result=await db.prepare("SELECT * FROM "+t).all<Record<string,unknown>>();
  expect(result.success).toBe(true);
  return result.results.map(row=>{const copy={...row};delete copy.checklist_correction_json;return copy;}).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
 }));
 const before=await capture();
 expect(before.map(rows=>rows.length)).toEqual([1,1,3,4,2]);
 const split=(sql:string)=>sql.replace(/^--.*$/gm,"").split(/(?=^(?:CREATE|DROP|ALTER|INSERT) )/m).map(s=>s.trim()).filter(Boolean);
 const candidates=[configuration,opening,correction].map((sql,i)=>({name:"pap2439-candidate-"+String(i+1)+".sql",queries:split(sql)}));
 expect(candidates.map(c=>c.queries.length)).toEqual([10,20,3]);
 // The numbered migration must preserve the exact rehearsed ordered assembly. Rehearse
 // the single migration boundary rather than relying on three separate commits.
 const assembled=[configuration,opening,correction].join("\n");
 expect(assembled.includes("\r\n")).toBe(false);
 expect(assembled).not.toMatch(/SELECT\s+CASE\s+WHEN[\s\S]*?RAISE\s*\(/i);
 const queries=split(assembled);
 expect(queries).toHaveLength(33);
 expect(queries).toEqual(candidates.flatMap(candidate=>candidate.queries));
 expect(numbered).toBe(assembled);
 await applyD1Migrations(db,[rehearsal.TEST_MIGRATIONS[index]!]);
 expect(await capture()).toEqual(before);
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
 expect(await db.prepare("SELECT count(*) n FROM delivery_opening_evidence_events WHERE checklist_correction_json='[]'").first()).toEqual({n:3});
 await expect(db.prepare("DELETE FROM delivery_opening_evidence_events WHERE opening_receipt_id=?").bind(old).run()).rejects.toThrow("EVIDENCE_HISTORY_IMMUTABLE");
 const reads=new OpeningEvidenceReadService(db),filter={centerId:center,offset:0,limit:25};
 expect((await reads.listOccurrenceLedger(filter,reviewer)).rows.map(r=>r.review?.status)).toEqual(["APPROVED","APPROVED"]);
 expect(await reads.detailClassOccurrence({centerId:center,runningClassId:klass,localDate:day},reviewer)).toMatchObject({audit:{openingReceiptId:old,bypassCount:0},evidence:{row:{status:"APPROVED",version:2},history:[{occurredAt:legacySubmittedAt,privateAssetId:oldPhoto[1]},{occurredAt:later,kind:"REVIEW"}]},checklist:null});
 const scopedIndex=rehearsal.TEST_MIGRATIONS.findIndex(m=>m.name==="0222_delivery_checklist_qa_catalog_scope.sql");
 expect(scopedIndex).toBeGreaterThan(index);
 await applyD1Migrations(db,rehearsal.TEST_MIGRATIONS.slice(index+1,scopedIndex+1));
 expect(await capture()).toEqual(before);
 const config=new OpeningChecklistConfigurationStore(db),itemId=createCanonicalId();
 await config.saveItem({itemId,label:"Prepare desk",mode:"CHECK",status:"PUBLISHED"},0,{userId:user,changedAt:at});
 await config.saveAssignment(center,klass,[itemId],0,{userId:user,changedAt:at});
 const receipt=createCanonicalId(),initial=createCanonicalId();
 const snapshot=JSON.stringify([{itemId,itemVersion:1,label:"Prepare desk",mode:"CHECK",checked:true,photoReceiptId:null,privateAssetId:null}]);
 const zeroPhoto=db.prepare("INSERT INTO delivery_opening_evidence_events(event_id,subject_type,opening_receipt_id,class_receipt_id,center_id,version,request_key,kind,round_id,actor_staff_id,occurred_at) VALUES(?,'CLASS',?,?,?,1,?,'SUBMISSION',?,?,?)").bind(initial,receipt,receipt,center,initial,initial,staff,nextAt);
 await expect(db.batch([parent(receipt,nextDay,nextAt),zeroPhoto])).rejects.toThrow("CHECKLIST_OPEN_SNAPSHOT_REQUIRED");
 expect(await db.prepare("SELECT receipt_id FROM delivery_class_opening_receipts WHERE receipt_id=?").bind(receipt).first()).toBeNull();
 await db.batch([parent(receipt,nextDay,nextAt),db.prepare("INSERT INTO delivery_class_checklist_snapshots VALUES(?,?,?,?,?,?,?)").bind(receipt,center,klass,nextDay,1,1,snapshot),zeroPhoto]);
 expect(await reads.detailClassOccurrence({centerId:center,runningClassId:klass,localDate:nextDay},reviewer)).toMatchObject({audit:{openingReceiptId:receipt},evidence:{row:{status:"PENDING",version:1,canReview:true}},checklist:{version:1,original:{items:[{itemId,checked:true,privateAssetId:null}]}}});
 await expect(db.prepare("DELETE FROM delivery_class_checklist_snapshots WHERE opening_receipt_id=?").bind(receipt).run()).rejects.toThrow("CHECKLIST_OPEN_IMMUTABLE");
 await review(receipt,"CLASS",initial,nextDay+"T00:41:00.000Z").run();
 expect(await reads.detailClassOccurrence({centerId:center,runningClassId:klass,localDate:nextDay},reviewer)).toMatchObject({evidence:{row:{status:"APPROVED",version:2,canReview:false}},checklist:{version:2}});
 expect(await reads.listOccurrenceLedger({...filter,centerId:other},reviewer)).toEqual({total:0,rows:[]});
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
},120_000);
