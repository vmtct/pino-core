// PAP-2358 · WFM-STAFF. Local Workers D1 with canonical migrations including MIG-0204.
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ManualStaffRecordService } from "../src/app/manual-staff-record-service";
import { HoManualStaffDirectoryReadService } from "../src/app/ho-manual-staff-directory-read-service";
import { ManualStaffReceiptReadService } from "../src/app/manual-staff-receipt-read-service";
import { StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";
import { ensureStaffFoundationRole } from "../src/modules/access-control/application/staff-foundation-provisioning";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const context = () => createRequestContext("development");
const at = "2026-11-25T00:00:00.000Z";
let founder: AccessPrincipal;
let centerId: CanonicalId<"center">;
let sequence = 0;
function profile() {
  sequence++;
  return { name: "Synthetic Staff " + sequence, phone: "091234" + String(sequence).padStart(4, "0"),
    email: "manual-staff-" + sequence + "@example.invalid", centerId, gender: "Nữ", birthDate: "2000-02-29" };
}
const key = () => createCanonicalId();
const service = () => new ManualStaffRecordService(db);
async function counts() {
  return db.prepare(`SELECT
    (SELECT count(*) FROM workforce_staff_members) staff,
    (SELECT count(*) FROM persons) persons,
    (SELECT count(*) FROM person_staff_member_links) links,
    (SELECT count(*) FROM workforce_staff_center_memberships) memberships,
    (SELECT count(*) FROM workforce_manual_staff_creation_receipts) receipts,
    (SELECT count(*) FROM audit_events) audits,
    (SELECT count(*) FROM access_users) users,
    (SELECT count(*) FROM access_role_assignments) assignments,
    (SELECT count(*) FROM access_staff_password_credentials) credentials`).first<Record<string, number>>();
}

beforeAll(async () => {
  const boot = await ensureFounderBootstrap(db, context(), "manual-staff-founder@example.invalid");
  founder = { userId: boot.founderUserId, staffMemberId: null, externalProvider: "cloudflare_access", externalSubject: "synthetic-founder", email: "manual-staff-founder@example.invalid" };
  centerId = createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(centerId,centerId,"Synthetic Center",at,at).run();
});

describe("PAP-2358 actual local D1 record-only transaction", () => {
  it("creates canonical Person, Staff, Center membership and receipt without Access effects; retry is exact", async () => {
    const input = profile(), k = key(), before = await counts();
    const result = await service().execute(context(),founder,input,k);
    expect(result.accessState).toBe("NOT_PROVISIONED");
    const row = await db.prepare(`SELECT s.status,s.email,p.mobile,p.gender,p.birth_year,p.birth_month,p.birth_day,m.center_id,m.status membership_status
      FROM workforce_staff_members s JOIN person_staff_member_links l ON l.staff_member_id=s.id JOIN persons p ON p.id=l.person_id
      JOIN workforce_staff_center_memberships m ON m.staff_member_id=s.id WHERE s.id=? AND p.id=? AND m.id=?`)
      .bind(result.staffMemberId,result.personId,result.membershipId).first();
    expect(row).toMatchObject({status:"active",email:input.email,gender:"FEMALE",birth_year:2000,birth_month:2,birth_day:29,center_id:centerId,membership_status:"ACTIVE"});
    const after = await counts();
    expect(after).toMatchObject({staff:before!.staff!+1,persons:before!.persons!+1,links:before!.links!+1,memberships:before!.memberships!+1,receipts:before!.receipts!+1,
      users:before!.users,assignments:before!.assignments,credentials:before!.credentials});
    expect(await service().execute(context(),founder,input,k)).toEqual(result);
    await expect(service().execute(context(),founder,{...input,name:"Changed"},k)).rejects.toMatchObject({httpStatus:409});
    await expect(service().execute(context(),founder,input,key())).rejects.toMatchObject({httpStatus:409});
    expect(await counts()).toEqual(after);
  });

  it("links an explicitly selected canonical Person without rewriting demographics", async () => {
    const input = profile(), personId = createCanonicalId<"person">();
    await db.prepare("INSERT INTO persons(id,full_name,mobile,created_at,updated_at) VALUES(?,?,?,?,?)")
      .bind(personId,input.name,"+84"+input.phone.slice(1),at,at).run();
    const before = await db.prepare("SELECT * FROM persons WHERE id=?").bind(personId).first();
    const result = await service().execute(context(),founder,{...input,existingPersonId:personId},key());
    expect(result.personId).toBe(personId);
    expect(await db.prepare("SELECT * FROM persons WHERE id=?").bind(personId).first()).toEqual(before);
    await expect(service().execute(context(),founder,{...input,existingPersonId:personId},key())).rejects.toMatchObject({httpStatus:409});
  });

  it("rejects non-Founder, support principal and inactive Center with no writes", async () => {
    const userId = createCanonicalId<"access_user">();
    await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at).run();
    const input = profile(), before = await counts();
    await expect(service().execute(context(),{...founder,userId},input,key())).rejects.toMatchObject({httpStatus:403});
    await expect(service().execute(context(),{...founder,externalProvider:"support"},input,key())).rejects.toMatchObject({httpStatus:403});
    const inactive = createCanonicalId<"center">();
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','inactive',?,?)").bind(inactive,inactive,"Inactive Center",at,at).run();
    await expect(service().execute(context(),founder,{...input,centerId:inactive},key())).rejects.toMatchObject({httpStatus:403});
    expect(await counts()).toEqual(before);
  });

  it("rolls back all transaction rows on a final write failure", async () => {
    const before = await counts();
    const failing = new ManualStaffRecordService(db,{commit:statements=>db.batch([...statements,db.prepare("SELECT abs(-9223372036854775808)")])});
    await expect(failing.execute(context(),founder,profile(),key())).rejects.toMatchObject({httpStatus:409});
    expect(await counts()).toEqual(before);
  });

  it("commit-time CAS rejects Person changed after preflight", async () => {
    const input = profile(), personId = createCanonicalId<"person">();
    await db.prepare("INSERT INTO persons(id,full_name,mobile,created_at,updated_at) VALUES(?,?,?,?,?)")
      .bind(personId,input.name,"+84"+input.phone.slice(1),at,at).run();
    const before = await counts();
    const raced = new ManualStaffRecordService(db,{commit:async statements=>{
      await db.prepare("UPDATE persons SET version=version+1,updated_at=? WHERE id=?").bind(new Date().toISOString(),personId).run();
      return db.batch(statements);
    }});
    await expect(raced.execute(context(),founder,{...input,existingPersonId:personId},key())).rejects.toMatchObject({httpStatus:409});
    expect(await counts()).toEqual(before);
  });

  it("concurrent exact-key requests commit one aggregate", async () => {
    const input = profile(), k = key(), before = await counts();
    const [one,two] = await Promise.all([service().execute(context(),founder,input,k),service().execute(context(),founder,input,k)]);
    expect(one).toEqual(two);
    expect(await counts()).toMatchObject({staff:before!.staff!+1,persons:before!.persons!+1,receipts:before!.receipts!+1});
  });
});

