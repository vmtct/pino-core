import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { createRequestContext } from "../src/app/request-context";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const at = "2026-10-20T00:00:00.000Z";
const from = "2026-10-01", to = "2026-10-02";
let centerId = "", periodId = "", founderId = "", staffA = "", staffB = "";
const settlementA = createCanonicalId<"payroll_staff_settlement">();
const settlementB = createCanonicalId<"payroll_staff_settlement">();
const hash = "a".repeat(64);

function settlement(id:string, staffId:string, version=1) {
  return db.prepare("INSERT INTO payroll_staff_settlements("+
    "id,period_id,center_id,staff_member_id,period_version,period_start_date,period_end_date,"+
    "snapshot_json,amount_minor,source_fingerprint,acknowledged_warnings_json,"+
    "finalize_idempotency_key,finalized_by_user_id,finalized_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind(id,periodId,centerId,staffId,version,from,to,
      JSON.stringify({source:"test",days:[{workDate:from,status:"READY",amountMinor:25_000}],
        adjustments:[],adjustmentsMinor:0,amountMinor:25_000}),
      25_000,hash,"[]","fin-"+id,founderId,at);
}
function periodLock(id:string) {
  return db.prepare("INSERT INTO payroll_period_date_locks(period_id,first_settlement_id,locked_by_user_id,locked_at) VALUES(?,?,?,?)")
    .bind(periodId,id,founderId,at);
}
function dayLock(staffId:string, settlementId:string, day:string) {
  return db.prepare("INSERT INTO payroll_daily_edit_locks(center_id,staff_member_id,work_date,settlement_id,locked_at) VALUES(?,?,?,?,?)")
    .bind(centerId,staffId,day,settlementId,at);
}

