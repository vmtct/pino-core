import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { AiDataChangeSetService, type AiDataProposalInput } from "../src/modules/ai-data/application/ai-data-change-set-service";
import { AiDataSnapshotService, type AiDataSnapshot } from "../src/modules/ai-data/application/ai-data-snapshot-service";
import { executeFounderRequest } from "../src/transport/founder/founder-transport";
import { listAiDataCapabilities } from "../src/modules/ai-data/application/ai-data-capability-registry";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { createFounderRequestContext, createRequestContext } from "../src/app/request-context";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db=env.DB;
const clock=()=>new Date("2026-09-23T01:00:00.000Z");
const service=new AiDataChangeSetService(db,clock);
let centerId:CanonicalId<"center">;
let founderUserId:CanonicalId<"access_user">;
let founderContext:ReturnType<typeof createFounderRequestContext>;

function applyWithFounderContext(target:AiDataChangeSetService,id:string,planHash:string){
  return target.approveAndApply(id,planHash,founderUserId,founderContext);
}

describe("AI Data change-set Founder gate",()=>{
  beforeAll(async()=>{
    centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
    founderUserId=(await ensureFounderBootstrap(db,createRequestContext("development"),"ai-data-founder@example.com")).founderUserId;
    founderContext=createFounderRequestContext("development",{actorType:"founder",subject:founderUserId});
  });

  it("stores a create-only proposal without touching target tables, then applies the exact reviewed hash",async()=>{
    const input=proposal("ai-data-term-001","AI controlled Term + weeks","AI-TERM-001");
    const pending=await service.submitFromGpt(input);
    expect(pending.status).toBe("PENDING_APPROVAL");
    expect(pending.preview).toEqual({
      operationCount:3,
      destructiveOperationCount:0,
      destinationTables:[{table:"term_weeks",creates:2},{table:"terms",creates:1}],
    });
    expect(await db.prepare("SELECT count(*) count FROM terms WHERE code='AI-TERM-001'").first()).toEqual({count:0});

    const applied=await applyWithFounderContext(service,pending.id,pending.planHash);
    expect(applied.status).toBe("APPLIED");
    expect(applied.applyReceipt).toMatchObject({planHash:pending.planHash,operationCount:3,appliedByUserId:founderUserId});
    expect(await db.prepare("SELECT count(*) count FROM terms WHERE code='AI-TERM-001'").first()).toEqual({count:1});
    const termId=(applied.plan.operations.find(op=>op.resource==="operating_term"))!.recordId;
    expect(await db.prepare("SELECT count(*) count FROM term_weeks WHERE term_id=?").bind(termId).first()).toEqual({count:2});
    const audit=await db.prepare(`SELECT action,subject_type subjectType,subject_id subjectId,payload_json payloadJson
      FROM audit_events WHERE json_extract(payload_json,'$.changeSetId')=? ORDER BY action,subject_id`)
      .bind(applied.id).all<{action:string;subjectType:string;subjectId:string;payloadJson:string}>();
    expect(audit.results.map(row=>row.action).sort()).toEqual([
      "ai_data.change_set.applied",
      "ai_data.operating_term.created",
      "ai_data.operating_term_week.created",
      "ai_data.operating_term_week.created",
    ].sort());
    const termAudit=audit.results.find(row=>row.action==="ai_data.operating_term.created")!;
    expect(termAudit.subjectId).toBe(termId);
    expect(JSON.parse(termAudit.payloadJson)).toMatchObject({
      actorSubject:founderUserId,
      requestId:founderContext.requestId,
      changeSetId:applied.id,
      planHash:applied.planHash,
      applyAttemptId:applied.applyAttemptId,
      capabilityId:"operating_term.create",
      capabilityVersion:"2",
      targetRecordId:termId,
      before:null,
      after:{centerId,code:"AI-TERM-001",displayName:"AI-TERM-001",startDate:"2026-10-01",endDate:"2026-10-14"},
    });
    const terminalAudit=audit.results.find(row=>row.action==="ai_data.change_set.applied")!;
    expect(JSON.parse(terminalAudit.payloadJson)).toMatchObject({
      actorSubject:founderUserId,
      changeSetId:applied.id,
      planHash:applied.planHash,
      applyAttemptId:applied.applyAttemptId,
      operationCount:3,
    });

    await expect(applyWithFounderContext(service,applied.id,applied.planHash)).resolves.toMatchObject({status:"APPLIED"});
  });

  it("applies a full 12-week Term without exceeding D1's SQL parameter limit",async()=>{
    const code="AI-TERM-12-WEEK";
    const start=new Date("2026-11-02T00:00:00.000Z");
    const date=(offset:number)=>new Date(start.getTime()+offset*86400000).toISOString().slice(0,10);
    const operations:AiDataProposalInput["operations"]=[
      {ref:"term",resource:"operating_term",op:"create",data:{centerId,code,displayName:code,startDate:date(0),endDate:date(83)}},
      ...Array.from({length:12},(_,index)=>({
        ref:`week${index+1}`,resource:"operating_term_week" as const,op:"create" as const,
        data:{termId:"$term",code:`W${String(index+1).padStart(2,"0")}`,ordinal:index+1,startDate:date(index*7),endDate:date(index*7+6),rhythmKey:"OPENING"},
      })),
    ];
    const pending=await service.submitFromGpt({purpose:"Full 12-week Term finalization parameter regression",idempotencyKey:"ai-data-12-week-d1-limit-v1",operations});
    expect(pending.preview.operationCount).toBe(13);
    const applied=await applyWithFounderContext(service,pending.id,pending.planHash);
    expect(applied.status).toBe("APPLIED");
    expect(applied.applyReceipt).toMatchObject({operationCount:13});
    const term=applied.plan.operations.find(op=>op.resource==="operating_term")!;
    expect(await db.prepare("SELECT count(*) count FROM term_weeks WHERE term_id=?").bind(term.recordId).first()).toEqual({count:12});
    const audit=await db.prepare("SELECT count(*) count FROM audit_events WHERE json_extract(payload_json,'$.changeSetId')=?").bind(applied.id).first();
    expect(audit).toEqual({count:14});
  });

  it("rolls back destination mutation and terminal receipt when a required audit insert fails",async()=>{
    const pending=await service.submitFromGpt(proposal("ai-data-audit-failure","Atomic audit failure","AI-TERM-AUDIT-FAIL"));
    await db.prepare(`CREATE TRIGGER ai_data_test_fail_audit
      BEFORE INSERT ON audit_events
      WHEN NEW.action='ai_data.operating_term.created'
      BEGIN SELECT RAISE(ABORT,'forced AI Data audit failure'); END`).run();
    try{
      await expect(applyWithFounderContext(service,pending.id,pending.planHash)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
    }finally{
      await db.prepare("DROP TRIGGER IF EXISTS ai_data_test_fail_audit").run();
    }
    await expect(service.get(pending.id)).resolves.toMatchObject({status:"PENDING_APPROVAL",applyReceipt:null});
    expect(await db.prepare("SELECT count(*) count FROM terms WHERE code='AI-TERM-AUDIT-FAIL'").first()).toEqual({count:0});
    expect(await db.prepare(`SELECT count(*) count FROM audit_events WHERE json_extract(payload_json,'$.changeSetId')=?`).bind(pending.id).first()).toEqual({count:0});
  });

  it("deduplicates exact GPT retries and rejects idempotency-key payload drift",async()=>{
    const input=proposal("ai-data-replay-001","Replay-safe proposal","AI-TERM-REPLAY");
    const first=await service.submitFromGpt(input);
    const replay=await service.submitFromGpt(input);
    expect(replay.id).toBe(first.id);
    await expect(service.submitFromGpt({...input,purpose:"Different purpose"})).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
  });

  it("requires the currently stored plan hash and never applies a rejected proposal",async()=>{
    const hashGuard=await service.submitFromGpt(proposal("ai-data-hash-001","Hash guard","AI-TERM-HASH"));
    await expect(applyWithFounderContext(service,hashGuard.id,"0".repeat(64))).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
    expect(await db.prepare("SELECT count(*) count FROM terms WHERE code='AI-TERM-HASH'").first()).toEqual({count:0});

    const rejected=await service.submitFromGpt(proposal("ai-data-reject-001","Reject me","AI-TERM-REJECT"));
    const result=await service.reject(rejected.id,"Founder does not approve this data",founderUserId);
    expect(result.status).toBe("REJECTED");
    expect(await db.prepare("SELECT count(*) count FROM terms WHERE code='AI-TERM-REJECT'").first()).toEqual({count:0});
    await expect(applyWithFounderContext(service,result.id,result.planHash)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
  });

  it("prevents a stale apply batch from writing after reconcile and rejection",async()=>{
    const pending=await service.submitFromGpt(proposal("ai-data-race-001","Race-safe proposal","AI-TERM-RACE"));
    let enteredBatch!:()=>void,releaseBatch!:()=>void;
    const entered=new Promise<void>(resolve=>{enteredBatch=resolve;});
    const released=new Promise<void>(resolve=>{releaseBatch=resolve;});
    const gatedDb={
      prepare:db.prepare.bind(db),
      batch:async(statements:D1PreparedStatement[])=>{enteredBatch();await released;return db.batch(statements);},
    } as unknown as D1Database;
    const gatedService=new AiDataChangeSetService(gatedDb,clock);
    const applying=applyWithFounderContext(gatedService,pending.id,pending.planHash);
    await entered;

    const reconciled=await service.reconcile(pending.id,founderUserId,founderContext);
    expect(reconciled.status).toBe("PENDING_APPROVAL");
    const rejected=await service.reject(pending.id,"Founder rejected after no-row reconciliation",founderUserId);
    expect(rejected.status).toBe("REJECTED");

    releaseBatch();
    await expect(applying).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
    expect(await db.prepare("SELECT count(*) count FROM terms WHERE code='AI-TERM-RACE'").first()).toEqual({count:0});
    expect(await service.get(pending.id)).toMatchObject({status:"REJECTED",applyReceipt:null});
  });

  it("reconciles an uncertain no-side-effect attempt back to approval without retrying",async()=>{
    const pending=await service.submitFromGpt(proposal("ai-data-reconcile-none","Reconcile none","AI-TERM-NONE"));
    const at=clock().toISOString(),attempt=pending.plan.operations[0]!.recordId;
    await db.prepare(`UPDATE ai_change_sets SET status='APPLYING',approved_by_user_id=?,approved_at=?,
      apply_attempt_id=?,apply_started_at=?,updated_at=?,version=version+1 WHERE id=?`)
      .bind(founderUserId,at,attempt,at,at,pending.id).run();
    const reconciled=await service.reconcile(pending.id,founderUserId,founderContext);
    expect(reconciled.status).toBe("PENDING_APPROVAL");
    expect(reconciled.reconcile).toMatchObject({outcome:"NO_TARGET_ROWS_PRESENT"});
    expect(await db.prepare("SELECT count(*) count FROM terms WHERE code='AI-TERM-NONE'").first()).toEqual({count:0});
  });

  it("reconciles fully-present target rows to APPLIED without replaying inserts",async()=>{
    const pending=await service.submitFromGpt(proposal("ai-data-reconcile-full","Reconcile full","AI-TERM-FULL"));
    const at=clock().toISOString(),attempt=pending.plan.operations[0]!.recordId;
    await db.prepare(`UPDATE ai_change_sets SET status='APPLYING',approved_by_user_id=?,approved_at=?,
      apply_attempt_id=?,apply_started_at=?,updated_at=?,version=version+1 WHERE id=?`)
      .bind(founderUserId,at,attempt,at,at,pending.id).run();
    const term=pending.plan.operations.find(op=>op.resource==="operating_term"&&op.op==="create")!;
    await db.prepare(`INSERT INTO terms(id,center_id,code,display_name,start_date,end_date,created_at,updated_at,ai_apply_attempt_id)
      VALUES(?,?,?,?,?,?,?,?,?)`).bind(term.recordId,term.data.centerId,term.data.code,term.data.displayName,term.data.startDate,term.data.endDate,at,at,attempt).run();
    for(const week of pending.plan.operations.filter(op=>op.resource==="operating_term_week"&&op.op==="create")){
      await db.prepare(`INSERT INTO term_weeks(id,term_id,code,ordinal,start_date,end_date,rhythm_key,created_at,updated_at,ai_apply_attempt_id)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(week.recordId,week.data.termId,week.data.code,week.data.ordinal,week.data.startDate,week.data.endDate,week.data.rhythmKey,at,at,attempt).run();
    }
    const reconciled=await service.reconcile(pending.id,founderUserId,founderContext);
    expect(reconciled.status).toBe("APPLIED");
    expect(reconciled.reconcile).toMatchObject({outcome:"ALL_EXPECTED_ROWS_PRESENT"});
    expect(await db.prepare("SELECT count(*) count FROM terms WHERE code='AI-TERM-FULL'").first()).toEqual({count:1});
    const termId=term.recordId;
    expect(await db.prepare("SELECT count(*) count FROM term_weeks WHERE term_id=?").bind(termId).first()).toEqual({count:2});
  });

  it("preserves reconciliation for pre-V2 create attempts that have exact legacy rows but no provenance column value",async()=>{
    const changeSetId=createCanonicalId<"ai_change_set">(),attempt=createCanonicalId<"ai_change_set_apply">();
    const termId=createCanonicalId<"term">(),week1Id=createCanonicalId<"term-week">(),week2Id=createCanonicalId<"term-week">();
    const at=clock().toISOString();
    const legacyPlan={schemaVersion:"v1",operations:[
      {ref:"term",resource:"operating_term",op:"create",targetTable:"terms",recordId:termId,data:{centerId,code:"AI-LEGACY-RECONCILE",displayName:"Legacy reconcile",startDate:"2026-10-01",endDate:"2026-10-14"}},
      {ref:"week1",resource:"operating_term_week",op:"create",targetTable:"term_weeks",recordId:week1Id,data:{termId,code:"W01",ordinal:1,startDate:"2026-10-01",endDate:"2026-10-07",rhythmKey:"OPENING"}},
      {ref:"week2",resource:"operating_term_week",op:"create",targetTable:"term_weeks",recordId:week2Id,data:{termId,code:"W02",ordinal:2,startDate:"2026-10-08",endDate:"2026-10-14",rhythmKey:"BUILD"}},
    ]};
    await db.prepare(`INSERT INTO ai_change_sets(id,source,purpose,schema_version,status,idempotency_key,request_fingerprint,plan_json,plan_hash,validation_json,preview_json,submitted_at,updated_at,approved_by_user_id,approved_at,apply_attempt_id,apply_started_at,version) VALUES(?,'GPT',?,'v1','OUTCOME_UNKNOWN',?,?,?,?,?,?,?,?,?,?,?,?,1)`)
      .bind(changeSetId,"Legacy uncertain apply","ai-data-legacy-reconcile","2".repeat(64),JSON.stringify(legacyPlan),"1".repeat(64),JSON.stringify({valid:true}),JSON.stringify({operationCount:3,destructiveOperationCount:0,destinationTables:[{table:"term_weeks",creates:2},{table:"terms",creates:1}]}),at,at,founderUserId,at,attempt,at).run();
    await db.prepare(`INSERT INTO terms(id,center_id,code,display_name,start_date,end_date,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)`)
      .bind(termId,centerId,"AI-LEGACY-RECONCILE","Legacy reconcile","2026-10-01","2026-10-14",at,at).run();
    await db.prepare(`INSERT INTO term_weeks(id,term_id,code,ordinal,start_date,end_date,rhythm_key,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`)
      .bind(week1Id,termId,"W01",1,"2026-10-01","2026-10-07","OPENING",at,at).run();
    await db.prepare(`INSERT INTO term_weeks(id,term_id,code,ordinal,start_date,end_date,rhythm_key,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`)
      .bind(week2Id,termId,"W02",2,"2026-10-08","2026-10-14","BUILD",at,at).run();
    const reconciled=await service.reconcile(changeSetId,founderUserId,founderContext);
    expect(reconciled.status).toBe("APPLIED");
    expect(reconciled.reconcile).toMatchObject({outcome:"ALL_EXPECTED_ROWS_PRESENT"});
  });

  it("does not attribute an independent writer's identical TermWeek state to the in-flight AI attempt",async()=>{
    const seeded=await service.submitFromGpt(proposal("ai-data-provenance-seed","Provenance seed","AI-PROVENANCE-SEED"));
    const applied=await applyWithFounderContext(service,seeded.id,seeded.planHash);
    const week=applied.plan.operations.find(op=>op.resource==="operating_term_week"&&op.op==="create")!;
    const snapshots=new AiDataSnapshotService(db,clock);
    const snapshot=await snapshots.capture({purpose:"Provenance reconcile proof",scope:{termWeekIds:[week.recordId]}});
    const before=snapshot.data.termWeeks[0]!;
    const pending=await service.submitFromGpt({purpose:"Ambiguous update provenance",idempotencyKey:"ai-data-provenance-reconcile",snapshot,operations:[{ref:"update",resource:"operating_term_week",op:"update",data:{id:week.recordId,expectedCurrentState:before.updatedAt,patch:{code:"W01-PROVENANCE",ordinal:before.ordinal,startDate:before.startDate,endDate:before.endDate,rhythmKey:"BUILD"}}}]});
    const attempt=createCanonicalId<"ai_change_set_apply">();
    const at=clock().toISOString();
    await db.prepare(`UPDATE ai_change_sets SET status='APPLYING',approved_by_user_id=?,approved_at=?,apply_attempt_id=?,apply_started_at=?,updated_at=?,version=version+1 WHERE id=?`)
      .bind(founderUserId,at,attempt,at,at,pending.id).run();
    expect(await db.prepare("SELECT ai_apply_attempt_id aiApplyAttemptId FROM term_weeks WHERE id=?").bind(week.recordId).first<{aiApplyAttemptId:string|null}>()).toEqual({aiApplyAttemptId:applied.applyAttemptId});

    await db.prepare("UPDATE term_weeks SET code='W01-PROVENANCE',rhythm_key='BUILD',updated_at='2026-09-23T01:00:11.000Z' WHERE id=?").bind(week.recordId).run();
    expect(await db.prepare("SELECT ai_apply_attempt_id aiApplyAttemptId FROM term_weeks WHERE id=?").bind(week.recordId).first<{aiApplyAttemptId:string|null}>()).toEqual({aiApplyAttemptId:null});

    const reconciled=await service.reconcile(pending.id,founderUserId,founderContext);
    expect(reconciled.status).toBe("OUTCOME_UNKNOWN");
    expect(reconciled.applyReceipt).toBeNull();
    expect(reconciled.reconcile).toMatchObject({outcome:"PARTIAL_OR_MISMATCHED"});
  });

  it("reuses the canonical active-Center invariant for snapshotless and snapshot-bound Term creation",async()=>{
    const inactiveCenterId=createCanonicalId<"center">();
    const at=clock().toISOString();
    await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Bangkok','inactive',?,?)`)
      .bind(inactiveCenterId,"AI_DATA_INACTIVE","AI Data Inactive",at,at).run();
    const operation={ref:"term",resource:"operating_term" as const,op:"create" as const,data:{centerId:inactiveCenterId,code:"INACTIVE-CENTER",displayName:"Inactive Center",startDate:"2026-10-01",endDate:"2026-10-14"}};
    await expect(service.submitFromGpt({purpose:"Snapshotless inactive Center must fail",idempotencyKey:"ai-data-inactive-center-v1",operations:[operation]})).rejects.toMatchObject({code:"CENTER_INACTIVE"});

    const snapshot=await new AiDataSnapshotService(db,clock).capture({purpose:"Inactive Center bounded snapshot",scope:{centerIds:[inactiveCenterId]}});
    await expect(service.submitFromGpt({purpose:"Snapshot-bound inactive Center must fail",idempotencyKey:"ai-data-inactive-center-v2",snapshot,operations:[operation]})).rejects.toMatchObject({code:"CENTER_INACTIVE"});
  });


  it("captures a bounded live snapshot with current capability descriptors and detects drift",async()=>{
    const seeded=await service.submitFromGpt(proposal("ai-data-snapshot-seed","Snapshot seed","AI-SNAPSHOT-SEED"));
    const applied=await applyWithFounderContext(service,seeded.id,seeded.planHash);
    const week=applied.plan.operations.find(op=>op.resource==="operating_term_week"&&op.op==="create");
    expect(week).toBeTruthy();
    const snapshots=new AiDataSnapshotService(db,clock);
    const snapshot=await snapshots.capture({purpose:"Plan a bounded TermWeek update",scope:{termWeekIds:[week!.recordId]}});
    expect(snapshot.stateHash).toMatch(/^[0-9a-f]{64}$/);
    expect(snapshot.data.termWeeks).toHaveLength(1);
    expect(snapshot.data.termWeeks[0]!.id).toBe(week!.recordId);
    expect(snapshot.capabilities.map(item=>item.id)).toEqual(expect.arrayContaining(["operating_term.create","operating_term_week.create","operating_term_week.update"]));
    expect(listAiDataCapabilities().find(item=>item.id==="operating_term_week.update")).toMatchObject({version:"4",operation:"update",cleanup:"REVERSE_UPDATE",authorityScope:"operating_cycle.manage",input:{required:["id","expectedCurrentState","patch"],writableFields:["code","ordinal","startDate","endDate","rhythmKey"]}});
    expect(listAiDataCapabilities().find(item=>item.id==="operating_term.update")).toMatchObject({version:"2",resource:"operating_term",operation:"update",input:{required:["id","expectedCurrentState","patch"],writableFields:["displayName"]}});
    await expect(snapshots.assertCurrent(snapshot)).resolves.toBeUndefined();
    await db.prepare("UPDATE term_weeks SET code='DRIFTED',updated_at='2026-09-23T01:00:01.000Z' WHERE id=?").bind(week!.recordId).run();
    await expect(snapshots.assertCurrent(snapshot)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
  });

  it("binds an immutable proposal to a fresh snapshot and rejects stale snapshot submission",async()=>{
    const seeded=await service.submitFromGpt(proposal("ai-data-bound-seed","Bound seed","AI-BOUND-SEED"));
    const applied=await applyWithFounderContext(service,seeded.id,seeded.planHash);
    const week=applied.plan.operations.find(op=>op.resource==="operating_term_week"&&op.op==="create")!;
    const snapshots=new AiDataSnapshotService(db,clock);
    const snapshot=await snapshots.capture({purpose:"Bound proposal",scope:{termWeekIds:[week.recordId]}});
    const row=await db.prepare("SELECT updated_at updatedAt FROM term_weeks WHERE id=?").bind(week.recordId).first<{updatedAt:string}>();
    const input:AiDataProposalInput={purpose:"Update from current snapshot",idempotencyKey:"ai-data-v2-bound-update",snapshot,operations:[{ref:"week_update",resource:"operating_term_week",op:"update",data:{id:week.recordId,expectedCurrentState:row!.updatedAt,patch:{code:"W01-V2",ordinal:1,startDate:"2026-10-01",endDate:"2026-10-07",rhythmKey:"OPENING"}}}]};
    const pending=await service.submitFromGpt(input);
    expect(pending.plan.snapshot).toMatchObject({stateHash:snapshot.stateHash,capabilityVersions:snapshot.capabilityVersions});
    expect(pending.preview.destinationTables).toEqual([{table:"term_weeks",creates:0,updates:1}]);
    expect(pending.validation).toMatchObject({valid:true,allowedOperations:["update"],snapshotStateHash:snapshot.stateHash});
    await expect(service.get(pending.id)).resolves.toMatchObject({validation:{snapshotCurrent:true}});
    expect(await db.prepare("SELECT code FROM term_weeks WHERE id=?").bind(week.recordId).first()).toEqual({code:"W01"});

    const stale=await snapshots.capture({purpose:"Stale proposal",scope:{termWeekIds:[week.recordId]}});
    await db.prepare("UPDATE term_weeks SET code='EXTERNAL',updated_at='2026-09-23T01:00:02.000Z' WHERE id=?").bind(week.recordId).run();
    await expect(service.get(pending.id)).resolves.toMatchObject({validation:{snapshotCurrent:false}});
    await expect(service.submitFromGpt({...input,idempotencyKey:"ai-data-v2-stale-update",snapshot:stale})).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
  });

  it("requires update plans to bind a fresh snapshot whose scope covers every mutation target",async()=>{
    const firstSeed=await service.submitFromGpt(proposal("ai-data-scope-seed-1","Scope seed one","AI-SCOPE-SEED-1"));
    const firstApplied=await applyWithFounderContext(service,firstSeed.id,firstSeed.planHash);
    const firstTerm=firstApplied.plan.operations.find(op=>op.resource==="operating_term"&&op.op==="create")!;
    const firstWeek=firstApplied.plan.operations.find(op=>op.resource==="operating_term_week"&&op.op==="create")!;
    const secondSeed=await service.submitFromGpt(proposal("ai-data-scope-seed-2","Scope seed two","AI-SCOPE-SEED-2"));
    const secondApplied=await applyWithFounderContext(service,secondSeed.id,secondSeed.planHash);
    const secondWeek=secondApplied.plan.operations.find(op=>op.resource==="operating_term_week"&&op.op==="create")!;
    const snapshots=new AiDataSnapshotService(db,clock);
    const firstBefore=(await snapshots.capture({purpose:"Prepare scoped update",scope:{termWeekIds:[firstWeek.recordId]}})).data.termWeeks[0]!;
    const operation={ref:"scoped_update",resource:"operating_term_week" as const,op:"update" as const,data:{id:firstWeek.recordId,expectedCurrentState:firstBefore.updatedAt,patch:{code:"W01-SCOPED",ordinal:firstBefore.ordinal,startDate:firstBefore.startDate,endDate:firstBefore.endDate,rhythmKey:"BUILD"}}};

    await expect(service.submitFromGpt({purpose:"Missing snapshot must fail",idempotencyKey:"ai-data-update-no-snapshot",operations:[operation]})).rejects.toMatchObject({code:"PLATFORM_INVALID_INPUT"});

    const unrelated=await snapshots.capture({purpose:"Unrelated live scope",scope:{termWeekIds:[secondWeek.recordId]}});
    await expect(service.submitFromGpt({purpose:"Out of scope snapshot must fail",idempotencyKey:"ai-data-update-wrong-scope",snapshot:unrelated,operations:[operation]})).rejects.toMatchObject({code:"PLATFORM_INVALID_INPUT"});

    const parentScoped=await snapshots.capture({purpose:"Parent Term covers target",scope:{termIds:[firstTerm.recordId]}});
    const accepted=await service.submitFromGpt({purpose:"Parent-scoped update",idempotencyKey:"ai-data-update-parent-scope",snapshot:parentScoped,operations:[operation]});
    expect(accepted.plan.snapshot?.scope.termIds).toContain(firstTerm.recordId);
    expect(accepted.validation).toMatchObject({valid:true,allowedOperations:["update"],snapshotStateHash:parentScoped.stateHash});
  });

  it("fails closed at Founder apply when the bound snapshot became stale",async()=>{
    const seeded=await service.submitFromGpt(proposal("ai-data-stale-apply-seed","Stale apply seed","AI-STALE-APPLY-SEED"));
    const appliedSeed=await applyWithFounderContext(service,seeded.id,seeded.planHash);
    const week=appliedSeed.plan.operations.find(op=>op.resource==="operating_term_week"&&op.op==="create")!;
    const snapshots=new AiDataSnapshotService(db,clock);
    const snapshot=await snapshots.capture({purpose:"Stale-at-apply proof",scope:{termWeekIds:[week.recordId]}});
    const before=snapshot.data.termWeeks[0]!;
    const pending=await service.submitFromGpt({purpose:"Must fail when snapshot drifts before approval",idempotencyKey:"ai-data-v2-stale-at-apply",snapshot,operations:[{ref:"update",resource:"operating_term_week",op:"update",data:{id:week.recordId,expectedCurrentState:before.updatedAt,patch:{code:"SHOULD-NOT-WRITE",ordinal:before.ordinal,startDate:before.startDate,endDate:before.endDate,rhythmKey:"BUILD"}}}]});
    await db.prepare("UPDATE term_weeks SET code='EXTERNAL-DRIFT',updated_at='2026-09-23T01:00:04.000Z' WHERE id=?").bind(week.recordId).run();
    await expect(applyWithFounderContext(service,pending.id,pending.planHash)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
    await expect(service.get(pending.id)).resolves.toMatchObject({status:"PENDING_APPROVAL",approvedByUserId:null,applyReceipt:null,validation:{snapshotCurrent:false}});
    expect(await db.prepare("SELECT code FROM term_weeks WHERE id=?").bind(week.recordId).first()).toEqual({code:"EXTERNAL-DRIFT"});
  });

  it("rejects snapshot-bound V2 mixed plans whose create parent is outside snapshot scope",async()=>{
    const seeded=await service.submitFromGpt(proposal("ai-data-mixed-scope-seed","Mixed scope seed","AI-MIXED-SCOPE-SEED"));
    const applied=await applyWithFounderContext(service,seeded.id,seeded.planHash);
    const week=applied.plan.operations.find(op=>op.resource==="operating_term_week"&&op.op==="create")!;
    const snapshots=new AiDataSnapshotService(db,clock);
    const snapshot=await snapshots.capture({purpose:"Only the existing week is in scope",scope:{termWeekIds:[week.recordId]}});
    const before=snapshot.data.termWeeks[0]!;
    const secondCenterId=createCanonicalId<"center">();
    const at=clock().toISOString();
    await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Bangkok','active',?,?)`)
      .bind(secondCenterId,"AI_DATA_SCOPE_B","AI Data Scope B",at,at).run();
    await expect(service.submitFromGpt({
      purpose:"Mixed update plus unrelated create must fail",idempotencyKey:"ai-data-v2-mixed-out-of-scope",
      snapshot,
      operations:[
        {ref:"update",resource:"operating_term_week",op:"update",data:{id:week.recordId,expectedCurrentState:before.updatedAt,patch:{code:"W01-MIXED",ordinal:before.ordinal,startDate:before.startDate,endDate:before.endDate,rhythmKey:"BUILD"}}},
        {ref:"term_b",resource:"operating_term",op:"create",data:{centerId:secondCenterId,code:"OUT-OF-SCOPE",displayName:"Out of scope",startDate:"2026-10-01",endDate:"2026-10-14"}},
      ],
    })).rejects.toMatchObject({code:"PLATFORM_INVALID_INPUT"});
    expect(await db.prepare("SELECT count(*) count FROM terms WHERE center_id=? AND code='OUT-OF-SCOPE'").bind(secondCenterId).first()).toEqual({count:0});
  });

  it("atomically blocks all AI writes when a bound snapshot drifts immediately before a multi-update batch",async()=>{
    const seeded=await service.submitFromGpt(proposal("ai-data-atomic-snapshot-seed","Atomic snapshot seed","AI-ATOMIC-SNAPSHOT"));
    const applied=await applyWithFounderContext(service,seeded.id,seeded.planHash);
    const term=applied.plan.operations.find(op=>op.resource==="operating_term"&&op.op==="create")!;
    const weeks=applied.plan.operations.filter(op=>op.resource==="operating_term_week"&&op.op==="create");
    const snapshots=new AiDataSnapshotService(db,clock);
    const snapshot=await snapshots.capture({purpose:"Two updates share one parent Term snapshot",scope:{termIds:[term.recordId]}});
    const first=snapshot.data.termWeeks.find(item=>item.id===weeks[0]!.recordId)!;
    const second=snapshot.data.termWeeks.find(item=>item.id===weeks[1]!.recordId)!;
    const pending=await service.submitFromGpt({
      purpose:"Atomic two-update proof",idempotencyKey:"ai-data-v2-atomic-two-update",snapshot,
      operations:[
        {ref:"first",resource:"operating_term_week",op:"update",data:{id:first.id,expectedCurrentState:first.updatedAt,patch:{code:"W01-AI",ordinal:first.ordinal,startDate:first.startDate,endDate:first.endDate,rhythmKey:"BUILD"}}},
        {ref:"second",resource:"operating_term_week",op:"update",data:{id:second.id,expectedCurrentState:second.updatedAt,patch:{code:"W02-AI",ordinal:second.ordinal,startDate:second.startDate,endDate:second.endDate,rhythmKey:"OPENING"}}},
      ],
    });
    let drifted=false;
    const gatedDb={
      prepare:db.prepare.bind(db),
      batch:async(statements:D1PreparedStatement[])=>{
        if(!drifted){
          drifted=true;
          await db.prepare("UPDATE term_weeks SET code='EXTERNAL-BEFORE-BATCH',updated_at='2026-09-23T01:00:09.000Z' WHERE id=?").bind(second.id).run();
        }
        return db.batch(statements);
      },
    } as unknown as D1Database;
    const gatedService=new AiDataChangeSetService(gatedDb,clock);
    await expect(applyWithFounderContext(gatedService,pending.id,pending.planHash)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
    expect(await db.prepare("SELECT code FROM term_weeks WHERE id=?").bind(first.id).first()).toEqual({code:first.code});
    expect(await db.prepare("SELECT code FROM term_weeks WHERE id=?").bind(second.id).first()).toEqual({code:"EXTERNAL-BEFORE-BATCH"});
    await expect(service.get(pending.id)).resolves.toMatchObject({status:"PENDING_APPROVAL",approvedByUserId:null,applyReceipt:null,reconcile:{reason:"SNAPSHOT_GUARD_MISS",outcome:"ZERO_AI_WRITES"}});
  });

  it("applies a registered TermWeek update exactly once and reverse-updates for canonical cleanup",async()=>{
    const seeded=await service.submitFromGpt(proposal("ai-data-update-seed","Update seed","AI-UPDATE-SEED"));
    const appliedSeed=await applyWithFounderContext(service,seeded.id,seeded.planHash);
    const week=appliedSeed.plan.operations.find(op=>op.resource==="operating_term_week"&&op.op==="create")!;
    const snapshots=new AiDataSnapshotService(db,clock);
    const before=(await snapshots.capture({purpose:"Prepare update",scope:{termWeekIds:[week.recordId]}})).data.termWeeks[0]!;
    const snapshot=await snapshots.capture({purpose:"Apply update",scope:{termWeekIds:[week.recordId]}});
    const update:AiDataProposalInput={purpose:"Change TermWeek rhythm",idempotencyKey:"ai-data-v2-update-once",snapshot,operations:[{ref:"update",resource:"operating_term_week",op:"update",data:{id:week.recordId,expectedCurrentState:before.updatedAt,patch:{code:"W01-V2",ordinal:before.ordinal,startDate:before.startDate,endDate:before.endDate,rhythmKey:"BUILD"}}}]};
    const pending=await service.submitFromGpt(update);
    const applied=await applyWithFounderContext(service,pending.id,pending.planHash);
    expect(applied.status).toBe("APPLIED");
    expect(await db.prepare("SELECT code,rhythm_key rhythmKey FROM term_weeks WHERE id=?").bind(week.recordId).first()).toEqual({code:"W01-V2",rhythmKey:"BUILD"});
    await expect(applyWithFounderContext(service,applied.id,applied.planHash)).resolves.toMatchObject({status:"APPLIED"});

    const after=(await snapshots.capture({purpose:"Cleanup update",scope:{termWeekIds:[week.recordId]}})).data.termWeeks[0]!;
    const cleanupSnapshot=await snapshots.capture({purpose:"Reverse update cleanup",scope:{termWeekIds:[week.recordId]}});
    const cleanup=await service.submitFromGpt({purpose:"Reverse disposable update",idempotencyKey:"ai-data-v2-update-cleanup",snapshot:cleanupSnapshot,operations:[{ref:"reverse",resource:"operating_term_week",op:"update",data:{id:week.recordId,expectedCurrentState:after.updatedAt,patch:{code:before.code,ordinal:before.ordinal,startDate:before.startDate,endDate:before.endDate,rhythmKey:before.rhythmKey}}}]});
    const cleaned=await applyWithFounderContext(service,cleanup.id,cleanup.planHash);
    expect(cleaned.status).toBe("APPLIED");
    expect(await db.prepare("SELECT code,rhythm_key rhythmKey FROM term_weeks WHERE id=?").bind(week.recordId).first()).toEqual({code:before.code,rhythmKey:before.rhythmKey});
  });


  it("reports current versus stale snapshot freshness on read without mutating the stored proposal",async()=>{
    const seeded=await service.submitFromGpt(proposal("ai-data-freshness-seed","Freshness seed","AI-FRESHNESS-SEED"));
    const applied=await applyWithFounderContext(service,seeded.id,seeded.planHash);
    const week=applied.plan.operations.find(op=>op.resource==="operating_term_week"&&op.op==="create")!;
    const snapshots=new AiDataSnapshotService(db,clock);
    const snapshot=await snapshots.capture({purpose:"Freshness review",scope:{termWeekIds:[week.recordId]}});
    const before=snapshot.data.termWeeks[0]!;
    const pending=await service.submitFromGpt({purpose:"Review freshness",idempotencyKey:"ai-data-v2-freshness-read",snapshot,operations:[{ref:"update",resource:"operating_term_week",op:"update",data:{id:week.recordId,expectedCurrentState:before.updatedAt,patch:{code:"W01-FRESH",ordinal:before.ordinal,startDate:before.startDate,endDate:before.endDate,rhythmKey:"BUILD"}}}]});
    await expect(service.get(pending.id)).resolves.toMatchObject({validation:{snapshotCurrent:true}});
    const storedBefore=await db.prepare("SELECT validation_json validationJson FROM ai_change_sets WHERE id=?").bind(pending.id).first<{validationJson:string}>();
    await db.prepare("UPDATE term_weeks SET code='DRIFT-AFTER-PROPOSAL',updated_at='2026-09-23T01:00:03.000Z' WHERE id=?").bind(week.recordId).run();
    await expect(service.get(pending.id)).resolves.toMatchObject({validation:{snapshotCurrent:false}});
    const storedAfter=await db.prepare("SELECT validation_json validationJson FROM ai_change_sets WHERE id=?").bind(pending.id).first<{validationJson:string}>();
    expect(storedAfter).toEqual(storedBefore);
  });

  it("exposes sanctioned Founder snapshot and proposal routes without pre-approval mutation",async()=>{
    const snapResponse=await executeFounderRequest(env,{method:"POST",path:"ai/snapshot",body:{purpose:"Founder bulk planning",scope:{centerIds:[centerId]}}},{actorType:"founder",subject:founderUserId,email:"ai-data-founder@example.com"});
    expect(snapResponse.status).toBe(200);
    const snapshot=(snapResponse.body as {data:AiDataSnapshot}).data;
    expect(snapshot.stateHash).toMatch(/^[0-9a-f]{64}$/);
    const code="AI-FOUNDER-PROPOSAL";
    const proposalResponse=await executeFounderRequest(env,{method:"POST",path:"ai/change-sets/proposals",body:{purpose:"Founder sanctioned proposal",idempotencyKey:"ai-data-founder-proposal-route",snapshot,operations:[{ref:"term",resource:"operating_term",op:"create",data:{centerId,code,displayName:code,startDate:"2026-11-01",endDate:"2026-11-14"}}]}},{actorType:"founder",subject:founderUserId,email:"ai-data-founder@example.com"});
    expect(proposalResponse.status).toBe(201);
    expect(proposalResponse.body).toMatchObject({data:{status:"PENDING_APPROVAL",plan:{snapshot:{stateHash:snapshot.stateHash}}}});
    expect(await db.prepare("SELECT count(*) count FROM terms WHERE code=?").bind(code).first()).toEqual({count:0});
  });

  it("proves the conversation-first Operating Term display-name vertical slice without Inbox",async()=>{
    const seeded=await service.submitFromGpt(proposal("ai-data-term-rename-seed","Term rename seed","AI-TERM-RENAME"));
    const seededApplied=await applyWithFounderContext(service,seeded.id,seeded.planHash);
    const term=seededApplied.plan.operations.find(op=>op.resource==="operating_term"&&op.op==="create")!;

    const snapshotResponse=await executeFounderRequest(env,{method:"POST",path:"ai/snapshot",body:{purpose:"Read term before conversational rename",scope:{termIds:[term.recordId]}}},{actorType:"founder",subject:founderUserId,email:"ai-data-founder@example.com"});
    expect(snapshotResponse.status).toBe(200);
    const snapshot=(snapshotResponse.body as {data:AiDataSnapshot}).data;
    const before=snapshot.data.terms.find(item=>item.id===term.recordId)!;
    const capability=snapshot.capabilities.find(item=>item.id==="operating_term.update");
    expect(capability).toMatchObject({resource:"operating_term",operation:"update",version:"2",cleanup:"REVERSE_UPDATE",input:{required:["id","expectedCurrentState","patch"],writableFields:["displayName"]}});

    const proposalResponse=await executeFounderRequest(env,{method:"POST",path:"ai/change-sets/proposals",body:{
      purpose:"Rename Operating Term display name",idempotencyKey:"ai-data-term-display-name-v1",snapshot,
      operations:[{ref:"rename",resource:"operating_term",op:"update",data:{id:term.recordId,expectedCurrentState:before.updatedAt,patch:{displayName:"Conversation Renamed Term"}}}],
    }},{actorType:"founder",subject:founderUserId,email:"ai-data-founder@example.com"});
    expect(proposalResponse.status).toBe(201);
    const pending=(proposalResponse.body as {data:Awaited<ReturnType<AiDataChangeSetService["get"]>>}).data!;
    expect(pending).toMatchObject({status:"PENDING_APPROVAL",preview:{operationCount:1,destinationTables:[{table:"terms",creates:0,updates:1}]}});
    expect(pending.validation).toMatchObject({operationDiffs:[{ref:"rename",capabilityId:"operating_term.update",op:"update",before:{displayName:before.displayName,updatedAt:before.updatedAt},after:{displayName:"Conversation Renamed Term"}}]});
    expect(await db.prepare("SELECT display_name displayName FROM terms WHERE id=?").bind(term.recordId).first()).toEqual({displayName:before.displayName});

    const weeksBefore=await db.prepare("SELECT id,term_id termId,code,ordinal,start_date startDate,end_date endDate,rhythm_key rhythmKey FROM term_weeks WHERE term_id=? ORDER BY ordinal").bind(term.recordId).all();
    const approveResponse=await executeFounderRequest(env,{method:"POST",path:`ai/change-sets/${pending.id}/approve`,body:{expectedPlanHash:pending.planHash}},{actorType:"founder",subject:founderUserId,email:"ai-data-founder@example.com"});
    expect(approveResponse.status).toBe(200);
    const applied=(approveResponse.body as {data:Awaited<ReturnType<AiDataChangeSetService["get"]>>}).data!;
    expect(applied).toMatchObject({status:"APPLIED",applyReceipt:{planHash:pending.planHash,appliedByUserId:founderUserId,diffs:[{ref:"rename",before:{displayName:before.displayName},after:{displayName:"Conversation Renamed Term"}}]}});

    const afterRow=await db.prepare("SELECT center_id centerId,code,display_name displayName,start_date startDate,end_date endDate,updated_at updatedAt FROM terms WHERE id=?").bind(term.recordId).first<{centerId:string;code:string;displayName:string;startDate:string;endDate:string;updatedAt:string}>();
    expect(afterRow).toMatchObject({centerId:before.centerId,code:before.code,displayName:"Conversation Renamed Term",startDate:before.startDate,endDate:before.endDate});
    expect(afterRow!.updatedAt).not.toBe(before.updatedAt);
    const weeksAfter=await db.prepare("SELECT id,term_id termId,code,ordinal,start_date startDate,end_date endDate,rhythm_key rhythmKey FROM term_weeks WHERE term_id=? ORDER BY ordinal").bind(term.recordId).all();
    expect(weeksAfter.results).toEqual(weeksBefore.results);

    const rereadResponse=await executeFounderRequest(env,{method:"POST",path:"ai/snapshot",body:{purpose:"Reread term after conversational rename",scope:{termIds:[term.recordId]}}},{actorType:"founder",subject:founderUserId,email:"ai-data-founder@example.com"});
    expect(rereadResponse.status).toBe(200);
    const reread=(rereadResponse.body as {data:AiDataSnapshot}).data;
    expect(reread.data.terms.find(item=>item.id===term.recordId)?.displayName).toBe("Conversation Renamed Term");

    const replay=await executeFounderRequest(env,{method:"POST",path:`ai/change-sets/${pending.id}/approve`,body:{expectedPlanHash:pending.planHash}},{actorType:"founder",subject:founderUserId,email:"ai-data-founder@example.com"});
    expect(replay.status).toBe(200);
    expect((replay.body as {data:{status:string}}).data.status).toBe("APPLIED");
    expect((await db.prepare("SELECT updated_at updatedAt FROM terms WHERE id=?").bind(term.recordId).first<{updatedAt:string}>())!.updatedAt).toBe(afterRow!.updatedAt);
  });

  it("fails closed when a Term display-name snapshot drifts before Founder Apply",async()=>{
    const seeded=await service.submitFromGpt(proposal("ai-data-term-rename-stale-seed","Term rename stale seed","AI-TERM-RENAME-STALE"));
    const seededApplied=await applyWithFounderContext(service,seeded.id,seeded.planHash);
    const term=seededApplied.plan.operations.find(op=>op.resource==="operating_term"&&op.op==="create")!;
    const snapshots=new AiDataSnapshotService(db,clock);
    const snapshot=await snapshots.capture({purpose:"Prepare stale term rename",scope:{termIds:[term.recordId]}});
    const before=snapshot.data.terms[0]!;
    const pending=await service.submitFromGpt({purpose:"Stale term rename must fail",idempotencyKey:"ai-data-term-display-stale-v1",snapshot,operations:[{ref:"rename",resource:"operating_term",op:"update",data:{id:term.recordId,expectedCurrentState:before.updatedAt,patch:{displayName:"Should Not Apply"}}}]});
    await db.prepare("UPDATE terms SET display_name='External Drift',updated_at='2026-09-23T01:00:17.000Z' WHERE id=?").bind(term.recordId).run();
    await expect(applyWithFounderContext(service,pending.id,pending.planHash)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
    await expect(service.get(pending.id)).resolves.toMatchObject({status:"PENDING_APPROVAL",approvedByUserId:null,applyReceipt:null,validation:{snapshotCurrent:false}});
    expect(await db.prepare("SELECT display_name displayName FROM terms WHERE id=?").bind(term.recordId).first()).toEqual({displayName:"External Drift"});
  });

  it("fails closed on unsupported resources or destructive operations",async()=>{
    const badResource={purpose:"Bad",idempotencyKey:"ai-data-bad-resource",operations:[{ref:"x",resource:"raw_sql",op:"create",data:{sql:"DELETE FROM terms"}}]} as unknown as AiDataProposalInput;
    await expect(service.submitFromGpt(badResource)).rejects.toMatchObject({code:"PLATFORM_INVALID_INPUT"});
    const destructive={purpose:"Bad",idempotencyKey:"ai-data-delete-op",operations:[{ref:"x",resource:"operating_term",op:"delete",data:{}}]} as unknown as AiDataProposalInput;
    await expect(service.submitFromGpt(destructive)).rejects.toMatchObject({code:"PLATFORM_INVALID_INPUT"});
  });
});

function proposal(idempotencyKey:string,purpose:string,code:string):AiDataProposalInput{
  return{
    purpose,idempotencyKey,
    operations:[
      {ref:"term",resource:"operating_term",op:"create",data:{centerId,code,displayName:code,startDate:"2026-10-01",endDate:"2026-10-14"}},
      {ref:"week1",resource:"operating_term_week",op:"create",data:{termId:"$term",code:"W01",ordinal:1,startDate:"2026-10-01",endDate:"2026-10-07",rhythmKey:"OPENING"}},
      {ref:"week2",resource:"operating_term_week",op:"create",data:{termId:"$term",code:"W02",ordinal:2,startDate:"2026-10-08",endDate:"2026-10-14",rhythmKey:"BUILD"}},
    ],
  };
}
