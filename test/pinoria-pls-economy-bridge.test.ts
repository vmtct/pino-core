import { env } from "cloudflare:test";
import { canonicalStudentFixtureStatements } from "./helpers/canonical-person-actor-fixtures";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { PinoriaPlsLedgerService } from "../src/modules/pinoria/application/pinoria-pls-ledger-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const at = "2026-08-30T10:00:00.000Z";
const context = createRequestContext("development");

async function student(label: string): Promise<CanonicalId<"student_profile">> {
  const id = createCanonicalId<"student_profile">();
  await db.batch(canonicalStudentFixtureStatements(db,{
    studentProfileId:id, fullName:label, birthYear:2018, birthPrecision:"YEAR_ONLY", createdAt:at,
  }).statements);
  return id;
}

describe("Pinoria PLS economy bridge", () => {
  it("ingests one Toppi receipt exactly once and keeps Energy Seed untouched", async () => {
    const learner = await student("PLS Bridge Learner");
    const service = new PinoriaPlsLedgerService(db, () => new Date(at));
    const input = {
      studentProfileId: learner,
      sourceReceiptId: "top_prr_test_001",
      sourceLearnerRef: "top_lrn_test_001",
      rewardCode: "PLS" as const,
      amount: 10,
      earnedAt: at,
    };
    const first = await service.ingest(context,input);
    const replay = await service.ingest(context,input);
    expect(first).toMatchObject({ amount:10,balanceAfter:10,replayed:false,rewardCode:"PLS" });
    expect(replay).toMatchObject({ ledgerId:first.ledgerId,balanceAfter:10,replayed:true });
    expect((await service.balance(learner)).balance).toBe(10);
    const plsCount = await db.prepare(`SELECT count(*) total FROM command_receipts WHERE command_scope='pinoria.pls.toppi_practice.v1' AND subject_id=?`).bind(learner).first<{total:number}>();
    const energy = await db.prepare(`SELECT COALESCE(SUM(balance),0) total FROM pinoria_resource_wallets WHERE student_profile_id=? AND resource_type='ENERGY_SEED'`).bind(learner).first<{total:number}>();
    expect(plsCount?.total).toBe(1);
    expect(energy?.total).toBe(0);
  });


  it("serializes concurrent distinct rewards into immutable balance snapshots", async () => {
    const learner = await student("PLS Concurrent Learner");
    const service = new PinoriaPlsLedgerService(db, () => new Date(at));
    const grants = await Promise.all(Array.from({ length: 5 }, (_, index) => service.ingest(context, {
      studentProfileId: learner,
      sourceReceiptId: `top_prr_concurrent_${index + 1}`,
      sourceLearnerRef: "top_lrn_concurrent",
      rewardCode: "PLS" as const,
      amount: 10,
      earnedAt: new Date(Date.parse(at) + index * 1000).toISOString(),
    })));
    expect(grants.map(item => item.balanceAfter).sort((a,b) => a-b)).toEqual([10,20,30,40,50]);
    expect((await service.balance(learner)).balance).toBe(50);
    const replay = await service.ingest(context, {
      studentProfileId: learner,
      sourceReceiptId: "top_prr_concurrent_1",
      sourceLearnerRef: "top_lrn_concurrent",
      rewardCode: "PLS",
      amount: 10,
      earnedAt: at,
    });
    expect(replay).toMatchObject({ replayed:true, balanceAfter:10 });
  });
  it("rejects source receipt reuse with changed amount or Student", async () => {
    const a = await student("PLS Conflict A"), b = await student("PLS Conflict B");
    const service = new PinoriaPlsLedgerService(db, () => new Date(at));
    const base = {studentProfileId:a,sourceReceiptId:"top_prr_test_conflict",sourceLearnerRef:"top_lrn_a",rewardCode:"PLS" as const,amount:10,earnedAt:at};
    await service.ingest(context,base);
    await expect(service.ingest(context,{...base,amount:20})).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
    await expect(service.ingest(context,{...base,studentProfileId:b})).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
  });

  it("rejects invalid rewards and inactive Students", async () => {
    const learner = await student("PLS Inactive");
    await db.prepare(`UPDATE student_profiles SET status='INACTIVE' WHERE id=?`).bind(learner).run();
    const service = new PinoriaPlsLedgerService(db, () => new Date(at));
    const input = {studentProfileId:learner,sourceReceiptId:"top_prr_inactive",sourceLearnerRef:"top_lrn_inactive",rewardCode:"PLS" as const,amount:10,earnedAt:at};
    await expect(service.ingest(context,input)).rejects.toMatchObject({code:"PLATFORM_NOT_FOUND"});
    await expect(service.ingest(context,{...input,studentProfileId:createCanonicalId<"student_profile">(),amount:0})).rejects.toMatchObject({code:"PLATFORM_INVALID_INPUT"});
  });
});