describe("PAP-2358 optional account transaction with isolated canonical Staff foundation role",()=>{
  const pepper="synthetic-only-manual-staff-pepper-123456789";
  const password="synthetic-only-password-123";
  async function role(){
    const {roleId}=await ensureStaffFoundationRole(db,context());
    return {roleId,pepper};
  }
  it("creates one Center-scoped account and canonical password credential; exact replay creates nothing",async()=>{
    const policy=await role(),svc=new ManualStaffRecordService(db,undefined,policy),input={...profile(),login:{password}},k=key();
    const before=await counts(),result=await svc.execute(context(),founder,input,k);
    expect(result.accessState).toBe("PROVISIONED");
    const actual=await db.prepare(`SELECT u.staff_member_id,a.role_id,a.scope_type,a.scope_id,c.login_identifier,c.kdf
      FROM access_users u JOIN access_role_assignments a ON a.user_id=u.id JOIN access_staff_password_credentials c ON c.user_id=u.id WHERE u.id=? AND a.id=?`).bind(result.accessUserId,result.assignmentId).first();
    expect(actual).toMatchObject({staff_member_id:result.staffMemberId,role_id:policy.roleId,scope_type:"CENTER",scope_id:centerId,login_identifier:input.email,kdf:"PBKDF2_SHA256"});
    expect(await db.prepare("SELECT role_key,role_type,status FROM access_roles WHERE id=?").bind(policy.roleId).first()).toEqual({role_key:"staff",role_type:"system",status:"active"});
    const after=await counts();
    expect(after).toMatchObject({staff:before!.staff!+1,persons:before!.persons!+1,users:before!.users!+1,assignments:before!.assignments!+1,credentials:before!.credentials!+1,receipts:before!.receipts!+1});
    expect(await svc.execute(context(),founder,input,k)).toEqual(result);
    await expect(svc.execute(context(),founder,{...input,login:{password:"different-synthetic-password"}},k)).rejects.toMatchObject({httpStatus:409});
    await expect(svc.execute(context(),founder,{...input,login:null},k)).rejects.toMatchObject({httpStatus:409});
    expect(await counts()).toEqual(after);
    const audit=await db.prepare("SELECT payload_json FROM audit_events WHERE subject_id IN (?,?,?)").bind(result.staffMemberId,result.accessUserId,result.assignmentId).all();
    expect(JSON.stringify(audit.results)).not.toContain(password);
    const session=await new StaffPasswordService(db,pepper).login(context(),{loginIdentifier:input.email,password});
    expect(session.principal.staffMemberId).toBe(result.staffMemberId);
  });
  it("fails closed without a mapped role and for a Founder or non-eligible role",async()=>{
    const input={...profile(),login:{password}},before=await counts();
    await expect(service().execute(context(),founder,input,key())).rejects.toMatchObject({httpStatus:403});
    const founderRole=await db.prepare("SELECT id FROM access_roles WHERE role_key='founder'").first<{id:CanonicalId<"access_role">}>();
    await expect(new ManualStaffRecordService(db,undefined,{roleId:founderRole!.id,pepper}).execute(context(),founder,input,key())).rejects.toMatchObject({httpStatus:403});
    const customId=createCanonicalId<"access_role">();
    await db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,'custom','active',?,?)").bind(customId,"synthetic-"+customId,"Staff",at,at).run();
    await db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key IN ('staff.profile.view_self','staff.schedule.view_self')").bind(customId,at).run();
    await expect(new ManualStaffRecordService(db,undefined,{roleId:customId,pepper}).execute(context(),founder,input,key())).rejects.toMatchObject({httpStatus:403});
    expect(await counts()).toEqual(before);
  });
  it("rolls back all rows if protected foundation grant deletion is attempted in batch",async()=>{
    const policy=await role(),before=await counts();
    const svc=new ManualStaffRecordService(db,{commit:async statements=>{
      return db.batch([...statements,db.prepare("DELETE FROM access_role_permissions WHERE role_id=?").bind(policy.roleId)]);
    }},policy);
    await expect(svc.execute(context(),founder,{...profile(),login:{password}},key())).rejects.toMatchObject({httpStatus:409});
    expect(await counts()).toEqual(before);
  });
  it("rejects an email already bound to a canonical external identity",async()=>{
    const policy=await role(),input={...profile(),login:{password}};
    await db.prepare("INSERT INTO access_user_external_identities(id,user_id,provider,normalized_email,created_at) VALUES(?,?,'cloudflare_access',?,?)").bind(createCanonicalId(),founder.userId,input.email,at).run();
    const before=await counts();
    await expect(new ManualStaffRecordService(db,undefined,policy).execute(context(),founder,input,key())).rejects.toMatchObject({httpStatus:409});
    expect(await counts()).toEqual(before);
  });
  it("rolls back the new aggregate when an external login email is claimed after preflight",async()=>{
    const policy=await role(),input={...profile(),login:{password}},other=createCanonicalId<"access_user">();
    await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(other,at,at).run();
    const before=await counts(),externalId=createCanonicalId<"access_external_identity">();
    const svc=new ManualStaffRecordService(db,{commit:async statements=>{
      await db.prepare("INSERT INTO access_user_external_identities(id,user_id,provider,normalized_email,created_at) VALUES(?,?,'cloudflare_access',?,?)").bind(externalId,other,input.email,at).run();
      return db.batch(statements);
    }},policy);
    await expect(svc.execute(context(),founder,input,key())).rejects.toMatchObject({httpStatus:409});
    expect(await counts()).toEqual(before);
    expect(await db.prepare("SELECT user_id FROM access_user_external_identities WHERE id=?").bind(externalId).first()).toEqual({user_id:other});
  });
  it("rolls back optional account, membership, receipt and audits on final failure",async()=>{
    const policy=await role(),before=await counts();
    const svc=new ManualStaffRecordService(db,{commit:statements=>db.batch([...statements,db.prepare("SELECT abs(-9223372036854775808)")])},policy);
    await expect(svc.execute(context(),founder,{...profile(),login:{password}},key())).rejects.toMatchObject({httpStatus:409});
    expect(await counts()).toEqual(before);
  });
  it("concurrent login replay creates one aggregate",async()=>{
    const policy=await role(),svc=new ManualStaffRecordService(db,undefined,policy),input={...profile(),login:{password}},k=key(),before=await counts();
    const [a,b]=await Promise.all([svc.execute(context(),founder,input,k),svc.execute(context(),founder,input,k)]);
    expect(a).toEqual(b);
    expect(await counts()).toMatchObject({staff:before!.staff!+1,users:before!.users!+1,credentials:before!.credentials!+1,receipts:before!.receipts!+1});
  });
});

