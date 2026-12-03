import {StaffPrivateDataService} from "../src/app/staff-private-data-service";
import {decryptStaffRegistrationPii} from "../src/app/staff-registration-pii";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { StaffRegistrationService } from "../src/app/staff-registration-service";
import { StaffRegistrationCenterPolicy } from "../src/app/staff-registration-selected-center-policy";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { createRequestContext, asPublicAnonymousRequestContext } from "../src/app/request-context";
import { createCanonicalId, parseCanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import type { StaffRegistrationSubmissionInput } from "../src/app/staff-registration-service";

// Test-only in-memory SQLite adapter. No network, worker binding, remote D1, or real account.
class Statement {
  constructor(readonly raw:DatabaseSync,readonly query:string,readonly params:SQLInputValue[]=[]){}
  bind(...params:SQLInputValue[]){return new Statement(this.raw,this.query,params)}
  first<T>(column?:string):Promise<T|null>{
    const row=this.raw.prepare(this.query).get(...this.params);
    return Promise.resolve((row?(column?row[column]:row):null) as T|null);
  }
  all<T>():Promise<{results:T[];success:boolean;meta:{changes:number}}>{
    return Promise.resolve({results:this.raw.prepare(this.query).all(...this.params) as T[],success:true,meta:{changes:0}});
  }
  run(){const changes=Number(this.raw.prepare(this.query).run(...this.params).changes);return Promise.resolve({results:[],success:true,meta:{changes}})}
}
function inMemory(){
  const raw=new DatabaseSync(":memory:");raw.exec("PRAGMA foreign_keys=ON");
  const migrations=new URL("../migrations/",import.meta.url);
  for(const f of readdirSync(migrations).filter(f=>f.endsWith(".sql")).sort()){
    raw.exec("BEGIN");raw.exec(readFileSync(new URL(f,migrations),"utf8"));raw.exec("COMMIT");
  }

  const db={prepare:(q:string)=>new Statement(raw,q),batch:async (items:Statement[])=>{
    raw.exec("BEGIN");try{const results=[];for(const s of items)results.push(await s.run());raw.exec("COMMIT");return results}catch(e){raw.exec("ROLLBACK");throw e}
  }} as unknown as D1Database;
  return {raw,db};
}
const dev=()=>createRequestContext("development");
const publicCtx=()=>asPublicAnonymousRequestContext(dev());
const makeSubmission=(selectedCenterId:string|undefined,email:string):StaffRegistrationSubmissionInput=>({
  ...(selectedCenterId===undefined?{}:{selectedCenterId}),displayLabel:"Local QA Applicant",email,password:"Local-Only-Test-Password-1!",
  mobile:null,dateOfBirth:null,currentAddress:null,governmentIdNumber:null,bankName:null,bankAccountNumber:null,bankAccountHolder:null,bankBranch:null,governmentIdFront:null,governmentIdBack:null
});

void test("PAP-2522 preserves explicit original consent only, never retroactive on duplicate",async()=>{
 const {raw,db}=inMemory();
 try{
  const at=new Date().toISOString(),center=createCanonicalId<"center">();
  raw.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").run(center,"consent-qa","Synthetic Center",at,at);
  const boot=await ensureFounderBootstrap(db,dev(),"consent-founder@pino.invalid");
  const founder:AccessPrincipal={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic-founder",email:boot.normalizedEmail};
  const access=new AccessService(db),key="synthetic-only-consent-encryption-key-2026",pepper="synthetic-only-password-test-pepper-2026";
  const service=new StaffRegistrationService(db,pepper,key),policy=new StaffRegistrationCenterPolicy(db,access);
  const managerRole=await access.createRole(dev(),founder,{roleKey:"consent-qa-manager",displayName:"Synthetic Manager",permissionKeys:["team.bo.access","staff.registration.view","staff.registration.review","staff.record.view","staff.record.private.view"]});
  const staffRole=await access.createRole(dev(),founder,{roleKey:"consent-qa-staff",displayName:"Synthetic Staff",permissionKeys:["staff.schedule.view_self","session.roster.view","session.evidence.submit"]});
  const managerId=createCanonicalId<"access_user">();
  raw.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").run(managerId,at,at);
  const manager:AccessPrincipal={userId:managerId,staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic-manager",email:"consent-manager@pino.invalid"};
  await access.assignRole(dev(),founder,{userId:managerId,roleId:managerRole,scopeType:"CENTER",scopeId:center});
  await service.setIntakeEnabled(dev(),founder,true);
  const affirmative={...makeSubmission(center,"consent-new@pino.invalid"),consentAccepted:true as const};
  const legacy=makeSubmission(center,"consent-legacy@pino.invalid");
  const row=(email:string)=>raw.prepare("SELECT id,version,pii_ciphertext FROM workforce_staff_registration_requests WHERE email_normalized=?").get(email);
  await assert.rejects(service.submitPublic(publicCtx(),{...affirmative,consentAccepted:false} as unknown as StaffRegistrationSubmissionInput),{httpStatus:400});
  assert.equal(row(affirmative.email),undefined);
  await assert.rejects(new StaffRegistrationService(db,pepper).submitPublic(publicCtx(),affirmative),{httpStatus:503});
  assert.equal(row(affirmative.email),undefined);
  await service.submitPublic(publicCtx(),affirmative);
  await service.submitPublic(publicCtx(),legacy);
  const a=row(affirmative.email),b=row(legacy.email);
  assert.equal(typeof a?.pii_ciphertext,"string");
  assert.equal(b?.pii_ciphertext,null);
  assert.equal((await decryptStaffRegistrationPii(String(a?.pii_ciphertext),key,String(a?.id))).consentAccepted,true);
  await service.submitPublic(publicCtx(),{...legacy,consentAccepted:true});
  await service.submitPublic(publicCtx(),affirmative);
  assert.deepEqual(row(legacy.email),b);assert.deepEqual(row(affirmative.email),a);
  assert.equal((await policy.list(manager,center)).length,2);
  const evidence=new StaffPrivateDataService(db,access,key,undefined);
  for(const [record,expected] of [[a,true],[b,null]] as const){
   const requestId=parseCanonicalId<"workforce_staff_registration_request">(String(record?.id));
   const approved=await service.approve(dev(),manager,requestId,{idempotencyKey:"consent-approve-"+requestId,assignments:[{roleId:staffRole,scopeType:"CENTER",scopeId:center}],pinoriaIdentity:{mode:"CREATE_STAFF_ONLY_PERSON"},centerReview:{centerId:center,expectedVersion:1}});
   const dossier=await evidence.getApprovedRegistrationEvidence(dev(),manager,approved.staffMemberId,requestId,center);
   assert.equal(dossier.consentAccepted,expected);
   assert.equal(dossier.registrationVersion,2);
   assert.equal(raw.prepare("SELECT pii_ciphertext FROM workforce_staff_registration_requests WHERE id=?").get(requestId)?.pii_ciphertext,record?.pii_ciphertext);
  }
  assert.equal(raw.prepare("PRAGMA foreign_key_check").all().length,0);
 }finally{raw.close();}
});