import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

type Raw = {status:number;body:unknown};
const db=env.DB;
let founder:AccessPrincipal,outsider:AccessPrincipal,reader:AccessPrincipal,manageOnly:AccessPrincipal;
let centerId:CanonicalId<"center">;
const route="workforce/payroll/periods";
const input={name:"Kỳ 01–15/10",startDate:"2026-10-01",endDate:"2026-10-15"};
let initialId="";
function call(principal:AccessPrincipal,method:string,path=route,body?:unknown,idempotencyKey?:string):Promise<Raw> {
  return executeBoAccessAsPrincipal(env,{method,path,body,...(idempotencyKey===undefined?{}:{idempotencyKey})},principal);
}
function data<T>(r:Raw):T { return (r.body as {data:T}).data; }
describe("PAP-804 private BO manual Pay Period CRUD",()=>{
  beforeAll(async()=>{
    const ctx=createRequestContext("development");
    const bootstrap=await ensureFounderBootstrap(db,ctx,"period-founder@pino.invalid");
    founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"local_password",
      externalSubject:"local-password:"+bootstrap.founderUserId,email:bootstrap.normalizedEmail};
    await ensurePermissionRegistry(db,ctx);
    centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
    const now="2026-10-20T00:00:00.000Z";
    const readerId=createCanonicalId<"access_user">(),outsiderId=createCanonicalId<"access_user">(),managerId=createCanonicalId<"access_user">();
    for(const id of [readerId,outsiderId,managerId])
      await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)")
        .bind(id,now,now).run();
    const access=new AccessService(db);
    const readerRole=await access.createRole(ctx,founder,{
      roleKey:"payroll-period-read-"+readerId.slice(-6),displayName:"Payroll read",
      permissionKeys:["team.bo.access","payroll.period.view"],
    });
    const outsiderRole=await access.createRole(ctx,founder,{
      roleKey:"payroll-period-no-read-"+outsiderId.slice(-6),displayName:"BO no Payroll",
      permissionKeys:["team.bo.access"],
    });
    const managerRole=await access.createRole(ctx,founder,{
      roleKey:"payroll-period-no-read-manage-"+managerId.slice(-6),displayName:"BO manage only",
      permissionKeys:["team.bo.access","payroll.period.manage"],
    });
    await access.assignRole(ctx,founder,{userId:readerId,roleId:readerRole,scopeType:"CENTER",scopeId:centerId});
    await access.assignRole(ctx,founder,{userId:outsiderId,roleId:outsiderRole,scopeType:"CENTER",scopeId:centerId});
    await access.assignRole(ctx,founder,{userId:managerId,roleId:managerRole,scopeType:"CENTER",scopeId:centerId});
    reader={userId:readerId,staffMemberId:null,externalProvider:"local_password",
      externalSubject:"local-password:"+readerId,email:"period-reader@pino.invalid"};
    outsider={userId:outsiderId,staffMemberId:null,externalProvider:"local_password",
      externalSubject:"local-password:"+outsiderId,email:"period-outsider@pino.invalid"};
    manageOnly={userId:managerId,staffMemberId:null,externalProvider:"local_password",
      externalSubject:"local-password:"+managerId,email:"period-manage-only@pino.invalid"};
  });
  it("PAP-1998 rejects ambiguous explicit Center scope before any period mutation",async()=>{
    const foreign=createCanonicalId<"center">();
    const url=route+"?centerId="+centerId;
    for(const duplicate of [centerId,foreign]){
      const ambiguous=url+"&centerId="+duplicate;
      expect((await call(founder,"GET",ambiguous)).status).toBe(400);
      expect((await call(founder,"POST",ambiguous,{centerId,...input},"pap1998-duplicate")).status).toBe(400);
      expect((await call(founder,"GET",route+"/"+createCanonicalId<"payroll_period">()+"?centerId="+centerId+"&centerId="+duplicate)).status).toBe(400);
      expect((await call(founder,"PATCH",route+"/"+createCanonicalId<"payroll_period">()+"?centerId="+centerId+"&centerId="+duplicate,{centerId,...input,expectedVersion:1})).status).toBe(400);
    }
    expect((await call(founder,"POST",route+"?centerId="+foreign,{centerId,...input},"pap1998-mismatch")).status).toBe(400);
    expect((await call(founder,"PATCH",route+"/"+createCanonicalId<"payroll_period">()+"?centerId="+foreign,{centerId,...input,expectedVersion:1})).status).toBe(400);
    expect(data<{total:number}>(await call(founder,"GET",url)).total).toBe(0);
  });
  it("denies salary period reads and mutations without explicit payroll privileges",async()=>{
    const url=route+"?centerId="+centerId;
    expect((await call(outsider,"GET",url)).status).toBe(403);
    expect((await call(outsider,"POST",route,{centerId,...input},"no-access-100")).status).toBe(403);
    expect((await call(reader,"POST",route,{centerId,...input},"read-only-100")).status).toBe(403);
    expect((await call(manageOnly,"POST",route,{centerId,...input},"manage-only-100")).status).toBe(403);
    expect((await call(manageOnly,"GET",url)).status).toBe(403);
    expect((await call(reader,"PATCH",route+"/"+createCanonicalId<"payroll_period">(),
      {centerId,...input,expectedVersion:1})).status).toBe(403);
  });
  it("requires idempotency key, validates inputs, creates a scoped manual period and audits",async()=>{
    expect((await call(founder,"POST",route,{centerId,...input})).status).toBe(400);
    expect((await call(founder,"POST",route,{centerId,...input,startDate:"2026-02-30"},"bad-date-01")).status).toBe(400);
    const created=await call(founder,"POST",route,{centerId,...input},"create-period-01");
    expect(created.status).toBe(201);
    const row=data<{id:string;status:string;version:number;dateLocked:boolean;startDate:string}>(created);
    expect(row).not.toHaveProperty("createdBy");
    expect(row).not.toHaveProperty("updatedBy");
    initialId=row.id;
    expect(row).toMatchObject({status:"ACTIVE",version:1,dateLocked:false,startDate:input.startDate,name:"Lương tháng 10 - Cần Thơ"});
    expect((await call(reader,"GET",route+"?centerId="+centerId)).status).toBe(200);
    const page=data<{total:number;data:Array<{id:string}>}>(await call(founder,"GET",route+"?centerId="+centerId));
    expect(page.total).toBe(1);expect(page.data[0]?.id).toBe(initialId);
    expect(page).toMatchObject({centerId,canCreate:true});
    expect(page.data[0]).toMatchObject({canEdit:true});
    expect(data(await call(reader,"GET",route+"?centerId="+centerId))).toMatchObject({centerId,canCreate:false});
    expect(data(await call(reader,"GET",route+"/"+initialId+"?centerId="+centerId))).toMatchObject({canEdit:false});
    expect(page.data[0]).toMatchObject({createdBy:null,updatedBy:null,updatedAt:null});
    expect(data(await call(reader,"GET",route+"/"+initialId+"?centerId="+centerId))).toMatchObject({createdBy:null,updatedBy:null,updatedAt:null});
    const audit=await db.prepare("SELECT count(*) total FROM audit_events WHERE subject_id=? AND action='PAYROLL_PERIOD_CREATED'")
      .bind(initialId).first<{total:number}>();
    expect(audit?.total).toBe(1);
  });
  it("replays same create key exactly once; rejects reused key with different payload",async()=>{
    const retry=await call(founder,"POST",route,{centerId,...input},"create-period-01");
    expect(retry.status).toBe(201);
    expect(data<{id:string}>(retry).id).toBe(initialId);
    expect((await call(founder,"POST",route,{centerId,...input,name:"Other"},"create-period-01")).status).toBe(201);
    expect((await call(founder,"POST",route,{centerId,...input,endDate:"2026-10-16"},"create-period-01")).status).toBe(409);
    const count=await db.prepare("SELECT count(*) total FROM payroll_periods WHERE center_id=?")
      .bind(centerId).first<{total:number}>();
    expect(count?.total).toBe(1);
  });
  it("blocks shared-inclusive-boundary overlaps, including archived historical ranges",async()=>{
    expect((await call(founder,"POST",route,{centerId,name:"Overlap",startDate:"2026-10-15",endDate:"2026-10-31"},"overlap-date-01")).status).toBe(409);
    const history=await call(founder,"POST",route,{centerId,name:"September",startDate:"2026-09-01",endDate:"2026-09-15"},"sept-history-01");
    expect(history.status).toBe(201);
    const historyId=data<{id:string}>(history).id;
    await db.prepare("UPDATE payroll_periods SET status='ARCHIVED' WHERE id=?").bind(historyId).run();
    expect((await call(founder,"POST",route,{centerId,name:"Overlap archive",startDate:"2026-09-10",endDate:"2026-09-12"},"overlap-arch-01")).status).toBe(409);
    expect((await call(founder,"PATCH",route+"/"+historyId,{centerId,name:"Should fail",startDate:"2026-09-01",endDate:"2026-09-15",expectedVersion:1})).status).toBe(409);
  });
  it("edits by expected version, rechecks overlap, audit, and stale CAS",async()=>{
    const edit=await call(founder,"PATCH",route+"/"+initialId,{centerId,name:"Kỳ chỉnh",startDate:"2026-10-01",endDate:"2026-10-18",expectedVersion:1});
    expect(edit.status).toBe(200);
    expect(data(edit)).not.toHaveProperty("updatedBy");
    const readback=data<{createdBy:string|null;updatedBy:string|null;updatedAt:string|null}>(await call(reader,"GET",route+"/"+initialId+"?centerId="+centerId));
    expect(readback).toMatchObject({createdBy:null,updatedBy:null});
    expect(typeof readback.updatedAt).toBe("string");
    expect(data<{version:number;endDate:string}>(edit)).toMatchObject({version:2,endDate:"2026-10-18",name:"Lương tháng 10 - Cần Thơ"});
    expect((await call(founder,"PATCH",route+"/"+initialId,{centerId,...input,expectedVersion:1})).status).toBe(409);
    const audit=await db.prepare("SELECT count(*) total FROM audit_events WHERE subject_id=? AND action='PAYROLL_PERIOD_UPDATED'")
      .bind(initialId).first<{total:number}>();
    expect(audit?.total).toBe(1);
  });
  it("PAP-1956 scoped history contains only real successful subject events",async()=>{
    const path=route+"/"+initialId+"/history?centerId="+centerId;
    expect((await call(outsider,"GET",path)).status).toBe(403);
    const result=await call(reader,"GET",path);
    expect(result.status).toBe(200);
    const history=data<{centerId:string;periodId:string;events:{action:string;actorName:string|null}[];nextOffset:number|null}>(result);
    expect(history).toMatchObject({centerId,periodId:initialId,nextOffset:null});
    expect(history.events.map(e=>e.action)).toEqual(["PAYROLL_PERIOD_UPDATED","PAYROLL_PERIOD_CREATED"]);
    expect(history.events[0]).not.toHaveProperty("payload_json");
    expect(history.events[0]).not.toHaveProperty("actor_id");
    expect(data<{nextOffset:number}>(await call(reader,"GET",path+"&limit=1")).nextOffset).toBe(1);
    expect((await call(reader,"GET",path+"&limit=0")).status).toBe(400);
    expect((await call(reader,"GET",path+"&centerId="+centerId)).status).toBe(400);
  });
  it("creates adjacent new period, lists period definitions sorted and reads detail",async()=>{
    const r=await call(founder,"POST",route,{centerId,startDate:"2026-10-19",endDate:"2026-10-31"},"adjacent-new-01");
    expect(r.status).toBe(201);
    const row=data<{id:string}>(r);
    expect((await call(reader,"GET",route+"/"+row.id+"?centerId="+centerId)).status).toBe(200);
    const result=data<{data:Array<{id:string}>;total:number}>(await call(reader,"GET",route+"?centerId="+centerId+"&limit=1"));
    expect(result.data[0]?.id).toBe(row.id);
    expect(result.total).toBe(3);
    expect((await call(reader,"GET",route+"/"+initialId+"?centerId="+createCanonicalId<"center">())).status).toBe(403);
    expect((await call(reader,"GET",route+"/"+createCanonicalId<"payroll_period">()+"?centerId="+centerId)).status).toBe(404);
  });
  it("serializes concurrent overlapping period creates without duplicate payroll periods",async()=>{
    const requests=await Promise.all([
      call(founder,"POST",route,{centerId,name:"Concurrent Nov A",startDate:"2026-11-01",endDate:"2026-11-20"},"concurrent-nov-a"),
      call(founder,"POST",route,{centerId,name:"Concurrent Nov B",startDate:"2026-11-15",endDate:"2026-11-30"},"concurrent-nov-b"),
    ]);
    expect(requests.map(x=>x.status).sort()).toEqual([201,409]);
    const persisted=await db.prepare("SELECT count(*) AS total FROM payroll_periods WHERE center_id=? AND start_date>='2026-11-01'")
      .bind(centerId).first<{total:number}>();
    expect(persisted?.total).toBe(1);
  });
  it("locks dates and command writes after first settlement proof",async()=>{
    const staffId=createCanonicalId<"staff_member">(),settlementId=createCanonicalId<"payroll_settlement">();
    const at="2026-10-20T00:00:00Z";
    await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at)"+
      " VALUES(?,'PAP804 lock fixture','active',?,?)").bind(staffId,at,at).run();
    await db.prepare("INSERT INTO payroll_staff_settlements("+
      "id,period_id,center_id,staff_member_id,period_version,period_start_date,period_end_date,"+
      "snapshot_json,amount_minor,source_fingerprint,acknowledged_warnings_json,"+
      "finalize_idempotency_key,finalized_by_user_id,finalized_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(settlementId,initialId,centerId,staffId,2,"2026-10-01","2026-10-18",
        JSON.stringify({days:[],adjustments:[],adjustmentsMinor:0,amountMinor:0}),0,"a".repeat(64),"[]","pap804-fixture-finalize",founder.userId,at).run();
    await db.prepare("INSERT INTO payroll_period_date_locks(period_id,first_settlement_id,locked_by_user_id,locked_at) VALUES(?,?,?,?)")
      .bind(initialId,settlementId,founder.userId,at).run();
    const locked=await call(founder,"GET",route+"/"+initialId+"?centerId="+centerId);
    expect(data<{dateLocked:boolean}>(locked).dateLocked).toBe(true);
    expect((await call(founder,"PATCH",route+"/"+initialId,{centerId,name:"Cannot",startDate:"2026-10-02",endDate:"2026-10-18",expectedVersion:2})).status).toBe(409);
    await expect(db.prepare("UPDATE payroll_periods SET end_date=? WHERE id=?").bind("2026-10-17",initialId).run()).rejects.toThrow();
    const rename=await call(founder,"PATCH",route+"/"+initialId,{centerId,name:"Locked but renamed",startDate:"2026-10-01",endDate:"2026-10-18",expectedVersion:2});
    expect(rename.status).toBe(409);
    const replayAfterEdit=await call(founder,"POST",route,{centerId,...input},"create-period-01");
    expect(replayAfterEdit.status).toBe(201);
    expect(data<{id:string;version:number}>(replayAfterEdit)).toMatchObject({id:initialId,version:2});
    await expect(db.prepare("DELETE FROM payroll_periods WHERE id=?").bind(initialId).run()).rejects.toThrow();
  });
});
