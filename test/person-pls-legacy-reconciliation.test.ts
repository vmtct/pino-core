import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {PinoriaPlsLedgerService} from "../src/modules/pinoria/application/pinoria-pls-ledger-service";
import {readPersonPlsLegacyCensus} from "../src/modules/wish/application/person-pls-legacy-reconciliation";
import {createCanonicalId} from "../src/platform/ids/canonical-id";

it("PAP-2029 reconciles both immutable Person links without Avatar and detects uncommitted legacy debit",async()=>{
 const db=env.DB,at="2026-11-27T13:00:00.000Z",ctx=createRequestContext("development");
 const actor=(await ensureFounderBootstrap(db,ctx,"pap2029-person-census@pino.invalid")).founderUserId;
 const ledger=new PinoriaPlsLedgerService(db,()=>new Date(at));
 const baseline=await readPersonPlsLegacyCensus(db);
 async function student(kind:"legacy"|"explicit"|"missing"){
  const id=createCanonicalId<"student_profile">();
  await db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version,fixture_person_linked) VALUES(?,'PLS QA',2018,'YEAR_ONLY','ACTIVE',?,?,1,0)").bind(id,at,at).run();
  if(kind!=="missing"){
   const person=createCanonicalId<"person">();
   await db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(person,at,at).run();
   if(kind==="legacy")await db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(id,person,at).run();
   else await db.prepare("INSERT INTO person_student_profile_explicit_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)").bind(id,person,at).run();
  }
  const input={studentProfileId:id,sourceReceiptId:"census-"+id,sourceLearnerRef:id,rewardCode:"PLS" as const,amount:100,earnedAt:at};
  if(kind==="missing"){
   await expect(ledger.ingest(ctx,input)).rejects.toMatchObject({httpStatus:404});
   // Historical receipt fixture only: predates canonical link admission.
   const receiptId=createCanonicalId<"pinoria_pls_ledger">();
   await db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,'pinoria.pls.toppi_practice.v1',?,?,?,?,?)").bind(receiptId,"c".repeat(64),"b".repeat(64),id,JSON.stringify({ledgerId:receiptId,...input,balanceAfter:100}),at).run();
  }else await ledger.ingest(ctx,input);
  return id;
 }
 const linked=await student("legacy");await student("explicit");await student("missing");
 expect(await readPersonPlsLegacyCensus(db)).toMatchObject({...baseline,activeStudentSources:baseline.activeStudentSources+3,missingPersonLinks:baseline.missingPersonLinks+1});
 // Isolated legacy anomaly fixture: debit without committed settlement.
 await db.prepare("INSERT INTO pinoria_wish_pls_debits(id,student_profile_id,actor_user_id,unit_cost,draw_count,request_key_hash,request_fingerprint,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(createCanonicalId<"pinoria_wish_debit">(),linked,actor,10,2,"d".repeat(64),"e".repeat(64),at).run();
 expect(await readPersonPlsLegacyCensus(db)).toMatchObject({...baseline,activeStudentSources:baseline.activeStudentSources+3,missingPersonLinks:baseline.missingPersonLinks+1,uncommittedWishDebits:baseline.uncommittedWishDebits+1,committedNetMismatches:baseline.committedNetMismatches+1});
 expect((await ledger.balance(linked)).balance).toBe(80);
});