describe("PAP-807 D1 immutable settlement + atomic lock guard", () => {
  beforeAll(async () => {
    const f=await ensureFounderBootstrap(db,createRequestContext("development"),"pap807-founder@pino.invalid");
    founderId=f.founderUserId;
    centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
    periodId=createCanonicalId<"payroll_period">();
    staffA=createCanonicalId<"staff_member">();
    staffB=createCanonicalId<"staff_member">();
    for(const [id,label] of [[staffA,"Settlement A"],[staffB,"Settlement B"]] as const)
      await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
        .bind(id,label,at,at).run();
    await db.prepare("INSERT INTO payroll_periods(id,center_id,name,start_date,end_date,"+
      "created_idempotency_key,created_input_json,created_by_user_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .bind(periodId,centerId,"Payroll Oct 1-2",from,to,"period-ledger-807",
        JSON.stringify({name:"Payroll Oct 1-2",startDate:from,endDate:to}),founderId,at).run();
  });
  it("rejects settlement using stale period version",async () => {
    await expect(settlement(createCanonicalId<"payroll_staff_settlement">(),staffA,2).run())
      .rejects.toThrow(/PAYROLL_SETTLEMENT_PERIOD_STALE/);
    expect((await db.prepare("SELECT count(*) n FROM payroll_staff_settlements").first<{n:number}>())?.n).toBe(0);
  });
  it("does not allow fabricated orphan period/day locks",async () => {
    await expect(periodLock(createCanonicalId<"payroll_staff_settlement">()).run())
      .rejects.toThrow(/PAYROLL_PERIOD_LOCK_ORPHAN/);
    await expect(dayLock(staffA,createCanonicalId<"payroll_staff_settlement">(),from).run())
      .rejects.toThrow(/PAYROLL_DAILY_LOCK_ORPHAN/);
  });
  it("commits snapshot, first period lock and all day locks atomically",async () => {
    await db.batch([settlement(settlementA,staffA),periodLock(settlementA),
      dayLock(staffA,settlementA,from),dayLock(staffA,settlementA,to)]);
    expect((await db.prepare("SELECT count(*) n FROM payroll_staff_settlements").first<{n:number}>())?.n).toBe(1);
    expect((await db.prepare("SELECT count(*) n FROM payroll_period_date_locks").first<{n:number}>())?.n).toBe(1);
    expect((await db.prepare("SELECT count(*) n FROM payroll_daily_edit_locks").first<{n:number}>())?.n).toBe(2);
  });
  it("blocks period range edits and edits of a finalized Staff day, allows period rename",async () => {
    await expect(db.prepare("UPDATE payroll_periods SET end_date='2026-10-03' WHERE id=?")
      .bind(periodId).run()).rejects.toThrow(/PAYROLL_PERIOD_DATES_LOCKED/);
    await db.prepare("UPDATE payroll_periods SET name='Renamed' WHERE id=?").bind(periodId).run();
    await expect(db.prepare("INSERT INTO payroll_daily_override_events("+
      "id,center_id,staff_member_id,work_date,version,paid_minutes,amount_minor,reason,"+
      "base_calculation_version,base_fingerprint,idempotency_key,created_by_user_id,created_at) "+
      "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(createCanonicalId<"payroll_daily_override">(),centerId,staffA,from,1,90,30_000,
        "Attempt after finalization","base1",hash,"override-after-lock-807",founderId,at).run())
      .rejects.toThrow(/PAYROLL_DAILY_FINALIZED_LOCK/);
  });
  it("failed atomic batch rolls back settlement and locks",async () => {
    await expect(db.batch([settlement(settlementB,staffB),
      dayLock(staffB,settlementB,from),dayLock(staffB,settlementB,"2026-10-09")]))
      .rejects.toThrow(/PAYROLL_DAILY_LOCK_ORPHAN/);
    expect((await db.prepare("SELECT count(*) n FROM payroll_staff_settlements WHERE id=?")
      .bind(settlementB).first<{n:number}>())?.n).toBe(0);
    expect((await db.prepare("SELECT count(*) n FROM payroll_daily_edit_locks WHERE staff_member_id=?")
      .bind(staffB).first<{n:number}>())?.n).toBe(0);
  });
  it("allows a second Staff independently without duplicate period lock; blocks duplicate settlement",async () => {
    await db.batch([settlement(settlementB,staffB),dayLock(staffB,settlementB,from),
      dayLock(staffB,settlementB,to)]);
    expect((await db.prepare("SELECT count(*) n FROM payroll_staff_settlements").first<{n:number}>())?.n).toBe(2);
    expect((await db.prepare("SELECT count(*) n FROM payroll_period_date_locks").first<{n:number}>())?.n).toBe(1);
    await expect(settlement(createCanonicalId<"payroll_staff_settlement">(),staffA).run())
      .rejects.toThrow(/UNIQUE constraint failed/);
    await expect(db.prepare("UPDATE payroll_staff_settlements SET amount_minor=1 WHERE id=?")
      .bind(settlementA).run()).rejects.toThrow(/PAYROLL_SETTLEMENT_IMMUTABLE/);
    await expect(db.prepare("DELETE FROM payroll_staff_settlements WHERE id=?")
      .bind(settlementA).run()).rejects.toThrow(/PAYROLL_SETTLEMENT_IMMUTABLE/);
  });
  it("records Paid separately; forbids double Paid and mutation of payment receipt",async () => {
    const event=createCanonicalId<"payroll_payment_event">();
    await db.prepare("INSERT INTO payroll_staff_payment_events("+
      "id,settlement_id,payment_date,payment_reference,paid_by_user_id,paid_at,idempotency_key) "+
      "VALUES(?,?,?,?,?,?,?)").bind(event,settlementA,"2026-10-20","bank-ref-807",founderId,at,"paid-ledger-807").run();
    await expect(db.prepare("INSERT INTO payroll_staff_payment_events("+
      "id,settlement_id,payment_date,payment_reference,paid_by_user_id,paid_at,idempotency_key) "+
      "VALUES(?,?,?,?,?,?,?)").bind(createCanonicalId<"payroll_payment_event">(),
        settlementA,"2026-10-20","duplicate",founderId,at,"paid-duplicate-807").run())
      .rejects.toThrow(/UNIQUE constraint failed/);
    await expect(db.prepare("UPDATE payroll_staff_payment_events SET payment_reference='tampered' WHERE id=?")
      .bind(event).run()).rejects.toThrow(/PAYROLL_PAYMENT_IMMUTABLE/);
  });
});
