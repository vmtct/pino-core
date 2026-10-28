import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal, AccessScopeType } from "../src/modules/access-control/domain/types";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeWorkforceAsPrincipal } from "../src/transport/workforce/workforce-transport";

const db = env.DB;
let access: AccessService;
let founder: AccessPrincipal;
let centerA: CanonicalId<"center">;
let centerB: CanonicalId<"center">;
let weekA: CanonicalId<"term-week">;
let weekB: CanonicalId<"term-week">;

async function seedCenter(label: string) {
  const centerId = createCanonicalId<"center">();
  const termId = createCanonicalId<"term">();
  const weekId = createCanonicalId<"term-week">();
  const at = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at)
      VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId, `ctx-${label.toLowerCase()}-${centerId.slice(-6)}`, `Context ${label}`, at, at),
    db.prepare(`INSERT INTO terms(id,center_id,code,display_name,start_date,end_date,created_at,updated_at)
      VALUES(?,?,?,?,'2026-09-01','2026-09-30',?,?)`).bind(termId, centerId, `TERM-${label}-${termId.slice(-6)}`, `Term ${label}`, at, at),
    db.prepare(`INSERT INTO term_weeks(id,term_id,code,ordinal,start_date,end_date,rhythm_key,created_at,updated_at)
      VALUES(?,?,?,1,'2026-09-01','2026-09-07','BUILD',?,?)`).bind(weekId, termId, `W-${label}`, at, at),
  ]);
  return { centerId, weekId };
}

async function staffPrincipal(scopeType: AccessScopeType, scopeId: CanonicalId | null) {
  const userId = createCanonicalId<"access_user">();
  const staffMemberId = createCanonicalId<"staff_member">();
  const at = new Date().toISOString();
  const email = `context-scope-${userId.slice(-8)}@pino.invalid`;
  await db.batch([
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at)
      VALUES(?,?,'active',?,?,?)`).bind(staffMemberId, "Context Scope Staff", email, at, at),
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at)
      VALUES(?,?,'active',?,?)`).bind(userId, staffMemberId, at, at),
  ]);
  const roleId = await access.createRole(createRequestContext("development"), founder, {
    roleKey: `context-scope-${userId.slice(-8)}`,
    displayName: "Context scope TOS",
    permissionKeys: ["workforce.availability.submit"],
  });
  await access.assignRole(createRequestContext("development"), founder, { userId, roleId, scopeType, scopeId });
  const principal: AccessPrincipal = {
    userId,
    staffMemberId,
    externalProvider: "local_password",
    externalSubject: `local-password:${userId}`,
    email,
  };
  return principal;
}

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "context-scope-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founder = {
    userId: bootstrap.founderUserId,
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: `local-password:${bootstrap.founderUserId}`,
    email: bootstrap.normalizedEmail,
  };
  const a = await seedCenter("A");
  const b = await seedCenter("B");
  centerA = a.centerId;
  centerB = b.centerId;
  weekA = a.weekId;
  weekB = b.weekId;
});

describe("Workforce context scope projection", () => {
  it("exposes only the Center and TermWeeks authorized by a CENTER-scoped TOS assignment", async () => {
    const principal = await staffPrincipal("CENTER", centerA);
    const response = await executeWorkforceAsPrincipal(env, { method: "GET", path: "context" }, principal);
    expect(response.status).toBe(200);
    const data = (response.body as { data: { centers: Array<{ id: string }>; termWeeks: Array<{ id: string; centerId: string }> } }).data;
    expect(data.centers.map((item) => item.id)).toEqual([centerA]);
    expect(data.termWeeks).toEqual([expect.objectContaining({ id: weekA, centerId: centerA })]);
    expect(data.termWeeks.some((item) => item.id === weekB || item.centerId === centerB)).toBe(false);
  });

  it("preserves all active Center visibility for a GLOBAL TOS assignment", async () => {
    const principal = await staffPrincipal("GLOBAL", null);
    const response = await executeWorkforceAsPrincipal(env, { method: "GET", path: "context" }, principal);
    expect(response.status).toBe(200);
    const data = (response.body as { data: { centers: Array<{ id: string }>; termWeeks: Array<{ id: string }> } }).data;
    expect(data.centers.map((item) => item.id)).toEqual(expect.arrayContaining([centerA, centerB]));
    expect(data.termWeeks.map((item) => item.id)).toEqual(expect.arrayContaining([weekA, weekB]));
  });
});