it("PAP-2358 read-only historical receipt is exact actor/Center/key scoped, missing is not proof of failure",async()=>{
  const reader=new ManualStaffReceiptReadService(db);
  const input=profile(), k=key();
  expect(await reader.read(founder,centerId,k)).toEqual({state:"NOT_OBSERVED"});
  const receipt=await service().execute(context(),founder,input,k), after=await counts();
  expect(await reader.read(founder,centerId,k)).toEqual({state:"COMMITTED",receipt});
  expect(await reader.read(founder,centerId,key())).toEqual({state:"NOT_OBSERVED"});
  const otherCenter=createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(otherCenter,otherCenter,"Synthetic Other Center",at,at).run();
  expect(await reader.read(founder,otherCenter,k)).toEqual({state:"NOT_OBSERVED"});
  await expect(reader.read({...founder,externalProvider:"support"},centerId,k)).rejects.toMatchObject({httpStatus:403});
  const nonFounder=createCanonicalId<"access_user">();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(nonFounder,at,at).run();
  await expect(reader.read({...founder,userId:nonFounder},centerId,k)).rejects.toMatchObject({httpStatus:403});
  await expect(reader.read(founder,centerId,"")).rejects.toMatchObject({httpStatus:400});
  const revoked=new ManualStaffReceiptReadService(db,{authorizeFounderHo:()=>Promise.resolve(),hasFounderCenterAuthority:()=>Promise.resolve(false)});
  await expect(revoked.read(founder,centerId,k)).rejects.toMatchObject({httpStatus:403});
  expect(await counts()).toMatchObject({...after,users:after!.users!+1});
});

