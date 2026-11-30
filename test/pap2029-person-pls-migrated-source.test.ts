/// <reference types="vite/client" />
// PAP-2029: local migrated D1 verification, not a runtime cutover or standalone writer.
import {readEmptyPlsCutoverCensus} from "../src/modules/wish/application/person-pls-empty-cutover-census-candidate";
import {D1AtomicWriter} from "../src/platform/persistence/atomic-writer";
import {env} from "cloudflare:test";
import {beforeAll,expect,it} from "vitest";
import sql from "../ops/pap2029-person-pls-contract-candidate.sql?raw";
import auditedTrainingSql from "../ops/pap2425-staff-training-pls-reconciliation-candidate.sql?raw";
import {canonicalStudentFixtureStatements} from "./helpers/canonical-person-actor-fixtures";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId,parseCanonicalId} from "../src/platform/ids/canonical-id";
import {PinoriaPlsLedgerService} from "../src/modules/pinoria/application/pinoria-pls-ledger-service";
import {prepareCandidateStudentPlsSource} from "../src/modules/wish/application/person-pls-student-source-candidate";
import {prepareCandidateStaffTrainingPlsSource} from "../src/modules/wish/application/person-pls-staff-training-source-candidate";

beforeAll(async()=>{
 const statements=sql.trim().split(/;\s*\n(?=CREATE )/).map(s=>s.trim()).filter(Boolean);
 expect(statements).toHaveLength(9);
 await env.DB.batch(statements.map(s=>env.DB.prepare(s)));
});