describe("TOS protected Founder read entry", () => {
  it("admits a canonical GLOBAL Founder without a StaffMember and projects all active Centers", async () => {
    expect(founder.staffMemberId).toBeNull();
    const response=await executeWorkforceAsPrincipal(env,{method:"GET",path:"context"},founder);
    expect(response.status).toBe(200);
    const data=(response.body as {data:{founderMode:boolean;staffMemberId:string|null;centers:Array<{id:string}>}}).data;
    expect(data.founderMode).toBe(true);
    expect(data.staffMemberId).toBeNull();
    expect(data.centers.map(center=>center.id)).toEqual(expect.arrayContaining([centerA,centerB]));
  });

  it("does not grant non-Founder without a StaffMember the TOS surface", async () => {
    const principal={...founder,userId:createCanonicalId<"access_user">(),email:"non-founder@pino.invalid"};
    const at=new Date().toISOString();
    await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at)
      VALUES(?,NULL,'active',?,?)`).bind(principal.userId,at,at).run();
    // Even a custom GLOBAL TOS grant cannot impersonate the protected Founder.
    const roleId=await access.createRole(createRequestContext("development"),founder,{
      roleKey:`nonfounder-tos-${principal.userId.slice(-8)}`,
      displayName:"Non-Founder TOS role",permissionKeys:["workforce.availability.submit"],
    });
    await access.assignRole(createRequestContext("development"),founder,{
      userId:principal.userId,roleId,scopeType:"GLOBAL",scopeId:null,
    });
    const response=await executeWorkforceAsPrincipal(env,{method:"GET",path:"context"},principal);
    expect(response.status).toBe(403);
    expect((response.body as {error:{details?:{reason:string}}}).error.details?.reason).toBe("TOS_STAFF_REQUIRED");
  });

  it("does not turn Founder into a Staff self-service actor", async () => {
    const response=await executeWorkforceAsPrincipal(env,{method:"GET",path:"profile"},founder);
    expect(response.status).toBe(403);
  });

  it("PAP-1059 admits only protected Founder for active Center-wide schedule read", async () => {
    const request={method:"GET",path:"founder/center-schedule",body:{centerId:centerA,startDate:"2026-09-01",endDate:"2026-09-07"}};
    const response=await executeWorkforceAsPrincipal(env,request,founder);
    expect(response.status).toBe(200);
    const data=(response.body as {data:{centerId:string;assignments:unknown[];truncated:boolean}}).data;
    expect(data.centerId).toBe(centerA);
    expect(data.assignments).toEqual([]);
    expect(data.truncated).toBe(false);
    const other=await staffPrincipal("GLOBAL",null);
    expect((await executeWorkforceAsPrincipal(env,request,other)).status).toBe(403);
    const wrongCenter=await executeWorkforceAsPrincipal(env,{...request,body:{...request.body,centerId:createCanonicalId<"center">()}},founder);
    expect(wrongCenter.status).toBe(403);
  });

  it("PAP-1059 S2 reads Center visits without Staff impersonation and rejects out-of-scope reads", async () => {
    const query={method:"GET",path:"founder/center-visits",body:{centerId:centerA,status:"ALL",offset:"0"}};
    const response=await executeWorkforceAsPrincipal(env,query,founder);
    expect(response.status).toBe(200);
    const result=(response.body as {data:{centerId:string;data:unknown[];total:number;summary:{totalVisits:number}}}).data;
    expect(result.centerId).toBe(centerA);
    expect(result.data).toEqual([]);
    expect(result.total).toBe(0);
    const other=await staffPrincipal("CENTER",centerA);
    expect((await executeWorkforceAsPrincipal(env,query,other)).status).toBe(403);
    expect((await executeWorkforceAsPrincipal(env,{...query,body:{...query.body,centerId:createCanonicalId<"center">()}},founder)).status).toBe(403);
    expect((await executeWorkforceAsPrincipal(env,{...query,body:{...query.body,status:"BAD"}},founder)).status).toBe(400);
  });

  it("PAP-1059 S3 exposes only bounded Founder read models for authorized Centers", async () => {
    const paths = ["founder/center-timekeeping", "founder/center-duty", "founder/center-training", "founder/center-station"];
    for (const path of paths) {
      const body = {centerId:centerA,workDate:"2026-09-01"};
      const query = {method:"GET",path,body};
      const response = await executeWorkforceAsPrincipal(env,query,founder);
      expect(response.status, path).toBe(200);
      expect((response.body as {data:{centerId:string}}).data.centerId).toBe(centerA);
      if(path === "founder/center-station") {
        const station=(response.body as {data:{tv:{active:unknown;queued:unknown[];hasMore:boolean;revision:number}}}).data;
        expect(station.tv).toEqual({active:null,queued:[],hasMore:false,revision:0});
        expect(JSON.stringify(station)).not.toContain("projection");
        expect(JSON.stringify(station)).not.toContain("payload_json");
      }
      const staff = await staffPrincipal("CENTER",centerA);
      expect((await executeWorkforceAsPrincipal(env,query,staff)).status, path).toBe(403);
      expect((await executeWorkforceAsPrincipal(env,{...query,body:{...body,centerId:createCanonicalId<"center">()}},founder)).status,path).toBe(403);
    }
  });
});
