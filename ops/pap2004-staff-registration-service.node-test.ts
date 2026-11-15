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
  raw.exec(readFileSync(new URL("./pap2007-staff-registration-center.draft.sql",import.meta.url),"utf8"));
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
void test("actual local service: explicit Center intake, minimal scoped queue, real guarded review and replay",async()=>{
  const {raw,db}=inMemory();
  try{
    const at=new Date().toISOString(),a=createCanonicalId<"center">(),b=createCanonicalId<"center">(),inactive=createCanonicalId<"center">();
    for(const [cid,key,status] of [[a,"test-a","active"],[b,"test-b","active"],[inactive,"test-inactive","inactive"]]){
      raw.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh',?,?,?)").run(cid!,key!,key!,status!,at,at);
    }
    const boot=await ensureFounderBootstrap(db,dev(),"founder-local-only@pino.invalid");
    const founder:AccessPrincipal={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-founder",email:boot.normalizedEmail};
    const access=new AccessService(db),service=new StaffRegistrationService(db,"local-only-test-password-pepper-at-least-32-chars");
    const policy=new StaffRegistrationCenterPolicy(db,access);
    const managerRole=await access.createRole(dev(),founder,{roleKey:"local-manager-review",displayName:"Local Manager",permissionKeys:["team.bo.access","staff.registration.view","staff.registration.review"]});
    const staffRole=await access.createRole(dev(),founder,{roleKey:"local-staff-review",displayName:"Local Staff",permissionKeys:["staff.schedule.view_self","session.roster.view","session.evidence.submit","delivery.class_opening.confirm_self"]});
    const managerId=createCanonicalId<"access_user">();
    raw.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").run(managerId,at,at);
    const manager:AccessPrincipal={userId:managerId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-manager",email:"manager-local-only@pino.invalid"};
    await access.assignRole(dev(),founder,{userId:managerId,roleId:managerRole,scopeType:"CENTER",scopeId:a});
    await service.setIntakeEnabled(dev(),founder,true);
    assert.deepEqual((await service.listPublicRegistrationCenters()).map(x=>x.id),[a,b]);
    await assert.rejects(service.submitPublic(publicCtx(),makeSubmission(undefined,"missing@pino.invalid")));
    await assert.rejects(service.submitPublic(publicCtx(),makeSubmission(inactive,"inactive@pino.invalid")));
    assert.equal(raw.prepare("SELECT count(*) n FROM workforce_staff_registration_requests").get()?.n,0);
    await service.submitPublic(publicCtx(),makeSubmission(a,"applicant-a@pino.invalid"));
    await service.submitPublic(publicCtx(),makeSubmission(b,"applicant-b@pino.invalid"));
    // Duplicate email retains existing route, with no cross-Center disclosure or reroute.
    await service.submitPublic(publicCtx(),makeSubmission(b,"applicant-a@pino.invalid"));
    const legacy=createCanonicalId<"workforce_staff_registration_request">();
    raw.prepare("INSERT INTO workforce_staff_registration_requests(id,status,display_label,email_normalized,pending_email_key,submitted_at) VALUES(?,'PENDING','Legacy',?, ?,?)").run(legacy,"legacy@pino.invalid","legacy@pino.invalid",at);
    assert.deepEqual(await policy.listEligibleRoles(manager,a),[{id:staffRole,displayName:"Local Staff"}]);
    await assert.rejects(policy.listEligibleRoles(manager,b));
    const own=await policy.list(manager,a);
    assert.equal(own.length,1);assert.deepEqual(Object.keys(own[0]!).sort(),["centerId","displayLabel","id","submittedAt","version"]);
    const requestId=parseCanonicalId<"workforce_staff_registration_request">(own[0]!.id);
    const other=raw.prepare("SELECT id FROM workforce_staff_registration_requests WHERE selected_center_id=?").get(b);
    await assert.rejects(policy.list(manager,b));
    await assert.rejects(service.listPending(manager));
    await assert.rejects(service.reject(dev(),manager,legacy,{idempotencyKey:"legacy-denied-test",reason:"QA",centerReview:{centerId:a,expectedVersion:1}}));
    await assert.rejects(service.reject(dev(),manager,parseCanonicalId<"workforce_staff_registration_request">(String(other?.id)),{idempotencyKey:"foreign-denied-test",reason:"QA",centerReview:{centerId:a,expectedVersion:1}}));
    await assert.rejects(service.reject(dev(),manager,requestId,{idempotencyKey:"stale-denied-test",reason:"QA",centerReview:{centerId:a,expectedVersion:2}}));
    const approval={idempotencyKey:"local-approve-"+requestId,assignments:[{roleId:staffRole,scopeType:"CENTER" as const,scopeId:a}],pinoriaIdentity:{mode:"CREATE_STAFF_ONLY_PERSON" as const},centerReview:{centerId:a,expectedVersion:1}};
    await assert.rejects(service.approve(dev(),manager,requestId,{...approval,assignments:[{...approval.assignments[0]!,scopeType:"GLOBAL",scopeId:null}]}));
    await assert.rejects(service.approve(dev(),manager,requestId,{...approval,assignments:[{...approval.assignments[0]!,roleId:managerRole}]}));
    const approved=await service.approve(dev(),manager,requestId,approval);
    assert.equal(approved.status,"APPROVED");
    assert.deepEqual(await service.approve(dev(),manager,requestId,approval),approved);
    const grant=raw.prepare("SELECT scope_type,scope_id,role_id FROM access_role_assignments WHERE user_id=?").get(approved.userId);
    assert.equal(grant?.scope_type,"CENTER");assert.equal(grant?.scope_id,a);assert.equal(grant?.role_id,staffRole);
    const persisted=raw.prepare("SELECT status,selected_center_id,version,reviewed_by_user_id FROM workforce_staff_registration_requests WHERE id=?").get(requestId);
    assert.equal(persisted?.status,"APPROVED");assert.equal(persisted?.selected_center_id,a);assert.equal(persisted?.version,2);assert.equal(persisted?.reviewed_by_user_id,managerId);
    assert.equal(raw.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='WORKFORCE_STAFF_REGISTRATION_APPROVED'").get(requestId)?.n,1);
    const audit=raw.prepare("SELECT payload_json FROM audit_events WHERE subject_id=? AND action='WORKFORCE_STAFF_REGISTRATION_APPROVED'").get(requestId);
    assert.equal((JSON.parse(String(audit?.payload_json)) as {centerId:string}).centerId,a);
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