it("PAP-2358 HO native projection keeps list broad and detail canonical without invented Access state",async()=>{
  const input=profile(),created=await service().execute(context(),founder,input,key()),after=await counts();
  const reader=new HoManualStaffDirectoryReadService(db);
  const rows=await reader.list(founder),row=rows.find(r=>r.id===created.staffMemberId);
  expect(row).toMatchObject({id:created.staffMemberId,displayLabel:input.name,status:"active",roleLabel:null,createdByUserId:founder.userId,updatedByUserId:founder.userId});
  expect(row).not.toHaveProperty("email");expect(row).not.toHaveProperty("mobile");expect(row).not.toHaveProperty("loginEmail");
  const detail=await reader.detail(founder,created.staffMemberId);
  expect(detail).toMatchObject({...row,mobile:"+84"+input.phone.slice(1),email:input.email,gender:input.gender,birthDate:input.birthDate,loginEmail:null,centers:[{id:centerId,label:"Synthetic Center"}]});
  expect(await reader.detail(founder,createCanonicalId())).toBeNull();
  await expect(reader.detail(founder,"fake")).rejects.toMatchObject({httpStatus:400});
  await expect(reader.list({...founder,externalProvider:"support"})).rejects.toMatchObject({httpStatus:403});
  await expect(reader.detail({...founder,externalProvider:"support"},created.staffMemberId)).rejects.toMatchObject({httpStatus:403});
  expect(await counts()).toEqual(after);
});
