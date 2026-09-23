import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { AiDataChangeSetService, type AiDataProposalInput } from "../src/modules/ai-data/application/ai-data-change-set-service";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { createRequestContext } from "../src/app/request-context";
import type { CanonicalId } from "../src/platform/ids/canonical-id";

const db=env.DB;
const clock=()=>new Date("2026-09-23T01:00:00.000Z");
const service=new AiDataChangeSetService(db,clock);
let centerId:CanonicalId<"center">;
let founderUserId:CanonicalId<"access_user">;

describe("AI Data change-set Founder gate",()=>{
  beforeAll(async()=>{
    centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
    founderUserId=(await ensureFounderBootstrap(db,createRequestContext("development"),"ai-data-founder@example.com")).founderUserId;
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

    const applied=await service.approveAndApply(pending.id,pending.planHash,founderUserId);
    expect(applied.status).toBe("APPLIED");
    expect(applied.applyReceipt).toMatchObject({planHash:pending.planHash,operationCount:3,appliedByUserId:founderUserId});
    expect(await db.prepare("SELECT count(*) count FROM terms WHERE code='AI-TERM-001'").first()).toEqual({count:1});
    const termId=(applied.plan.operations.find(op=>op.resource==="operating_term"))!.recordId;
    expect(await db.prepare("SELECT count(*) count FROM term_weeks WHERE term_id=?").bind(termId).first()).toEqual({count:2});

    await expect(service.approveAndApply(applied.id,applied.planHash,founderUserId)).resolves.toMatchObject({status:"APPLIED"});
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
    await expect(service.approveAndApply(hashGuard.id,"0".repeat(64),founderUserId)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
    expect(await db.prepare("SELECT count(*) count FROM terms WHERE code='AI-TERM-HASH'").first()).toEqual({count:0});

    const rejected=await service.submitFromGpt(proposal("ai-data-reject-001","Reject me","AI-TERM-REJECT"));
    const result=await service.reject(rejected.id,"Founder does not approve this data",founderUserId);
    expect(result.status).toBe("REJECTED");
    expect(await db.prepare("SELECT count(*) count FROM terms WHERE code='AI-TERM-REJECT'").first()).toEqual({count:0});
    await expect(service.approveAndApply(result.id,result.planHash,founderUserId)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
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
    const applying=gatedService.approveAndApply(pending.id,pending.planHash,founderUserId);
    await entered;

    const reconciled=await service.reconcile(pending.id,founderUserId);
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
    const reconciled=await service.reconcile(pending.id,founderUserId);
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
    const term=pending.plan.operations.find(op=>op.resource==="operating_term")!;
    await db.prepare(`INSERT INTO terms(id,center_id,code,display_name,start_date,end_date,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?)`).bind(term.recordId,term.data.centerId,term.data.code,term.data.displayName,term.data.startDate,term.data.endDate,at,at).run();
    for(const week of pending.plan.operations.filter(op=>op.resource==="operating_term_week")){
      await db.prepare(`INSERT INTO term_weeks(id,term_id,code,ordinal,start_date,end_date,rhythm_key,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?)`).bind(week.recordId,week.data.termId,week.data.code,week.data.ordinal,week.data.startDate,week.data.endDate,week.data.rhythmKey,at,at).run();
    }
    const reconciled=await service.reconcile(pending.id,founderUserId);
    expect(reconciled.status).toBe("APPLIED");
    expect(reconciled.reconcile).toMatchObject({outcome:"ALL_EXPECTED_ROWS_PRESENT"});
    expect(await db.prepare("SELECT count(*) count FROM terms WHERE code='AI-TERM-FULL'").first()).toEqual({count:1});
    const termId=term.recordId;
    expect(await db.prepare("SELECT count(*) count FROM term_weeks WHERE term_id=?").bind(termId).first()).toEqual({count:2});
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
