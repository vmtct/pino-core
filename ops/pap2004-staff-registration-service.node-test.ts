import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { StaffRegistrationService } from "../src/app/staff-registration-service";
import { StaffPrivateDataService } from "../src/app/staff-private-data-service";
import { decryptStaffRegistrationPii, encryptStaffRegistrationPii } from "../src/app/staff-registration-pii";
import { StaffRegistrationCenterPolicy, PA_REGISTRATION_PERMISSION_KEYS } from "../src/app/staff-registration-selected-center-policy";
import { StaffCenterDirectoryReadService } from "../src/app/staff-center-directory-read-service";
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

  let beforeBatch: (()=>void)|undefined;
  const db={prepare:(q:string)=>new Statement(raw,q),batch:async (items:Statement[])=>{
    const hook=beforeBatch; beforeBatch=undefined; hook?.();
    raw.exec("BEGIN");try{const results=[];for(const s of items)results.push(await s.run());raw.exec("COMMIT");return results}catch(e){raw.exec("ROLLBACK");throw e}
  }} as unknown as D1Database;
  return {raw,db,injectBeforeNextBatch:(hook:()=>void)=>{beforeBatch=hook}};
}
const localPiiKey="synthetic-only-local-registration-pii-key-32-chars";
const dev=()=>createRequestContext("development");
const publicCtx=()=>asPublicAnonymousRequestContext(dev());
const makeSubmission=(selectedCenterId:string|undefined,email:string):StaffRegistrationSubmissionInput=>({
  ...(selectedCenterId===undefined?{}:{selectedCenterId}),displayLabel:"Local QA Applicant",email,password:"Local-Only-Test-Password-1!",
  mobile:null,dateOfBirth:null,currentAddress:null,governmentIdNumber:null,bankName:null,bankAccountNumber:null,bankAccountHolder:null,bankBranch:null,governmentIdFront:null,governmentIdBack:null
});
for (const target of ["Staff","PA"] as const) void test("actual local service: explicit Center intake, minimal scoped queue, real guarded review and replay: "+target,async()=>{
  const {raw,db,injectBeforeNextBatch}=inMemory();
  try{
    const at=new Date().toISOString(),a=createCanonicalId<"center">(),b=createCanonicalId<"center">(),inactive=createCanonicalId<"center">();
    for(const [cid,key,status] of [[a,"test-a","active"],[b,"test-b","active"],[inactive,"test-inactive","inactive"]]){
      raw.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh',?,?,?)").run(cid!,key!,key!,status!,at,at);
    }
    const boot=await ensureFounderBootstrap(db,dev(),"founder-local-only@pino.invalid");
    const founder:AccessPrincipal={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-founder",email:boot.normalizedEmail};
    const access=new AccessService(db),service=new StaffRegistrationService(db,"local-only-test-password-pepper-at-least-32-chars",localPiiKey);
    const policy=new StaffRegistrationCenterPolicy(db,access);
    const managerRole=await access.createRole(dev(),founder,{roleKey:"local-manager-review",displayName:"Local Manager",permissionKeys:["team.bo.access","staff.registration.view","staff.registration.review","staff.record.view"]});
    const staffRole=await access.createRole(dev(),founder,{roleKey:target==="PA"?"pa-staff":"local-staff-review",displayName:"Local "+target,permissionKeys:target==="PA"?[...PA_REGISTRATION_PERMISSION_KEYS]:["staff.schedule.view_self","session.roster.view","session.evidence.submit","delivery.class_opening.confirm_self"]});
    const managerId=createCanonicalId<"access_user">();
    raw.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").run(managerId,at,at);
    const manager:AccessPrincipal={userId:managerId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-manager",email:"manager-local-only@pino.invalid"};
    await access.assignRole(dev(),founder,{userId:managerId,roleId:managerRole,scopeType:"CENTER",scopeId:a});
    await service.setIntakeEnabled(dev(),founder,true);
    assert.deepEqual((await service.listPublicRegistrationCenters()).map(x=>x.id),[a,b]);
    await assert.rejects(service.submitPublic(publicCtx(),makeSubmission(undefined,"missing@pino.invalid")));
    await assert.rejects(service.submitPublic(publicCtx(),makeSubmission(inactive,"inactive@pino.invalid")));
    assert.equal(raw.prepare("SELECT count(*) n FROM workforce_staff_registration_requests").get()?.n,0);
    for(const gender of ["OTHER","male","",0,false,{},["MALE"]]) await assert.rejects(service.submitPublic(publicCtx(),{...makeSubmission(a,"invalid-gender@pino.invalid"),gender} as unknown as StaffRegistrationSubmissionInput));
    await service.submitPublic(publicCtx(),{...makeSubmission(a,"applicant-a@pino.invalid"),gender:"MALE"});
    await service.submitPublic(publicCtx(),{...makeSubmission(b,"applicant-b@pino.invalid"),gender:"FEMALE"});
    // Duplicate email retains existing route, with no cross-Center disclosure or reroute.
    await service.submitPublic(publicCtx(),{...makeSubmission(b,"applicant-a@pino.invalid"),gender:"FEMALE"});
    const legacy=createCanonicalId<"workforce_staff_registration_request">();
    raw.prepare("INSERT INTO workforce_staff_registration_requests(id,status,display_label,email_normalized,pending_email_key,submitted_at) VALUES(?,'PENDING','Legacy',?, ?,?)").run(legacy,"legacy@pino.invalid","legacy@pino.invalid",at);
    assert.deepEqual(await policy.listEligibleRoles(manager,a),[{id:staffRole,displayName:"Local "+target}]);
    await assert.rejects(policy.listEligibleRoles(manager,b));
    const own=await policy.list(manager,a);
    assert.equal(own.length,1);assert.deepEqual(Object.keys(own[0]!).sort(),["centerId","displayLabel","id","submittedAt","version"]);
    const requestId=parseCanonicalId<"workforce_staff_registration_request">(own[0]!.id);
    const other=raw.prepare("SELECT id,pii_ciphertext FROM workforce_staff_registration_requests WHERE selected_center_id=?").get(b);
    const originalCipher=String(raw.prepare("SELECT pii_ciphertext FROM workforce_staff_registration_requests WHERE id=?").get(requestId)?.pii_ciphertext);
    assert.equal((await decryptStaffRegistrationPii(originalCipher,localPiiKey,requestId)).gender,"MALE");
    assert.equal((await decryptStaffRegistrationPii(String(other?.pii_ciphertext),localPiiKey,String(other?.id))).gender,"FEMALE");
    await assert.rejects(decryptStaffRegistrationPii(originalCipher,localPiiKey,String(other?.id)));
    await assert.rejects(policy.list(manager,b));
    await assert.rejects(service.listPending(manager));
    await assert.rejects(service.reject(dev(),manager,legacy,{idempotencyKey:"legacy-denied-test",reason:"QA",centerReview:{centerId:a,expectedVersion:1}}));
    await assert.rejects(service.reject(dev(),manager,parseCanonicalId<"workforce_staff_registration_request">(String(other?.id)),{idempotencyKey:"foreign-denied-test",reason:"QA",centerReview:{centerId:a,expectedVersion:1}}));
    await assert.rejects(service.reject(dev(),manager,requestId,{idempotencyKey:"stale-denied-test",reason:"QA",centerReview:{centerId:a,expectedVersion:2}}));
    const approval={idempotencyKey:"local-approve-"+requestId,assignments:[{roleId:staffRole,scopeType:"CENTER" as const,scopeId:a}],pinoriaIdentity:{mode:"CREATE_STAFF_ONLY_PERSON" as const},centerReview:{centerId:a,expectedVersion:1}};
    await assert.rejects(service.approve(dev(),manager,requestId,{...approval,assignments:[{...approval.assignments[0]!,scopeType:"GLOBAL",scopeId:null}]}));
    await assert.rejects(service.approve(dev(),manager,requestId,{...approval,assignments:[{...approval.assignments[0]!,roleId:managerRole}]}));
    // Force an affiliation persistence failure in this isolated in-memory DB: all provisioning must roll back.
    const count=(table:string)=>raw.prepare("SELECT count(*) n FROM "+table).get()?.n;
    const tables=["workforce_staff_members","persons","access_users","access_role_assignments","workforce_staff_center_memberships","audit_events"];
    const before=tables.map(count);
    // Exact immutable evidence guard: a simulated competing local writer must roll back provisioning.
    const originalProfile=await decryptStaffRegistrationPii(originalCipher,localPiiKey,requestId);
    const changedCipher=await encryptStaffRegistrationPii({...originalProfile,gender:"FEMALE"},localPiiKey,requestId);
    const missingKey=new StaffRegistrationService(db,"local-only-test-password-pepper-at-least-32-chars");
    await assert.rejects(missingKey.approve(dev(),manager,requestId,approval));
    assert.deepEqual(tables.map(count),before);
    injectBeforeNextBatch(()=>{raw.prepare("UPDATE workforce_staff_registration_requests SET pii_ciphertext=? WHERE id=?").run(changedCipher,requestId)});
    await assert.rejects(service.approve(dev(),manager,requestId,approval));
    assert.deepEqual(tables.map(count),before);
    assert.equal(raw.prepare("SELECT status FROM workforce_staff_registration_requests WHERE id=?").get(requestId)?.status,"PENDING");
    // Restore test fixture only; no external database used.
    raw.prepare("UPDATE workforce_staff_registration_requests SET pii_ciphertext=? WHERE id=?").run(originalCipher,requestId);
    raw.exec("CREATE TRIGGER local_affiliation_failure BEFORE INSERT ON workforce_staff_center_memberships BEGIN SELECT RAISE(ABORT, 'LOCAL_AFFILIATION_FAILURE'); END;");
    await assert.rejects(service.approve(dev(),manager,requestId,approval));
    assert.deepEqual(tables.map(count),before);
    assert.equal(raw.prepare("SELECT status FROM workforce_staff_registration_requests WHERE id=?").get(requestId)?.status,"PENDING");
    raw.exec("DROP TRIGGER local_affiliation_failure");
    const approved=await service.approve(dev(),manager,requestId,approval);
    assert.equal(approved.status,"APPROVED");
    const grants=raw.prepare("SELECT a.role_id,a.scope_type,a.scope_id,a.status FROM access_role_assignments a JOIN access_users u ON u.id=a.user_id WHERE u.staff_member_id=?").all(approved.staffMemberId);
    assert.deepEqual(grants.map(row=>({...row})),[{role_id:staffRole,scope_type:"CENTER",scope_id:a,status:"active"}]);
    assert.deepEqual(await service.approve(dev(),manager,requestId,approval),approved);
    const person=raw.prepare("SELECT p.gender FROM persons p JOIN person_staff_member_links l ON l.person_id=p.id WHERE l.staff_member_id=?").get(approved.staffMemberId);
    assert.equal(person?.gender,"MALE");
    assert.equal(raw.prepare("SELECT pii_ciphertext FROM workforce_staff_registration_requests WHERE id=?").get(requestId)?.pii_ciphertext,originalCipher);
    const evidence=await new StaffPrivateDataService(db,access,localPiiKey,undefined).getApprovedRegistrationEvidence(dev(),manager,approved.staffMemberId,requestId,a);
    assert.equal(evidence.original.gender,"MALE"); assert.equal(evidence.documentMetadataAuthorized,false); assert.deepEqual(evidence.documents,[]);
    const grant=raw.prepare("SELECT scope_type,scope_id,role_id FROM access_role_assignments WHERE user_id=?").get(approved.userId);
    assert.equal(grant?.scope_type,"CENTER");assert.equal(grant?.scope_id,a);assert.equal(grant?.role_id,staffRole);
    const persisted=raw.prepare("SELECT status,selected_center_id,version,reviewed_by_user_id FROM workforce_staff_registration_requests WHERE id=?").get(requestId);
    assert.equal(persisted?.status,"APPROVED");assert.equal(persisted?.selected_center_id,a);assert.equal(persisted?.version,2);assert.equal(persisted?.reviewed_by_user_id,managerId);
    // PAP-2444: newly approved Staff must have its explicit canonical Workforce affiliation; no legacy backfill.
    const affiliation=raw.prepare("SELECT count(*) n FROM workforce_staff_center_memberships WHERE staff_member_id=? AND center_id=? AND status=\x27ACTIVE\x27").get(approved.staffMemberId,a);
    assert.equal(affiliation?.n,1,"PAP-2444 approved Staff must have exactly one current selected-Center affiliation");
    const membership=raw.prepare("SELECT id,source,source_reference,created_by_user_id,updated_by_user_id,version FROM workforce_staff_center_memberships WHERE staff_member_id=? AND center_id=?").get(approved.staffMemberId,a);
    assert.equal(membership?.source,"AUTHORIZED_ASSIGNMENT");assert.equal(membership?.source_reference,requestId);
    assert.equal(membership?.created_by_user_id,managerId);assert.equal(membership?.updated_by_user_id,managerId);assert.equal(membership?.version,1);
    assert.equal(raw.prepare("SELECT count(*) n FROM workforce_staff_center_memberships WHERE staff_member_id=?").get(approved.staffMemberId)?.n,1);
    const directory=new StaffCenterDirectoryReadService(db,access);
    assert.deepEqual((await directory.list(manager,a)).map(x=>x.id),[approved.staffMemberId]);
    await assert.rejects(directory.list(manager,b));
    assert.equal(raw.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='WORKFORCE_STAFF_REGISTRATION_APPROVED'").get(requestId)?.n,1);
    const audit=raw.prepare("SELECT payload_json FROM audit_events WHERE subject_id=? AND action='WORKFORCE_STAFF_REGISTRATION_APPROVED'").get(requestId);
    const auditPayload=JSON.parse(String(audit?.payload_json)) as {centerId:string;centerMembershipId:string};
    assert.equal(auditPayload.centerId,a);assert.equal(auditPayload.centerMembershipId,membership?.id);
    // PAP-2444 regression: explicit selected Center remains authoritative for Founder approval.
    // All records here are isolated in-memory SQLite fixtures, no live data or network.
    const founderRequestId=parseCanonicalId<"workforce_staff_registration_request">(String(other?.id));
    const founderApproval={idempotencyKey:"local-founder-affiliation-"+founderRequestId,assignments:[{roleId:staffRole,scopeType:"CENTER" as const,scopeId:b}],pinoriaIdentity:{mode:"CREATE_STAFF_ONLY_PERSON" as const}};
    const founderBefore=tables.map(count);
    injectBeforeNextBatch(()=>{raw.prepare("UPDATE workforce_staff_registration_requests SET selected_center_id=? WHERE id=?").run(a,founderRequestId)});
    await assert.rejects(service.approve(dev(),founder,founderRequestId,founderApproval));
    assert.deepEqual(tables.map(count),founderBefore);
    assert.equal(raw.prepare("SELECT status FROM workforce_staff_registration_requests WHERE id=?").get(founderRequestId)?.status,"PENDING");
    raw.prepare("UPDATE workforce_staff_registration_requests SET selected_center_id=? WHERE id=?").run(b,founderRequestId);
    injectBeforeNextBatch(()=>{raw.prepare("UPDATE centers SET status='inactive' WHERE id=?").run(b)});
    await assert.rejects(service.approve(dev(),founder,founderRequestId,founderApproval));
    assert.deepEqual(tables.map(count),founderBefore);
    raw.prepare("UPDATE centers SET status='active' WHERE id=?").run(b);
    const founderApproved=await service.approve(dev(),founder,founderRequestId,founderApproval);
    assert.equal(founderApproved.status,"APPROVED");
    const founderMembership=raw.prepare("SELECT count(*) n FROM workforce_staff_center_memberships WHERE staff_member_id=? AND center_id=? AND status='ACTIVE'").get(founderApproved.staffMemberId,b);
    assert.equal(founderMembership?.n,1,"PAP-2444 Founder selected-Center approval must persist one explicit Workforce affiliation");
    assert.deepEqual(await service.approve(dev(),founder,founderRequestId,founderApproval),founderApproved);
    const founderRow=raw.prepare("SELECT id,source,source_reference,created_by_user_id,version FROM workforce_staff_center_memberships WHERE staff_member_id=? AND center_id=?").get(founderApproved.staffMemberId,b);
    assert.equal(founderRow?.source,"AUTHORIZED_ASSIGNMENT");assert.equal(founderRow?.source_reference,founderRequestId);assert.equal(founderRow?.created_by_user_id,founder.userId);assert.equal(founderRow?.version,1);
    assert.equal(raw.prepare("SELECT count(*) n FROM workforce_staff_center_memberships WHERE staff_member_id=?").get(founderApproved.staffMemberId)?.n,1);
    const founderAudit=raw.prepare("SELECT payload_json FROM audit_events WHERE subject_id=? AND action='WORKFORCE_STAFF_REGISTRATION_APPROVED'").get(founderRequestId);
    const founderAuditPayload=JSON.parse(String(founderAudit?.payload_json)) as {centerId:string;centerMembershipId:string};
    assert.equal(founderAuditPayload.centerId,b);assert.equal(founderAuditPayload.centerMembershipId,founderRow?.id);
    await service.submitPublic(publicCtx(),makeSubmission(a,"reject-local@pino.invalid"));
    const rejectId=parseCanonicalId<"workforce_staff_registration_request">((await policy.list(manager,a))[0]!.id);
    const rejection={idempotencyKey:"local-reject-"+rejectId,reason:"QA no longer requires",centerReview:{centerId:a,expectedVersion:1}};
    assert.equal((await service.reject(dev(),manager,rejectId,rejection)).status,"REJECTED");
    assert.deepEqual(await service.reject(dev(),manager,rejectId,rejection),{registrationRequestId:rejectId,status:"REJECTED"});
    raw.prepare("UPDATE access_role_assignments SET effective_until=? WHERE user_id=? AND role_id=?").run(new Date().toISOString(),managerId,managerRole);
    await assert.rejects(service.approve(dev(),manager,requestId,approval));
    assert.equal(raw.prepare("PRAGMA foreign_key_check").all().length,0);
  }finally{raw.close()}
});

void test("PAP-2488 original registration gender envelope accepts legacy null and rejects malformed values",async()=>{
  const id=createCanonicalId<"workforce_staff_registration_request">();
  const base={dateOfBirth:null,currentAddress:null,governmentIdNumber:null,bankName:null,bankAccountNumber:null,bankAccountHolder:null,bankBranch:null};
  const legacy=await encryptStaffRegistrationPii(base,localPiiKey,id);
  assert.equal((await decryptStaffRegistrationPii(legacy,localPiiKey,id)).gender,undefined);
  for(const gender of ["MALE","FEMALE",null] as const){const cipher=await encryptStaffRegistrationPii({...base,gender},localPiiKey,id);assert.equal((await decryptStaffRegistrationPii(cipher,localPiiKey,id)).gender,gender);}
  const invalid=await encryptStaffRegistrationPii({...base,gender:"OTHER" as never},localPiiKey,id);
  await assert.rejects(decryptStaffRegistrationPii(invalid,localPiiKey,id));
});
