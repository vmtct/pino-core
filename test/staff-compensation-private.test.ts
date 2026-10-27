import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import type { StaffPrivateDataService } from "../src/app/staff-private-data-service";
import type { AccessService } from "../src/modules/access-control/application/access-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { StaffCompensationService } from "../src/modules/workforce/application/staff-compensation-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";

const db=env.DB;
let staffId:CanonicalId<"staff_member">;
let userId:CanonicalId<"access_user">;
let principal:AccessPrincipal;
let allowPrivate=true;
let allowWrite=true;
let allowCompensationWrite=true;
let requestedPermissions:string[]=[];
const privateData={
  authorize:()=>Promise.resolve().then(()=>{
    if(!allowPrivate) throw new DomainError({code:ErrorCode.AccessPermissionDenied,
      message:"Private Staff access denied",category:"forbidden",httpStatus:403});
  }),
} as unknown as Pick<StaffPrivateDataService,"authorize">;
const access={
  authorize:(_principal:AccessPrincipal,permission:string)=>Promise.resolve().then(()=>{
    requestedPermissions.push(permission);
    if(!allowWrite || (permission==="staff.compensation.manage"&&!allowCompensationWrite)) throw new DomainError({code:ErrorCode.AccessPermissionDenied,
      message:"Staff mutation denied",category:"forbidden",httpStatus:403});
  }),
} as unknown as Pick<AccessService,"authorize">;
const clock=()=>new Date("2026-10-18T04:00:00.000Z");
const service=new StaffCompensationService(db,privateData,access,clock);
const context=()=>createRequestContext("development");

