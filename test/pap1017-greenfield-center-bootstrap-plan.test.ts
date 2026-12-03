// PAP-1017: synthetic local D1 only; never contacts provider.
import {env} from "cloudflare:test";
import {expect,it} from "vitest";
import {prepareGreenfieldInitialCenter,GREENFIELD_CENTER_SCOPE,GREENFIELD_CENTER_AUDIT,type GreenfieldCenterPlan,type GreenfieldCenterObservation} from "../ops/greenfield-initial-center-bootstrap-plan";
const db=env.DB;
const now=new Date("2026-12-04T00:00:00.000Z");
const p:GreenfieldCenterPlan={mode:"FULL_GREENFIELD",sourceSha:"a".repeat(40),manifestHash:"b".repeat(64),authorizationHash:"c".repeat(64),issueNumber:123,runId:"123456789",runAttempt:1,candidateDb:"b7c0f18c-afc2-4f2c-beed-949838d9bbfd",oldDb:"2f26900d-ffa0-40aa-9d4e-01b72eb4bd71",candidateVersion:"11111111-1111-1111-1111-111111111111",candidateDeployment:"22222222-2222-2222-2222-222222222222",oldVersion:"33333333-3333-3333-3333-333333333333",oldDeployment:"44444444-4444-4444-4444-444444444444",windowId:"55555555-5555-5555-5555-555555555555",reopenAuthorizationHash:"d".repeat(64),reopenReceiptHash:"e".repeat(64)};
const o:GreenfieldCenterObservation={currentMain:p.sourceSha,manifestHash:p.manifestHash,phase:"REOPENED",activeDb:p.candidateDb,boundDb:p.candidateDb,activeVersion:p.candidateVersion,activeDeployment:p.candidateDeployment,traffic:100,reopenReceiptHash:p.reopenReceiptHash,observedAt:now.toISOString()};
const count=(sql:string)=>db.prepare(sql).first("n");
it("rejects target, predecessor, scope, reopen and stale observations before preparing any SQL",async()=>{
 const forbiddenDb={prepare:()=>{throw Error("unexpected DB read");}} as unknown as D1Database;
 for(const plan of [{...p,candidateDb:p.oldDb},{...p,runAttempt:2},{...p,oldDeployment:p.candidateDeployment},{...p,reopenAuthorizationHash:p.authorizationHash}]){
  await expect(prepareGreenfieldInitialCenter(forbiddenDb,plan as GreenfieldCenterPlan,o,now)).rejects.not.toThrow("unexpected DB read");
 }
 for(const observation of [{...o,boundDb:p.oldDb},{...o,activeVersion:p.oldVersion},{...o,traffic:50},{...o,phase:"PROMOTED_FROZEN"},{...o,reopenReceiptHash:"0".repeat(64)},{...o,observedAt:"2026-12-03T23:58:59.000Z"}]){
  await expect(prepareGreenfieldInitialCenter(forbiddenDb,p,observation as GreenfieldCenterObservation,now)).rejects.not.toThrow("unexpected DB read");
 }
});
it("prepares only, executes exactly one local atomic winner, denies racing batch, replays exact receipt without writes",async()=>{
 expect(await count("SELECT count(*) n FROM centers")).toBe(0);
 const first=await prepareGreenfieldInitialCenter(db,p,o,now);
 const race=await prepareGreenfieldInitialCenter(db,p,o,now);
 expect(first).toMatchObject({status:"PREPARED_BATCH_ONLY",releaseAuthorized:false,writeAuthorized:false,providerEvidenceVerified:false});
 expect(first.statements).toHaveLength(3);
 expect(await count("SELECT count(*) n FROM centers")).toBe(0);
 await db.batch(first.statements);
 await expect(db.batch(race.statements)).rejects.toThrow();
 expect(await count("SELECT count(*) n FROM centers")).toBe(1);
 expect(await db.prepare("SELECT count(*) n FROM command_receipts WHERE command_scope=?").bind(GREENFIELD_CENTER_SCOPE).first("n")).toBe(1);
 expect(await db.prepare("SELECT count(*) n FROM audit_events WHERE action=?").bind(GREENFIELD_CENTER_AUDIT).first("n")).toBe(1);
 const replay=await prepareGreenfieldInitialCenter(db,p,o,now);
 expect(replay).toMatchObject({status:"REVIEW_REPLAY_ONLY",centerId:first.centerId,statements:[],writeAuthorized:false});
 await expect(prepareGreenfieldInitialCenter(db,{...p,authorizationHash:"f".repeat(64)},o,now)).rejects.toThrow("CENTER_RECEIPT_DRIFT");
 await expect(prepareGreenfieldInitialCenter(db,{...p,manifestHash:"f".repeat(64)},{...o,manifestHash:"f".repeat(64)},now)).rejects.toThrow("CENTER_EXISTING_WITHOUT_EXACT_RECEIPT");
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toHaveLength(0);
});
