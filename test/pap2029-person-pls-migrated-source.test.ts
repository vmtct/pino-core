/// <reference types="vite/client" />
// PAP-2029: local migrated D1 verification, not a runtime cutover or standalone writer.
import {D1AtomicWriter} from "../src/platform/persistence/atomic-writer";
import {env} from "cloudflare:test";
import {beforeAll,expect,it} from "vitest";
import sql from "../ops/pap2029-person-pls-contract-candidate.sql?raw";
import {canonicalStudentFixtureStatements} from "./helpers/canonical-person-actor-fixtures";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId,parseCanonicalId} from "../src/platform/ids/canonical-id";
import {PinoriaPlsLedgerService} from "../src/modules/pinoria/application/pinoria-pls-ledger-service";
import {prepareCandidateStudentPlsSource} from "../src/modules/wish/application/person-pls-student-source-candidate";

beforeAll(async()=>{
 const statements=sql.trim().split(/;\s*\n(?=CREATE )/).map(s=>s.trim()).filter(Boolean);
 expect(statements).toHaveLength(8);
 await env.DB.batch(statements.map(s=>env.DB.prepare(s)));
});

it("PAP-2029 exact migrated D1 Toppi source and audit satisfy the candidate Person contract",async()=>{
 const db=env.DB,at="2026-11-28T09:12:00.000Z",context=createRequestContext("development");
 const student=createCanonicalId<"student_profile">();
 const fixture=canonicalStudentFixtureStatements(db,{studentProfileId:student,fullName:"Person PLS QA",birthYear:2018,birthPrecision:"YEAR_ONLY",createdAt:at});
 await db.batch(fixture.statements);
 const ledger=new PinoriaPlsLedgerService(db,()=>new Date(at));
 const receipt=await ledger.ingest(context,{studentProfileId:student,sourceReceiptId:"pap2029-migrated-"+student,sourceLearnerRef:"local-qa",rewardCode:"PLS",amount:55,earnedAt:at});
 const audit=await db.prepare("SELECT id FROM audit_events WHERE request_id=? AND action='PINORIA_PLS_EARNED' AND subject_id=?").bind(context.requestId,student).first<{id:string}>();
 expect(audit).not.toBeNull();
 if(!audit)throw new Error("missing audit");
 const proof=await db.prepare(`
  SELECT
   json_type(r.result_json,'$.amount') amount_type,
   json_extract(r.result_json,'$.amount') amount_value,
   (a.actor_type='system' AND a.actor_id IS NULL) actor_ok,
   (a.environment=? AND a.request_id=? AND a.outcome='succeeded') audit_ok,
   (a.subject_type='student_profile' AND a.subject_id=r.subject_id AND a.occurred_at=r.completed_at) subject_time_ok,
   (json_extract(r.result_json,'$.ledgerId')=r.id AND json_extract(r.result_json,'$.studentProfileId')=r.subject_id AND json_extract(r.result_json,'$.rewardCode')='PLS') receipt_ok,
   (json_extract(a.payload_json,'$.sourceSystem')='TOPPI' AND json_extract(a.payload_json,'$.sourceReceiptId')=json_extract(r.result_json,'$.sourceReceiptId') AND json_extract(a.payload_json,'$.sourceLearnerRef')=json_extract(r.result_json,'$.sourceLearnerRef') AND json_extract(a.payload_json,'$.earnedAt')=json_extract(r.result_json,'$.earnedAt') AND json_extract(a.payload_json,'$.amount')=json_extract(r.result_json,'$.amount')) payload_ok,
   (SELECT COUNT(*) FROM (SELECT person_id FROM person_student_profile_links WHERE student_profile_id=r.subject_id UNION ALL SELECT person_id FROM person_student_profile_explicit_links WHERE student_profile_id=r.subject_id)) link_count,
   EXISTS(SELECT 1 FROM person_student_profile_links WHERE student_profile_id=r.subject_id AND person_id=?) person_ok
  FROM command_receipts r JOIN audit_events a ON a.id=?
  WHERE r.id=? AND r.command_scope='pinoria.pls.toppi_practice.v1'
 `).bind(context.environment,context.requestId,fixture.personId,audit.id,receipt.ledgerId).first();
 expect(proof,JSON.stringify(proof)).toMatchObject({amount_value:55,actor_ok:1,audit_ok:1,subject_time_ok:1,receipt_ok:1,payload_ok:1,link_count:1,person_ok:1});
 expect(["integer","real"]).toContain((proof as {amount_type:string}).amount_type);
 const input={eventId:createCanonicalId<"person_pls_event">(),sourceId:receipt.ledgerId,auditId:parseCanonicalId<"audit_event">(audit.id),personId:fixture.personId,kind:"TOPPI_PRACTICE" as const};
 // Separate append in the isolated test only; real producer cutover must share the original batch.
 await expect(prepareCandidateStudentPlsSource(db,createRequestContext("development"),input).run()).rejects.toThrow();
 await prepareCandidateStudentPlsSource(db,context,input).run();
 expect(await db.prepare("SELECT person_id,actor_ref,center_id,delta,source_id FROM candidate_person_pls_events WHERE id=?").bind(input.eventId).first()).toMatchObject({person_id:fixture.personId,actor_ref:"system",center_id:null,delta:55,source_id:receipt.ledgerId});
 await expect(prepareCandidateStudentPlsSource(db,context,{...input,eventId:createCanonicalId<"person_pls_event">()}).run()).rejects.toThrow();
 expect(await db.prepare("SELECT balance FROM candidate_person_pls_balances WHERE person_id=?").bind(fixture.personId).first()).toMatchObject({balance:55});
 expect((await ledger.balance(student)).balance).toBe(55);
});
it("PAP-2029 same local D1 batch rolls back source and audit if candidate append fails",async()=>{
 const db=env.DB,at="2026-11-28T09:50:00.000Z",ctx=createRequestContext("development");
 const student=createCanonicalId<"student_profile">();
 const fixture=canonicalStudentFixtureStatements(db,{studentProfileId:student,fullName:"Atomic source QA",birthYear:2018,birthPrecision:"YEAR_ONLY",createdAt:at});
 await db.batch(fixture.statements);
 const ledgerId=createCanonicalId<"pinoria_pls_ledger">(),auditId=createCanonicalId<"audit_event">();
 const sourceReceiptId="pap2029-batch-"+student;
 // Exact existing producer source and audit schema; local rehearsal, not a mounted producer.
 const source=()=>db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,'pinoria.pls.toppi_practice.v1',?,?,?,json_object('ledgerId',?,'studentProfileId',?,'rewardCode','PLS','amount',?,'balanceAfter',?,'sourceReceiptId',?,'sourceLearnerRef','local-qa','earnedAt',?),?)").bind(ledgerId,"a".repeat(64),"b".repeat(64),student,ledgerId,student,70,70,sourceReceiptId,at,at);
 const audit=()=>db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(?,?,?,'system',NULL,'PINORIA_PLS_EARNED','student_profile',?,'succeeded','development',?,1)").bind(auditId,at,ctx.requestId,student,JSON.stringify({sourceSystem:"TOPPI",sourceReceiptId,sourceLearnerRef:"local-qa",amount:70,earnedAt:at}));
 const input={eventId:createCanonicalId<"person_pls_event">(),sourceId:ledgerId,auditId,personId:fixture.personId,kind:"TOPPI_PRACTICE" as const};
 const writer=new D1AtomicWriter(db);
 const counts=async()=>({
  source:(await db.prepare("SELECT COUNT(*) n FROM command_receipts WHERE id=?").bind(ledgerId).first<{n:number}>())?.n,
  audit:(await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE id=?").bind(auditId).first<{n:number}>())?.n,
  event:(await db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events WHERE id=?").bind(input.eventId).first<{n:number}>())?.n,
 });
 await expect(writer.commit([source(),audit(),prepareCandidateStudentPlsSource(db,ctx,{...input,personId:createCanonicalId<"person">()})])).rejects.toThrow();
 expect(await counts()).toEqual({source:0,audit:0,event:0});
 await writer.commit([source(),audit(),prepareCandidateStudentPlsSource(db,ctx,input)]);
 expect(await counts()).toEqual({source:1,audit:1,event:1});
 expect(await db.prepare("SELECT balance FROM candidate_person_pls_balances WHERE person_id=?").bind(fixture.personId).first()).toMatchObject({balance:70});
});
