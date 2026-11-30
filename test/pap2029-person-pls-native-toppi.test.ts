/// <reference types="vite/client" />
import {env} from "cloudflare:test";
import {expect,it} from "vitest";
import nativeToppiReconciliationSql from "../ops/pap2029-person-pls-native-toppi-reconciliation-candidate.sql?raw";
import ledgerSql from "../ops/pap2029-person-pls-contract-candidate.sql?raw";
import fenceSql from "../ops/pap2029-person-pls-cutover-fence-candidate.sql?raw";
import {NativeToppiPlsCandidate} from "../src/modules/wish/application/person-pls-native-toppi-candidate";
import {PinoriaPlsLedgerService} from "../src/modules/pinoria/application/pinoria-pls-ledger-service";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {canonicalStudentFixtureStatements} from "./helpers/canonical-person-actor-fixtures";
it("native Toppi is atomic, mode fenced and replay safe on migrated D1",async()=>{
 const db=env.DB,at="2026-11-30T03:00:00.000Z",ctx=createRequestContext("development"),clock=()=>new Date(at);
 const student=createCanonicalId<"student_profile">(),f=canonicalStudentFixtureStatements(db,{studentProfileId:student,fullName:"Native Toppi QA",birthYear:2018,birthPrecision:"YEAR_ONLY",createdAt:at});
 await db.batch(f.statements);
 for(const sql of [ledgerSql,fenceSql])await db.batch(sql.trim().split(/;\s*\n(?=CREATE |INSERT INTO )/).map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
 const native=new NativeToppiPlsCandidate(db,clock),old=new PinoriaPlsLedgerService(db,clock);
 const input={studentProfileId:student,sourceReceiptId:"native-toppi-qa",sourceLearnerRef:"qa",rewardCode:"PLS" as const,amount:55,earnedAt:at};
 const counts=async()=>db.prepare("SELECT (SELECT COUNT(*) FROM command_receipts WHERE command_scope='pinoria.pls.toppi_person.v1') receipts,(SELECT COUNT(*) FROM candidate_person_pls_events) events,(SELECT COUNT(*) FROM audit_events WHERE action='PINORIA_PERSON_PLS_EARNED') audits").first();
 await expect(native.ingest(ctx,input)).rejects.toThrow();
 expect(await counts()).toEqual({receipts:0,events:0,audits:0});
 const historic={...input,sourceReceiptId:"historic-toppi-qa"};
 const h=await old.ingest(ctx,historic);
 await db.prepare("UPDATE candidate_person_pls_cutover_control SET mode='DRAIN',epoch=2 WHERE id=1").run();
 expect(await old.ingest(ctx,historic)).toEqual({...h,replayed:true});
 await expect(native.ingest(ctx,input)).rejects.toThrow();
 expect(await counts()).toEqual({receipts:0,events:0,audits:0});
 // Synthetic fence transition only: does not authorize a real historical cutover.
 await db.prepare("UPDATE candidate_person_pls_cutover_control SET mode='PERSON',epoch=3 WHERE id=1").run();
 await expect(native.ingest(ctx,historic)).rejects.toThrow("PLS_TOPPI_LEGACY_RECEIPT");
 const result=await native.ingest(ctx,input);
 expect(result).toMatchObject({personId:f.personId,studentProfileId:student,amount:55,netBalanceAfter:55,replayed:false});
 expect(await native.ingest(ctx,input)).toEqual({...result,replayed:true});
 await expect(native.ingest(ctx,{...input,amount:56})).rejects.toThrow("PLS_TOPPI_REPLAY_CONFLICT");
 await expect(native.ingest(ctx,{...input,studentProfileId:createCanonicalId<"student_profile">(),sourceReceiptId:"missing-person"})).rejects.toThrow("PLS_TOPPI_PERSON_UNAVAILABLE");
 await expect(native.ingest({...ctx,environment:"production"},input)).rejects.toThrow("PLS_TOPPI_AUTH_DENIED");
 expect(await counts()).toEqual({receipts:1,events:1,audits:1});
 expect(await db.prepare("SELECT balance FROM candidate_person_pls_balances WHERE person_id=?").bind(f.personId).first()).toMatchObject({balance:55});
 const parallel={...input,sourceReceiptId:"native-toppi-parallel",amount:10};
 const [a,b]=await Promise.all([native.ingest(ctx,parallel),native.ingest(ctx,parallel)]);
 expect(a.eventId).toBe(b.eventId);
 expect([a.replayed,b.replayed].sort()).toEqual([false,true]);
 expect(a.netBalanceAfter).toBe(65);
 expect(a.earnedAfter).toBe(65);
 expect(b.netBalanceAfter).toBe(65);
 expect(await counts()).toEqual({receipts:2,events:2,audits:2});
 expect(await native.ingest(ctx,input)).toEqual({...result,replayed:true});
 const center=createCanonicalId<"center">(),actor=createCanonicalId<"access_user">(),award=createCanonicalId<"person_pls_event">();
 await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(center,"native-toppi-debt-"+center,"QA debt",at,at).run();
 const append=(id:string,kind:string,delta:number,reversal:string|null)=>db.prepare("INSERT INTO candidate_person_pls_events VALUES(?,?,?,?,?,?,?,?,?)").bind(id,f.personId,center,actor,kind,id,delta,reversal,at).run();
 await append(award,"STAFF_TRAINING",100,null);
 await append(createCanonicalId<"person_pls_event">(),"QUICK_CHOICE",-150,null);
 await append(createCanonicalId<"person_pls_event">(),"STAFF_TRAINING_REVERSAL",-100,award);
 expect(await db.prepare("SELECT balance FROM candidate_person_pls_balances WHERE person_id=?").bind(f.personId).first()).toMatchObject({balance:-85});
 const recovery=await native.ingest(ctx,{...input,sourceReceiptId:"native-toppi-debt",amount:20});
 expect(recovery).toMatchObject({netBalanceAfter:-65,earnedAfter:85,replayed:false});
 expect(await native.ingest(ctx,{...input,sourceReceiptId:"native-toppi-debt",amount:20})).toEqual({...recovery,replayed:true});
 expect(await native.ingest(ctx,input)).toEqual({...result,replayed:true});
 const evidence=async()=>db.prepare(nativeToppiReconciliationSql).bind(ctx.environment).all<{event_id:string;kind:string;expected_delta:number|null;actual_delta:number|null;resolved:number}>();
 const resolved=(await evidence()).results;
 expect(resolved).toHaveLength(3);
 const numericProof=await db.prepare("SELECT json_type(result_json,'$.amount') amountType,json_type(result_json,'$.netBalanceAfter') balanceType FROM command_receipts WHERE command_scope='pinoria.pls.toppi_person.v1'").all();
 expect(resolved.every(x=>x.kind==="TOPPI_PRACTICE"&&x.expected_delta===x.actual_delta&&x.resolved===1),JSON.stringify({resolved,numericProof:numericProof.results})).toBe(true);
 // SQL substitution is a read-only synthetic corruption test; never alter real receipts.
 const receiptSource="FROM command_receipts WHERE command_scope='pinoria.pls.toppi_person.v1'";
 for(const invalid of ["json_set(result_json,'$.amount',1.5)","json_set(result_json,'$.amount','55')","json_set(result_json,'$.netBalanceAfter',1.5)","json_set(result_json,'$.netBalanceAfter','55')","json_set(result_json,'$.earnedAfter',1.5)","json_set(result_json,'$.earnedAfter','55')","json_set(result_json,'$.earnedAfter',999)"]){
  const sql=nativeToppiReconciliationSql.replace(receiptSource,"FROM (SELECT id,subject_id,idempotency_key_hash,request_fingerprint,completed_at,"+invalid+" AS result_json FROM command_receipts WHERE command_scope='pinoria.pls.toppi_person.v1') AS corrupted_receipts");
  expect(sql).not.toBe(nativeToppiReconciliationSql);
  const corrupted=(await db.prepare(sql).bind(ctx.environment).all<{resolved:number}>()).results;
  expect(corrupted,invalid).toHaveLength(3);
  expect(corrupted.every(x=>x.resolved===0),JSON.stringify({invalid,corrupted})).toBe(true);
 }
 expect(resolved.map(x=>x.expected_delta).sort((a,b)=>(a??0)-(b??0))).toEqual([10,20,55]);
 expect((await db.prepare(nativeToppiReconciliationSql).bind("staging").all<{resolved:number}>()).results.every(x=>x.resolved===0)).toBe(true);
 const orphan=createCanonicalId<"person_pls_event">();
 await db.prepare("INSERT INTO candidate_person_pls_events VALUES(?,?,NULL,'system','TOPPI_PRACTICE',?,1,NULL,?)").bind(orphan,f.personId,createCanonicalId<"command_receipt">(),at).run();
 expect((await evidence()).results).toContainEqual(expect.objectContaining({event_id:orphan,expected_delta:null,actual_delta:1,resolved:0}));

});