describe("PAP-730 private Staff compensation",()=>{
  beforeAll(async()=>{
    staffId=createCanonicalId<"staff_member">();
    userId=createCanonicalId<"access_user">();
    const at=clock().toISOString();
    await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Compensation Test Staff','active',?,?)")
      .bind(staffId,at,at).run();
    await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
      .bind(userId,staffId,at,at).run();
    principal={userId,staffMemberId:staffId,externalProvider:"local_password",externalSubject:"compensation-test",email:"compensation@example.com"};
  });
  beforeEach(async()=>{
    await db.prepare("DELETE FROM workforce_staff_compensation_history WHERE staff_member_id=?").bind(staffId).run();
    allowPrivate=true;allowWrite=true;allowCompensationWrite=true;requestedPermissions=[];
  });
  it("keeps missing history valid and audits private reveal without amounts",async()=>{
    expect(await service.list(context(),principal,staffId)).toEqual([]);
    const audit=await db.prepare("SELECT payload_json FROM audit_events WHERE action='WORKFORCE_STAFF_COMPENSATION_VIEWED' ORDER BY occurred_at DESC LIMIT 1")
      .first<{payload_json:string}>();
    expect(audit?.payload_json).toContain("recordCount");
  });
  it("derives historical/current/scheduled from three effective starts without overwriting prior truth",async()=>{
    const a=await service.create(context(),principal,staffId,{effectiveFrom:"2025-01-01",amountMinor:12_000_000,note:"initial"});
    await service.create(context(),principal,staffId,{effectiveFrom:"2026-01-01",amountMinor:14_000_000});
    await service.create(context(),principal,staffId,{effectiveFrom:"2027-01-01",amountMinor:16_000_000});
    const rows=await service.list(context(),principal,staffId);
    expect(rows.map(row=>[row.effectiveFrom,row.state,row.periodUntilExclusive])).toEqual([
      ["2027-01-01","SCHEDULED",null],
      ["2026-01-01","CURRENT","2027-01-01"],
      ["2025-01-01","HISTORICAL","2026-01-01"],
    ]);
    expect(rows[2]?.id).toBe(a.id);
    expect(rows[2]?.amountMinor).toBe(12_000_000);
    expect(requestedPermissions).toContain("staff.compensation.manage");
    expect(requestedPermissions).toContain("staff.record.update");
    const audit=(await db.prepare("SELECT payload_json FROM audit_events WHERE subject_type='staff_compensation' AND subject_id=?")
      .bind(a.id).all<{payload_json:string}>()).results;
    expect(audit).toHaveLength(1);
    expect(audit[0]?.payload_json).not.toContain("12000000");
    expect(audit[0]?.payload_json).not.toContain("initial");
  });
  it("rejects duplicate dates, validates money, and preserves CAS version/audit",async()=>{
    const entry=await service.create(context(),principal,staffId,{effectiveFrom:"2026-03-01",amountMinor:9_000_000});
    await expect(service.create(context(),principal,staffId,{effectiveFrom:"2026-03-01",amountMinor:11_000_000})).rejects.toMatchObject({httpStatus:409});
    await expect(service.create(context(),principal,staffId,{effectiveFrom:"2026-02-30",amountMinor:11_000_000})).rejects.toMatchObject({httpStatus:400});
    await expect(service.create(context(),principal,staffId,{effectiveFrom:"2026-02-01",amountMinor:1.2})).rejects.toMatchObject({httpStatus:400});
    const corrected=await service.correct(context(),principal,staffId,entry.id,{amountMinor:10_000_000,expectedVersion:1,note:"review"});
    expect(corrected).toMatchObject({version:2,amountMinor:10_000_000});
    await expect(service.correct(context(),principal,staffId,entry.id,{amountMinor:13_000_000,expectedVersion:1})).rejects.toMatchObject({httpStatus:409});
    const audit=(await db.prepare("SELECT action,payload_json FROM audit_events WHERE subject_id=?")
      .bind(entry.id).all<{action:string;payload_json:string}>()).results;
    expect(audit.map(row=>row.action).sort()).toEqual(["WORKFORCE_STAFF_COMPENSATION_CORRECTED","WORKFORCE_STAFF_COMPENSATION_CREATED"]);
    expect(JSON.stringify(audit)).not.toContain("10000000");
  });
  it("denies BO generic Staff update permissions without compensation-specific entitlement",async()=>{
    allowPrivate=true;allowWrite=true;allowCompensationWrite=false;
    await expect(service.create(context(),principal,staffId,{effectiveFrom:"2026-05-01",amountMinor:22_000_000}))
      .rejects.toMatchObject({httpStatus:403});
    expect(requestedPermissions).toContain("staff.compensation.manage");
    expect(requestedPermissions).not.toContain("staff.record.update");
    const count=await db.prepare("SELECT COUNT(*) AS n FROM workforce_staff_compensation_history WHERE staff_member_id=?")
      .bind(staffId).first<{n:number}>();
    expect(count?.n).toBe(0);
    allowCompensationWrite=true;
    const created=await service.create(context(),principal,staffId,{effectiveFrom:"2026-05-01",amountMinor:22_000_000});
    allowCompensationWrite=false;
    await expect(service.correct(context(),principal,staffId,created.id,{amountMinor:33_000_000,expectedVersion:1}))
      .rejects.toMatchObject({httpStatus:403});
    const saved=await db.prepare("SELECT amount_minor AS amountMinor,version FROM workforce_staff_compensation_history WHERE id=?")
      .bind(created.id).first<{amountMinor:number;version:number}>();
    expect(saved).toEqual({amountMinor:22_000_000,version:1});
  });
  it("denies sensitive read and write before salary lookup",async()=>{
    await service.create(context(),principal,staffId,{effectiveFrom:"2026-04-01",amountMinor:21_000_000});
    allowPrivate=false;
    await expect(service.list(context(),principal,staffId)).rejects.toMatchObject({httpStatus:403});
    await expect(service.create(context(),principal,staffId,{effectiveFrom:"2026-05-01",amountMinor:22_000_000})).rejects.toMatchObject({httpStatus:403});
    allowPrivate=true;allowWrite=false;
    await expect(service.correct(context(),principal,staffId,(await service.list(context(),principal,staffId))[0]!.id,
      {amountMinor:22_000_000,expectedVersion:1})).rejects.toMatchObject({httpStatus:403});
    expect(requestedPermissions).toContain("staff.record.update");
  });
});
