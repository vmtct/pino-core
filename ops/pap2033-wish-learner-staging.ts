// PAP-2033 / PAP-2026 Pinoria Wish — fixed synthetic staging fixture only.
// Canonical business writers; partial failure requires inspection, never blind retry.
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { createD1RestDatabase } from "./d1-rest-database";
import { createRequestContext } from "../src/app/request-context";
import { StudentIntakeService } from "../src/modules/identity/application/student-intake-service";
import { StagingCenterAffiliationFixtureService } from "../src/modules/identity/application/staging-center-affiliation-fixture-service";
import { PersonIdentityService } from "../src/modules/identity/application/person-identity-service";
import { PinoriaSelfService } from "../src/modules/pinoria/application/pinoria-self-service";
import { PinoriaPlsLedgerService } from "../src/modules/pinoria/application/pinoria-pls-ledger-service";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";

export const ADMISSION="PAP2033_EXACT_WISH_QA_LEARNER_SELF_100_PLS_STAGING_ONLY";
const ACCOUNT="952c3c8a236f8e4cbcf6ee10b86ad70c", DB="a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const CENTER="01a1f042-17c4-7f59-97a6-78e92503a2ca";
const STUDENT="[QA PAP-1232] PAP-2033 Wish Learner", GUARDIAN="[QA PAP-1232] PAP-2033 Wish Guardian", EMAIL="pnr-wish-pap2033@example.invalid";
const SOURCE="QA-STAGING-PAP2033-WISH-100-PLS-V1";
function check(ok:unknown,label:string):asserts ok {if(!ok)throw Error("PAP2033_LEARNER_"+label);}
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
export function assertExecution(e:Record<string,string|undefined>){
 const exact:Record<string,string>={GITHUB_ACTIONS:"true",GITHUB_REPOSITORY:"vmtct/pino-core",GITHUB_ACTOR:"vmtct",GITHUB_REF:"refs/heads/main",PINO_APP_ENV:"staging",PAP2033_LEARNER_ISSUE:"PAP-2033",PAP2033_LEARNER_CONFIRM:ADMISSION,PAP2033_LEARNER_STAGING_D1_ID:DB,CLOUDFLARE_ACCOUNT_ID:ACCOUNT};
 for(const [k,v] of Object.entries(exact))check(e[k]===v,"EXECUTION_REJECTED_"+k);
 check(/^[0-9a-f]{40}$/.test(e.CORE_SHA??"")&&e.CORE_SHA===e.GITHUB_SHA,"EXACT_MAIN_SHA");
 check(/^[1-9][0-9]*$/.test(e.GITHUB_RUN_ID??"")&&e.CLOUDFLARE_API_TOKEN?.trim(),"RUN_AND_TOKEN_REQUIRED");
 return {coreSha:e.CORE_SHA!,workflowRunId:e.GITHUB_RUN_ID!};
}
async function count(db:D1Database,sql:string,args:unknown[]=[]){
 const r=await db.prepare(sql).bind(...args).first<{n:number}>();check(r&&Number.isSafeInteger(r.n),"COUNT_INVALID");return r.n;
}
const TABLES=["student_profiles","persons","person_student_profile_links","pinoria_selfs","student_center_affiliations","parent_users","guardian_relationships","parent_contact_identifiers","access_role_permissions","access_role_assignments","pinoria_self_item_ownership","pinoria_self_starter_claims","student_visits"] as const;
async function snapshot(db:D1Database){
 const values=await Promise.all(TABLES.map(t=>count(db,"SELECT COUNT(*) AS n FROM "+t)));
 return Object.fromEntries(TABLES.map((t,i)=>[t,values[i]])) as Record<typeof TABLES[number],number>;
}
export async function provision(db:D1Database,execution:{coreSha:string;workflowRunId:string}){
 check(/^[0-9a-f]{40}$/.test(execution.coreSha)&&/^[1-9][0-9]*$/.test(execution.workflowRunId),"INVALID_EXECUTION");
 const now=new Date(),at=now.toISOString(),ctx=createRequestContext("staging"),centerId=parseCanonicalId<"center">(CENTER);
 check(await count(db,"SELECT COUNT(*) AS n FROM d1_migrations WHERE name='0189_pinoria_pls_wish_atomic_economy.sql'")===1,"MIGRATION_REQUIRED");
 check(await count(db,"SELECT COUNT(*) AS n FROM centers WHERE id=? AND center_key='pap2033-wish-qa' AND display_name='[QA] PAP2033 Wish' AND status='active' AND time_zone='Asia/Ho_Chi_Minh'",[CENTER])===1,"CENTER_REQUIRED");
 check(await count(db,"SELECT COUNT(*) AS n FROM command_receipts WHERE command_scope='platform.staging.pap2033.wish-center.v1' AND subject_id=? AND json_extract(result_json,'$.centerId')=? AND json_extract(result_json,'$.centerKey')='pap2033-wish-qa'",[CENTER,CENTER])===1,"CENTER_RECEIPT_REQUIRED");
 check(await count(db,"SELECT COUNT(*) AS n FROM pinoria_pls_wish_active_policy WHERE center_id=? AND revision_id='01a1f054-ba38-7541-b9dd-09c586999a5c' AND version=1 AND active=1",[CENTER])===1,"POLICY_REQUIRED");
 check(await count(db,"SELECT COUNT(*) AS n FROM pinoria_pls_wish_active_banner p JOIN pinoria_pls_wish_banner_revisions r ON r.id=p.revision_id WHERE r.center_id=? AND r.id='01a1f078-9ea6-7459-8a4d-f5a268c17aba' AND p.version=1 AND p.active=1 AND r.starts_at<=? AND r.ends_at>?",[CENTER,at,at])===1,"BANNER_REQUIRED");
 check(await count(db,"SELECT COUNT(*) AS n FROM student_center_affiliations WHERE center_id=?",[CENTER])===0,"CENTER_NOT_EMPTY");
 check(await count(db,"SELECT COUNT(*) AS n FROM student_profiles WHERE display_name=?",[STUDENT])===0,"STUDENT_EXISTS");
 check(await count(db,"SELECT COUNT(*) AS n FROM parent_contact_identifiers WHERE identifier_type='EMAIL' AND normalized_value=?",[EMAIL])===0,"GUARDIAN_EXISTS");
 check(await count(db,"SELECT COUNT(*) AS n FROM command_receipts WHERE command_scope='pinoria.pls.toppi_practice.v1' AND json_extract(result_json,'$.sourceReceiptId')=?",[SOURCE])===0,"REWARD_EXISTS");
 const founder=await db.prepare("SELECT founder_user_id FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'").first<{founder_user_id:string}>();
 check(founder?.founder_user_id,"FOUNDER_REQUIRED");
 const before=await snapshot(db);
 const intake=await new StudentIntakeService(db).create(ctx,{displayName:STUDENT,birthYear:2015,birthMonth:null,birthDay:null,birthPrecision:"YEAR_ONLY",relationshipType:"PARENT",effectiveFrom:new Date(now.getTime()-1000).toISOString(),guardianDisplayName:GUARDIAN,contactType:"EMAIL",contactValue:EMAIL,idempotencyKeyHash:hash("PAP2033-WISH-INTAKE-V1"),requestFingerprint:hash(JSON.stringify([STUDENT,GUARDIAN,EMAIL,CENTER]))});
 const studentId=intake.studentProfileId;
 check(await count(db,"SELECT COUNT(*) AS n FROM student_profiles WHERE id=? AND display_name=? AND version=1 AND status='ACTIVE'",[studentId,STUDENT])===1,"STUDENT_READBACK");
 const affiliation=await new StagingCenterAffiliationFixtureService(db).create(ctx,{studentId,centerId,actorId:parseCanonicalId<"access_user">(founder.founder_user_id),expectedStudentVersion:1,idempotencyKeyHash:hash("PAP2033-WISH-AFFILIATION-V1:"+studentId),requestFingerprint:hash(studentId+":"+CENTER)});
 check(affiliation.centerId===centerId&&!affiliation.reused,"AFFILIATION_READBACK");
 const person=await new PersonIdentityService(db).ensureForStudent(ctx,studentId);
 check(await count(db,"SELECT COUNT(*) AS n FROM person_student_profile_links l JOIN student_center_affiliations a ON a.student_profile_id=l.student_profile_id WHERE l.student_profile_id=? AND l.person_id=? AND a.center_id=?",[studentId,person.id,CENTER])===1,"PERSON_LINK");
 check(await count(db,"SELECT COUNT(*) AS n FROM pinoria_selfs WHERE person_id=?",[person.id])===0,"SELF_EXISTS");
 const self=await new PinoriaSelfService(db).ensureForPerson(ctx,person.id);
 check(self.personId===person.id&&self.status==="ACTIVE"&&self.version===1,"SELF_READBACK");
 check(await count(db,"SELECT COUNT(*) AS n FROM pinoria_selfs WHERE id=? AND person_id=? AND status='ACTIVE' AND version=1",[self.id,person.id])===1,"SELF_DURABLE_READBACK");
 const pls=new PinoriaPlsLedgerService(db);
 check((await pls.balance(studentId)).balance===0,"INITIAL_PLS");
 // Explicit synthetic staging receipt, not a real TOPPI practice event.
 const earned={studentProfileId:studentId,sourceReceiptId:SOURCE,sourceLearnerRef:"QA-STAGING-PAP2033-"+studentId,rewardCode:"PLS" as const,amount:100,earnedAt:at};
 const reward=await pls.ingest(ctx,earned);
 check(!reward.replayed&&reward.studentProfileId===studentId&&reward.amount===100&&reward.balanceAfter===100,"PLS_RECEIPT");
 const replay=await pls.ingest(ctx,earned);
 check(replay.replayed&&replay.ledgerId===reward.ledgerId&&(await pls.balance(studentId)).balance===100,"PLS_REPLAY");
 const after=await snapshot(db);
 for(const t of TABLES){const expected=["student_profiles","persons","person_student_profile_links","pinoria_selfs","student_center_affiliations","parent_users","guardian_relationships","parent_contact_identifiers"].includes(t)?1:0;check(after[t]===before[t]+expected,"COUNT_DELTA_"+t);}
 check(await count(db,"SELECT COUNT(*) AS n FROM student_visits WHERE student_profile_id=?",[studentId])===0,"VISIT_MUST_BE_ABSENT");
 check(await count(db,"SELECT COUNT(*) AS n FROM command_receipts WHERE command_scope='pinoria.pls.toppi_practice.v1' AND subject_id=? AND id=? AND json_extract(result_json,'$.sourceReceiptId')=? AND json_extract(result_json,'$.amount')=100",[studentId,reward.ledgerId,SOURCE])===1,"PLS_DURABLE_RECEIPT");
 check(await count(db,"SELECT COUNT(*) AS n FROM audit_events WHERE request_id=? AND environment='staging' AND outcome='succeeded'",[ctx.requestId])>=6,"AUDIT_REQUIRED");
 return {status:"PASS",jiraTask:"PAP-2033",epic:"PAP-2026 Pinoria Wish",...execution,centerId,studentProfileId:studentId,parentUserId:intake.parentUserId,personId:person.id,selfId:self.id,plsLedgerId:reward.ledgerId,plsBalance:100,syntheticPls:true,visitCreated:false,starterIssued:false,itemsIssued:false,productionMutation:false,auditRequestId:ctx.requestId,before,after};
}
export async function run(e:Record<string,string|undefined>=process.env){
 const execution=assertExecution(e);
 return provision(createD1RestDatabase({accountId:ACCOUNT,databaseId:DB,token:e.CLOUDFLARE_API_TOKEN!.trim()}),execution);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 run().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(JSON.stringify({status:"FAIL_SAFE_OR_PARTIAL_WRITE",reason:e instanceof Error?e.message.slice(0,420):"UNKNOWN",instruction:"Inspect exact fixture and audit before any retry."}));process.exitCode=1;});
}