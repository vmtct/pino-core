import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { createRequestContext } from "../src/app/request-context";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { encryptStaffRegistrationPii } from "../src/app/staff-registration-pii";
import { StaffCurrentBankService } from "../src/app/staff-current-bank-service";
import { dispatchStaffOnboardingTransport } from "../src/transport/bo/staff-onboarding-transport";
import type { BoAccessRequest } from "../src/transport/bo/bo-transport";
class Statement {
  constructor(readonly raw: DatabaseSync,readonly query:string,readonly params:SQLInputValue[]=[]) {}
  bind(...params:SQLInputValue[]){return new Statement(this.raw,this.query,params)}
  first<T>(column?:string):Promise<T|null>{const row=this.raw.prepare(this.query).get(...this.params);return Promise.resolve((row?(column?row[column]:row):null) as T|null)}
  all<T>(){return Promise.resolve({results:this.raw.prepare(this.query).all(...this.params) as T[],success:true,meta:{changes:0}})}
  run(){return Promise.resolve({results:[],success:true,meta:{changes:Number(this.raw.prepare(this.query).run(...this.params).changes)}})}
}
const secret="synthetic-current-bank-service-key-never-used-live";
const profile={bankName:"Synthetic bank",bankAccountNumber:"0000000008",bankAccountHolder:"SYNTHETIC ORIGINAL",bankBranch:null};
const ctx=()=>createRequestContext("development");
async function fixture(){
  const raw=new DatabaseSync(":memory:");raw.exec("PRAGMA foreign_keys=ON");
  try{
    const migrations=new URL("../migrations/",import.meta.url);
    for(const f of readdirSync(migrations).filter(f=>f.endsWith(".sql")).sort()){
      raw.exec("BEGIN");raw.exec(readFileSync(new URL(f,migrations),"utf8"));raw.exec("COMMIT");
    }
    raw.exec(readFileSync(new URL("./pap2537-current-bank-schema.draft.sql",import.meta.url),"utf8"));
    const db={prepare:(q:string)=>new Statement(raw,q),batch:async(items:Statement[])=>{
      raw.exec("BEGIN");try{const result=[];for(const s of items)result.push(await s.run());raw.exec("COMMIT");return result}catch(e){raw.exec("ROLLBACK");throw e}
    }} as unknown as D1Database;
    const boot=await ensureFounderBootstrap(db,ctx(),"bank-fixture-founder@pino.invalid");
    await ensurePermissionRegistry(db,ctx());const access=new AccessService(db);
    const founder:AccessPrincipal={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic-founder",email:boot.normalizedEmail};
    const center=createCanonicalId<"center">(),otherCenter=createCanonicalId<"center">(),staff=createCanonicalId<"staff_member">(),targetUser=createCanonicalId<"access_user">(),user=createCanonicalId<"access_user">(),readerUser=createCanonicalId<"access_user">(),membership=createCanonicalId<"staff_center_membership">();
    const at="2026-12-02T00:00:00Z";
    for(const c of [center,otherCenter])raw.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").run(c,c,"Synthetic Center",at,at);
    raw.prepare("INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)").run(staff,"Synthetic Staff","bank-staff@pino.invalid",at,at);
    for(const [u,s] of [[targetUser,staff],[user,null],[readerUser,null]] as const)raw.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").run(u,s,at,at);
    raw.prepare("INSERT INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,?,'ACTIVE','AUTHORIZED_ASSIGNMENT',?,?,?,?,?)").run(membership,staff,center,"synthetic-bank-"+membership,at,founder.userId,at,founder.userId);
    const role=await access.createRole(ctx(),founder,{roleKey:"bank-editor",displayName:"Synthetic bank editor",permissionKeys:["team.bo.access","staff.record.view","staff.record.update"]});
    const readRole=await access.createRole(ctx(),founder,{roleKey:"bank-reader",displayName:"Synthetic bank reader",permissionKeys:["team.bo.access","staff.record.view"]});
    await access.assignRole(ctx(),founder,{userId:user,roleId:role,scopeType:"CENTER",scopeId:center});
    await access.assignRole(ctx(),founder,{userId:readerUser,roleId:readRole,scopeType:"CENTER",scopeId:center});
    const principal:AccessPrincipal={userId:user,staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic-bank-editor",email:"bank-editor@pino.invalid"};
    const reader:AccessPrincipal={...principal,userId:readerUser,email:"bank-reader@pino.invalid"};
    const registration=async()=>{
      const id=createCanonicalId<"workforce_staff_registration_request">();
      const cipher=await encryptStaffRegistrationPii({dateOfBirth:null,currentAddress:null,governmentIdNumber:null,...profile},secret,id);
      raw.prepare("INSERT INTO workforce_staff_registration_requests(id,status,display_label,email_normalized,mobile,pii_ciphertext,pii_key_version,government_id_last4,bank_account_last4,pending_email_key,submitted_at,reviewed_at,reviewed_by_user_id,approved_staff_member_id,approved_access_user_id,rejection_reason,version,selected_center_id) VALUES(?,'APPROVED',?,?,?,?,1,NULL,?,NULL,?,?,?,?,?,NULL,2,?)")
        .run(id,"Synthetic original","bank-"+id.slice(-8)+"@pino.invalid",null,cipher,"0008",at,at,founder.userId,staff,targetUser,center);
      return {id,cipher};
    };
    const original=await registration();
    const command=(field:string,value:unknown,version=0)=>({field,value,sourceRegistrationId:original.id,expectedSourceRegistrationVersion:2,expectedProfileVersion:version});
    const count=()=>raw.prepare("SELECT COUNT(*) n FROM workforce_staff_bank_profile_versions WHERE staff_member_id=?").get(staff)?.n;
    const audits=()=>raw.prepare("SELECT payload_json FROM audit_events WHERE action='WORKFORCE_STAFF_CURRENT_BANK_CORRECTED' AND subject_id=?").all(staff);
    return {raw,db,access,founder,center,otherCenter,staff,membership,role,targetUser,principal,reader,original,registration,command,count,audits,service:new StaffCurrentBankService(db,access,secret)};
  }catch(e){raw.close();throw e}
}
void test("PAP-2537 local migrated bank service: ordinary scoped read, CAS append, immutable registration, clear and negatives",async()=>{
  const f=await fixture();
  try{
    const orig=f.raw.prepare("SELECT * FROM workforce_staff_registration_requests WHERE id=?").get(f.original.id);
    const users=f.raw.prepare("SELECT * FROM access_users ORDER BY id").all();
    const baseline=await f.service.get(ctx(),f.reader,f.staff,f.center);
    assert.equal(baseline.profileVersion,0);assert.deepEqual(baseline.profile,profile);assert.equal(f.count(),0);
    const first=f.command("bankBranch"," Synthetic branch ");
    await assert.rejects(f.service.update(ctx(),f.reader,f.staff,f.center,first),{httpStatus:403});
    await assert.rejects(f.service.get(ctx(),f.principal,f.staff,f.otherCenter),{httpStatus:403});
    await assert.rejects(f.service.update(ctx(),{...f.principal,externalProvider:"support"},f.staff,f.center,first),{httpStatus:403});
    await assert.rejects(f.service.update(createRequestContext("production"),f.principal,f.staff,f.center,first),{httpStatus:404});
    await assert.rejects(f.service.update(ctx(),f.principal,f.staff,f.center,{...first,password:"synthetic"}),{httpStatus:400});
    assert.equal(f.count(),0);
    assert.deepEqual(await f.service.update(ctx(),f.principal,f.staff,f.center,first),{staffMemberId:f.staff,selectedCenterId:f.center,sourceRegistrationId:f.original.id,sourceRegistrationVersion:2,profileVersion:1,field:"bankBranch",changed:true});
    assert.deepEqual((await f.service.get(ctx(),f.reader,f.staff,f.center)).profile,{...profile,bankBranch:"Synthetic branch"});
    assert.equal((await f.service.update(ctx(),f.principal,f.staff,f.center,f.command("bankBranch","Synthetic branch",1))).changed,false);
    await assert.rejects(f.service.update(ctx(),f.principal,f.staff,f.center,first),{httpStatus:409});
    assert.equal((await f.service.update(ctx(),f.principal,f.staff,f.center,f.command("bankAccountNumber",null,1))).profileVersion,2);
    assert.equal((await f.service.get(ctx(),f.reader,f.staff,f.center)).profile?.bankAccountNumber,null);
    assert.equal(f.count(),2);assert.equal(f.audits().length,2);
    assert.doesNotMatch(JSON.stringify(f.audits()),/0000000008|SYNTHETIC ORIGINAL|Synthetic branch/);
    assert.deepEqual(f.raw.prepare("SELECT * FROM workforce_staff_registration_requests WHERE id=?").get(f.original.id),orig);
    assert.deepEqual(f.raw.prepare("SELECT * FROM access_users ORDER BY id").all(),users);
  }finally{f.raw.close()}
});
void test("PAP-2537 local commit-time membership race aborts append and audit",async()=>{
  const f=await fixture();
  try{
    let calls=0;
    const wrapped={validatePrincipal:f.access.validatePrincipal.bind(f.access),authorizeSurface:f.access.authorizeSurface.bind(f.access),
      async authorize(p:AccessPrincipal,key:string,resource:Parameters<AccessService["authorize"]>[2]){
        await f.access.authorize(p,key,resource);
        if(key==="staff.record.update"&&++calls===5){ const at="2026-12-03T01:00:00Z"; f.raw.prepare("UPDATE workforce_staff_center_memberships SET status='ENDED',version=version+1,updated_at=?,updated_by_user_id=?,ended_at=?,ended_by_user_id=? WHERE id=?").run(at,f.founder.userId,at,f.founder.userId,f.membership); }
      }};
    await assert.rejects(new StaffCurrentBankService(f.db,wrapped,secret).update(ctx(),f.principal,f.staff,f.center,f.command("bankBranch","Synthetic race")),{httpStatus:409});
    assert.equal(f.count(),0);assert.equal(f.audits().length,0);
  }finally{f.raw.close()}
});
void test("PAP-2537 local ambiguous approved source never guesses or creates a current bank profile",async()=>{
  const f=await fixture();
  try{
    await f.registration();
    const read=await f.service.get(ctx(),f.reader,f.staff,f.center);
    assert.equal(read.status,"AMBIGUOUS");assert.equal(read.profile,null);assert.equal(read.sourceRegistrationId,null);
    await assert.rejects(f.service.update(ctx(),f.principal,f.staff,f.center,f.command("bankBranch","Synthetic")),{httpStatus:409});
    assert.equal(f.count(),0);assert.equal(f.audits().length,0);
  }finally{f.raw.close()}
});


void test("PAP-2537 mounted BO bank route is Center-bound, exact-field CAS, metadata receipt only",async()=>{
  const f=await fixture();
  try{
    const env={DB:f.db,STAFF_PASSWORD_PEPPER:"synthetic-local-staff-pepper-only",STAFF_REGISTRATION_PII_KEY:secret} as Env;
    const root="workforce/staff-records/"+f.staff, resource={centerId:f.center};
    const get={method:"GET",path:root+"/current-bank-profile",resource};
    const post={method:"POST",path:root+"/current-bank-correction",resource,body:f.command("bankBranch","Synthetic mounted branch")};
    const original=f.raw.prepare("SELECT * FROM workforce_staff_registration_requests WHERE id=?").get(f.original.id);
    for(const bad of [{...get,method:"POST"},{...get,resource:undefined},{...get,body:{}},{...get,idempotencyKey:"extra"},
      {...post,method:"GET"},{...post,resource:{centerId:f.center,pathId:f.center}},{...post,idempotencyKey:"extra"},
      {...post,body:{...post.body,unrelated:"extra"}}]){
      await assert.rejects(dispatchStaffOnboardingTransport(env,ctx(),f.principal,bad as BoAccessRequest),{httpStatus:400});
    }
    assert.equal(f.count(),0);assert.equal(f.audits().length,0);
    await assert.rejects(dispatchStaffOnboardingTransport(env,ctx(),f.principal,{...get,resource:{centerId:f.otherCenter}}),{httpStatus:403});
    await assert.rejects(dispatchStaffOnboardingTransport(env,ctx(),f.reader,post),{httpStatus:403});
    await assert.rejects(dispatchStaffOnboardingTransport(env,createRequestContext("production"),f.principal,get),{httpStatus:404});
    const before=await dispatchStaffOnboardingTransport(env,ctx(),f.reader,get);
    assert.deepEqual(before,{status:200,body:{data:{staffMemberId:f.staff,selectedCenterId:f.center,sourceRegistrationId:f.original.id,
      sourceRegistrationVersion:2,status:"AVAILABLE",profileVersion:0,profile}}});
    const correction=await dispatchStaffOnboardingTransport(env,ctx(),f.principal,post);
    assert.deepEqual(correction,{status:200,body:{data:{staffMemberId:f.staff,selectedCenterId:f.center,
      sourceRegistrationId:f.original.id,sourceRegistrationVersion:2,profileVersion:1,field:"bankBranch",changed:true}}});
    const after=await dispatchStaffOnboardingTransport(env,ctx(),f.reader,get);
    assert.deepEqual(after,{status:200,body:{data:{staffMemberId:f.staff,selectedCenterId:f.center,sourceRegistrationId:f.original.id,
      sourceRegistrationVersion:2,status:"AVAILABLE",profileVersion:1,profile:{...profile,bankBranch:"Synthetic mounted branch"}}}});
    await assert.rejects(dispatchStaffOnboardingTransport(env,ctx(),f.principal,post),{httpStatus:409});
    assert.equal(f.count(),1);assert.equal(f.audits().length,1);
    assert.deepEqual(f.raw.prepare("SELECT * FROM workforce_staff_registration_requests WHERE id=?").get(f.original.id),original);
    assert.doesNotMatch(JSON.stringify(correction),/Synthetic mounted branch|0000000008/);
  }finally{f.raw.close()}
});

void test("PAP-2537 legacy private read never presents superseded original bank as current, retains separate grant",async()=>{
  const f=await fixture();
  try{
    const env={DB:f.db,STAFF_PASSWORD_PEPPER:"synthetic-local-staff-pepper-only",STAFF_REGISTRATION_PII_KEY:secret} as Env;
    const path="workforce/staff-records/"+f.staff+"/private";
    const scoped={method:"GET",path,body:{centerId:f.center}};
    // Ordinary read/update is insufficient for this legacy protected route; the native bank route remains ordinary.
    await assert.rejects(dispatchStaffOnboardingTransport(env,ctx(),f.principal,scoped),{httpStatus:403});
    const role=await f.access.createRole(ctx(),f.founder,{roleKey:"synthetic-bank-legacy-reader",displayName:"Synthetic legacy read",permissionKeys:["staff.record.private.view"]});
    await f.access.assignRole(ctx(),f.founder,{userId:f.principal.userId,roleId:role,scopeType:"CENTER",scopeId:f.center});
    await f.access.assignRole(ctx(),f.founder,{userId:f.targetUser,roleId:f.role,scopeType:"CENTER",scopeId:f.center});
    const original=await dispatchStaffOnboardingTransport(env,ctx(),f.principal,scoped);
    const bank=(data:unknown)=>(data as {bank:{name:string|null;accountNumber:string|null;accountHolder:string|null;branch:string|null}|null}).bank;
    assert.deepEqual(bank(original?.body.data),{name:profile.bankName,accountNumber:profile.bankAccountNumber,accountHolder:profile.bankAccountHolder,branch:null});
    await f.service.update(ctx(),f.principal,f.staff,f.center,f.command("bankBranch","Current synthetic branch"));
    const actual=await dispatchStaffOnboardingTransport(env,ctx(),f.principal,scoped);
    assert.deepEqual(bank(actual?.body.data),{name:profile.bankName,accountNumber:profile.bankAccountNumber,accountHolder:profile.bankAccountHolder,branch:"Current synthetic branch"});
    await f.service.update(ctx(),f.principal,f.staff,f.center,f.command("bankAccountNumber",null,1));
    const cleared=await dispatchStaffOnboardingTransport(env,ctx(),f.principal,scoped);
    assert.equal(bank(cleared?.body.data)?.accountNumber,null);
    await assert.rejects(dispatchStaffOnboardingTransport(env,ctx(),f.founder,{method:"GET",path}),{httpStatus:409});
    assert.equal(f.count(),2);assert.equal(f.audits().length,2);
    assert.equal(f.raw.prepare("SELECT pii_ciphertext FROM workforce_staff_registration_requests WHERE id=?").get(f.original.id)?.pii_ciphertext,f.original.cipher);
  }finally{f.raw.close();}
});