it("PAP-2029 exact migrated D1 Toppi source and audit satisfy the candidate Person contract",async()=>{
 const db=env.DB,at="2026-11-28T09:12:00.000Z",context=createRequestContext("development");
 const student=createCanonicalId<"student_profile">();
 const fixture=canonicalStudentFixtureStatements(db,{studentProfileId:student,fullName:"Person PLS QA",birthYear:2018,birthPrecision:"YEAR_ONLY",createdAt:at});
 await db.batch(fixture.statements);
 expect(await readEmptyPlsCutoverCensus(db,"development")).toMatchObject({topPiReceipts:0,quickChoicePurchases:0,wishDebits:0,wishRefunds:0,wishSettlements:0,wishCommits:0,wishReversals:0,wishReversalCommits:0,personLedgerExists:true,legacySourcesEmpty:true});
 await expect(readEmptyPlsCutoverCensus(db,"production")).rejects.toThrow("PLS_EMPTY_CUTOVER_ENVIRONMENT_DENIED");
 const ledger=new PinoriaPlsLedgerService(db,()=>new Date(at));
 const receipt=await ledger.ingest(context,{studentProfileId:student,sourceReceiptId:"pap2029-migrated-"+student,sourceLearnerRef:"local-qa",rewardCode:"PLS",amount:55,earnedAt:at});
 expect(await readEmptyPlsCutoverCensus(db,"development")).toMatchObject({topPiReceipts:1,legacySourcesEmpty:false});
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

async function ensureStaffMissionSourceTables(db:D1Database){
 await db.batch([
  db.prepare("CREATE TABLE IF NOT EXISTS staff_mission_assignment_candidates(id TEXT PRIMARY KEY NOT NULL,center_id TEXT NOT NULL,staff_member_id TEXT NOT NULL,person_id TEXT NOT NULL,mission_id TEXT NOT NULL,mission_version INTEGER NOT NULL,pls_value_snapshot INTEGER NOT NULL,mission_code_snapshot TEXT NOT NULL,mission_name_snapshot TEXT NOT NULL,assigned_at TEXT NOT NULL,assigned_by_user_id TEXT NOT NULL)"),
  db.prepare("CREATE TABLE IF NOT EXISTS staff_mission_assignment_candidate_events(id TEXT PRIMARY KEY NOT NULL,assignment_id TEXT NOT NULL,version INTEGER NOT NULL,action TEXT NOT NULL,source TEXT NOT NULL,status_before TEXT NOT NULL,status_after TEXT NOT NULL,actor_user_id TEXT NOT NULL,occurred_at TEXT NOT NULL,reason TEXT,UNIQUE(assignment_id,version))"),
  db.prepare("CREATE VIEW IF NOT EXISTS staff_mission_assignment_candidate_state AS SELECT a.*,COALESCE(e.status_after,'ASSIGNED') AS status,COALESCE(e.version,1) AS version,COALESCE(e.occurred_at,a.assigned_at) AS updated_at,COALESCE(e.actor_user_id,a.assigned_by_user_id) AS updated_by_user_id FROM staff_mission_assignment_candidates a LEFT JOIN staff_mission_assignment_candidate_events e ON e.assignment_id=a.id AND e.version=(SELECT MAX(x.version) FROM staff_mission_assignment_candidate_events x WHERE x.assignment_id=a.id)")
 ]);
}
it("PAP-2029 Staff Training awards the Person once and reverses that exact award on REOPEN",async()=>{
 const db=env.DB,at="2026-11-29T02:45:00.000Z",actorId=createCanonicalId<"access_user">();
 const context={...createRequestContext("development"),actor:{actorType:"user" as const,actorId,subject:"synthetic-user:"+actorId}};
 const laterContext=()=>({...createRequestContext("development"),actor:context.actor});
 const student=createCanonicalId<"student_profile">(),centerId=createCanonicalId<"center">();
 const assignmentId=createCanonicalId<"staff_mission_assignment">(),staffMemberId=createCanonicalId<"person">();
 const missionId=createCanonicalId<"learning_mission">(),missionCode="PAP2029-"+missionId;
 const missionName="Staff Training PLS QA";
 const personFixture=canonicalStudentFixtureStatements(db,{studentProfileId:student,fullName:"Staff Training PLS QA",birthYear:2018,birthPrecision:"YEAR_ONLY",createdAt:at});
 await db.batch(personFixture.statements);
 await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
  .bind(centerId,"pap2029-staffpls-"+centerId,"PAP-2029 Staff Training PLS QA",at,at).run();
 await db.prepare("INSERT INTO learning_missions(id,code,name,level,status,pls_value,reconciliation_status,reconciliation_diagnostics_json,category,created_at,updated_at,created_by_user_id,updated_by_user_id,version) VALUES(?,?,?,1,'ACTIVE',55,'READY','[]','Staff Training',?,?,?,?,1)")
  .bind(missionId,missionCode,missionName,at,at,actorId,actorId).run();
 await ensureStaffMissionSourceTables(db);
 await db.prepare("INSERT INTO staff_mission_assignment_candidates(id,center_id,staff_member_id,person_id,mission_id,mission_version,pls_value_snapshot,mission_code_snapshot,mission_name_snapshot,assigned_at,assigned_by_user_id) VALUES(?,?,?,?,?,1,?,?,?,?,?)")
  .bind(assignmentId,centerId,staffMemberId,personFixture.personId,missionId,55,missionCode,missionName,at,actorId).run();
 await db.prepare("UPDATE learning_missions SET pls_value=90,version=version+1 WHERE id=?").bind(missionId).run();
 const audit=(eventId:string,action:string,version:number,reason:string|null,requestId=context.requestId,auditStaffMemberId=staffMemberId,auditAssignmentId=assignmentId)=>db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(?,?,?,'user',?,?, 'staff_mission_assignment',?,'succeeded','development',?,1)")
  .bind(createCanonicalId<"audit_event">(),at,requestId,actorId,action,auditAssignmentId,JSON.stringify({eventId,centerId,staffMemberId:auditStaffMemberId,version,reason}));
 const awardEventId=createCanonicalId<"person_pls_event">(),completeEventId=createCanonicalId<"staff_mission_event">();
 const complete=db.prepare("INSERT INTO staff_mission_assignment_candidate_events(id,assignment_id,version,action,source,status_before,status_after,actor_user_id,occurred_at,reason) VALUES(?,?,2,'COMPLETE','BO','ASSIGNED','COMPLETED',?,?,NULL)")
  .bind(completeEventId,assignmentId,actorId,at);
 const award=await prepareCandidateStaffTrainingPlsSource(db,context,{
  eventId:awardEventId,transitionEventId:completeEventId,assignmentId,personId:personFixture.personId,centerId,kind:"STAFF_TRAINING"
 });
 await new D1AtomicWriter(db).commit([complete,audit(completeEventId,"learning.staff_mission_complete",2,null),...award]);
 expect(await db.prepare("SELECT person_id,center_id,actor_ref,source_kind,source_id,delta,reversal_of FROM candidate_person_pls_events WHERE id=?").bind(awardEventId).first())
  .toMatchObject({person_id:personFixture.personId,center_id:centerId,actor_ref:actorId,source_kind:"STAFF_TRAINING",source_id:completeEventId,delta:55,reversal_of:null});
 await db.prepare("INSERT INTO candidate_person_pls_events(id,person_id,center_id,actor_ref,source_kind,source_id,delta,reversal_of,occurred_at) VALUES(?,?,?,?,'QUICK_CHOICE',?,-50,NULL,?)")
  .bind(createCanonicalId<"person_pls_event">(),personFixture.personId,centerId,actorId,createCanonicalId<"command_receipt">(),at).run();
 expect(await db.prepare("SELECT balance FROM candidate_person_pls_balances WHERE person_id=?").bind(personFixture.personId).first())
  .toMatchObject({balance:5});
 const badReopenContext=laterContext();
 const badReopenId=createCanonicalId<"staff_mission_event">(),badReopen=db.prepare("INSERT INTO staff_mission_assignment_candidate_events(id,assignment_id,version,action,source,status_before,status_after,actor_user_id,occurred_at,reason) VALUES(?,?,3,'REOPEN','BO','COMPLETED','ASSIGNED',?,?,?)")
  .bind(badReopenId,assignmentId,actorId,at,"Incorrect audit");
 const bad=await prepareCandidateStaffTrainingPlsSource(db,badReopenContext,{
  eventId:createCanonicalId<"person_pls_event">(),transitionEventId:badReopenId,assignmentId,personId:personFixture.personId,centerId,kind:"STAFF_TRAINING_REOPEN"
 });
 await expect(new D1AtomicWriter(db).commit([badReopen,audit(badReopenId,"learning.staff_mission_reopen",3,"Wrong reason",badReopenContext.requestId),...bad])).rejects.toThrow();
 expect(await db.prepare("SELECT COUNT(*) n FROM staff_mission_assignment_candidate_events WHERE id=?").bind(badReopenId).first()).toMatchObject({n:0});
 const reopenContext=laterContext();
 const reopenEventId=createCanonicalId<"staff_mission_event">(),reopen=db.prepare("INSERT INTO staff_mission_assignment_candidate_events(id,assignment_id,version,action,source,status_before,status_after,actor_user_id,occurred_at,reason) VALUES(?,?,3,'REOPEN','BO','COMPLETED','ASSIGNED',?,?,?)")
  .bind(reopenEventId,assignmentId,actorId,at,"Reopening completed training");
 const reversalEventId=createCanonicalId<"person_pls_event">();
 const reversal=await prepareCandidateStaffTrainingPlsSource(db,reopenContext,{
  eventId:reversalEventId,transitionEventId:reopenEventId,assignmentId,personId:personFixture.personId,centerId,kind:"STAFF_TRAINING_REOPEN"
 });
 await new D1AtomicWriter(db).commit([reopen,audit(reopenEventId,"learning.staff_mission_reopen",3,"Reopening completed training",reopenContext.requestId),...reversal]);
 expect(await db.prepare("SELECT person_id,center_id,actor_ref,source_kind,source_id,delta,reversal_of FROM candidate_person_pls_events WHERE id=?").bind(reversalEventId).first())
  .toMatchObject({person_id:personFixture.personId,center_id:centerId,actor_ref:actorId,source_kind:"STAFF_TRAINING_REVERSAL",source_id:reopenEventId,delta:-55,reversal_of:awardEventId});
 expect(await db.prepare("SELECT balance FROM candidate_person_pls_balances WHERE person_id=?").bind(personFixture.personId).first())
  .toMatchObject({balance:-50});
 const repeatContext=laterContext(),repeatId=createCanonicalId<"staff_mission_event">();
 const repeat=db.prepare("INSERT INTO staff_mission_assignment_candidate_events(id,assignment_id,version,action,source,status_before,status_after,actor_user_id,occurred_at,reason) VALUES(?,?,4,'COMPLETE','BO','ASSIGNED','COMPLETED',?,?,NULL)")
  .bind(repeatId,assignmentId,actorId,at);
 const repeated=await prepareCandidateStaffTrainingPlsSource(db,repeatContext,{
  eventId:createCanonicalId<"person_pls_event">(),transitionEventId:repeatId,assignmentId,personId:personFixture.personId,centerId,kind:"STAFF_TRAINING"
 });
 await new D1AtomicWriter(db).commit([repeat,audit(repeatId,"learning.staff_mission_complete",4,null,repeatContext.requestId),...repeated]);
 expect(await db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events WHERE person_id=? AND source_kind='STAFF_TRAINING'").bind(personFixture.personId).first()).toMatchObject({n:1});
 const secondReopenContext=laterContext(),secondReopenId=createCanonicalId<"staff_mission_event">();
 const secondReopen=db.prepare("INSERT INTO staff_mission_assignment_candidate_events(id,assignment_id,version,action,source,status_before,status_after,actor_user_id,occurred_at,reason) VALUES(?,?,5,'REOPEN','BO','COMPLETED','ASSIGNED',?,?,?)")
  .bind(secondReopenId,assignmentId,actorId,at,"Second reopening training");
 const noSecondReversal=await prepareCandidateStaffTrainingPlsSource(db,secondReopenContext,{
  eventId:createCanonicalId<"person_pls_event">(),transitionEventId:secondReopenId,assignmentId,personId:personFixture.personId,centerId,kind:"STAFF_TRAINING_REOPEN"
 });
 await new D1AtomicWriter(db).commit([secondReopen,audit(secondReopenId,"learning.staff_mission_reopen",5,"Second reopening training",secondReopenContext.requestId),...noSecondReversal]);
 expect(await db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events WHERE person_id=? AND source_kind='STAFF_TRAINING_REVERSAL'").bind(personFixture.personId).first()).toMatchObject({n:1});
 expect(await db.prepare("SELECT balance FROM candidate_person_pls_balances WHERE person_id=?").bind(personFixture.personId).first()).toMatchObject({balance:-50});
 await expect(db.prepare("INSERT INTO candidate_person_pls_events(id,person_id,center_id,actor_ref,source_kind,source_id,delta,reversal_of,occurred_at) VALUES(?,?,?,?,'QUICK_CHOICE',?,-1,NULL,?)")
  .bind(createCanonicalId<"person_pls_event">(),personFixture.personId,centerId,actorId,createCanonicalId<"command_receipt">(),at).run())
  .rejects.toThrow("PERSON_PLS_BALANCE_OUT_OF_RANGE");
 const zeroMissionId=createCanonicalId<"learning_mission">(),zeroMissionCode="PAP2029-ZERO-"+zeroMissionId;
 const zeroMissionName="Staff Training zero PLS QA";
 const zeroAssignmentId=createCanonicalId<"staff_mission_assignment">(),zeroStaffMemberId=createCanonicalId<"person">();
 await db.prepare("INSERT INTO learning_missions(id,code,name,level,status,pls_value,reconciliation_status,reconciliation_diagnostics_json,category,created_at,updated_at,created_by_user_id,updated_by_user_id,version) VALUES(?,?,?,1,'ACTIVE',0,'READY','[]','Staff Training',?,?,?,?,1)")
  .bind(zeroMissionId,zeroMissionCode,zeroMissionName,at,at,actorId,actorId).run();
 await db.prepare("INSERT INTO staff_mission_assignment_candidates(id,center_id,staff_member_id,person_id,mission_id,mission_version,pls_value_snapshot,mission_code_snapshot,mission_name_snapshot,assigned_at,assigned_by_user_id) VALUES(?,?,?,?,?,1,?,?,?,?,?)")
  .bind(zeroAssignmentId,centerId,zeroStaffMemberId,personFixture.personId,zeroMissionId,0,zeroMissionCode,zeroMissionName,at,actorId).run();
 const zeroCompleteContext=laterContext(),zeroCompleteId=createCanonicalId<"staff_mission_event">();
 const zeroComplete=db.prepare("INSERT INTO staff_mission_assignment_candidate_events(id,assignment_id,version,action,source,status_before,status_after,actor_user_id,occurred_at,reason) VALUES(?,?,2,'COMPLETE','BO','ASSIGNED','COMPLETED',?,?,NULL)")
  .bind(zeroCompleteId,zeroAssignmentId,actorId,at);
 const zeroAward=await prepareCandidateStaffTrainingPlsSource(db,zeroCompleteContext,{
  eventId:createCanonicalId<"person_pls_event">(),transitionEventId:zeroCompleteId,assignmentId:zeroAssignmentId,personId:personFixture.personId,centerId,kind:"STAFF_TRAINING"
 });
 await new D1AtomicWriter(db).commit([zeroComplete,audit(zeroCompleteId,"learning.staff_mission_complete",2,null,zeroCompleteContext.requestId,zeroStaffMemberId,zeroAssignmentId),...zeroAward]);
 const zeroReopenContext=laterContext(),zeroReopenId=createCanonicalId<"staff_mission_event">();
 const zeroReopen=db.prepare("INSERT INTO staff_mission_assignment_candidate_events(id,assignment_id,version,action,source,status_before,status_after,actor_user_id,occurred_at,reason) VALUES(?,?,3,'REOPEN','BO','COMPLETED','ASSIGNED',?,?,?)")
  .bind(zeroReopenId,zeroAssignmentId,actorId,at,"Reopen zero-point training");
 const zeroReversal=await prepareCandidateStaffTrainingPlsSource(db,zeroReopenContext,{
  eventId:createCanonicalId<"person_pls_event">(),transitionEventId:zeroReopenId,assignmentId:zeroAssignmentId,personId:personFixture.personId,centerId,kind:"STAFF_TRAINING_REOPEN"
 });
 await new D1AtomicWriter(db).commit([zeroReopen,audit(zeroReopenId,"learning.staff_mission_reopen",3,"Reopen zero-point training",zeroReopenContext.requestId,zeroStaffMemberId,zeroAssignmentId),...zeroReversal]);
 expect(await db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events WHERE source_kind='STAFF_TRAINING' AND source_id=?").bind(zeroCompleteId).first()).toMatchObject({n:0});
 expect(await db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events WHERE source_kind='STAFF_TRAINING_REVERSAL' AND source_id=?").bind(zeroReopenId).first()).toMatchObject({n:0});
 // Exact independent audit coverage on the existing migrated local D1 adapter fixture.
 expect(await db.prepare(auditedTrainingSql.replaceAll("$environment","?1")).bind("development").first()).toMatchObject({expected_events:2,unresolved_sources:0,duplicate_events:0,missing_events:0,extra_events:0,mismatched_events:0,net_mismatches:0});
});
