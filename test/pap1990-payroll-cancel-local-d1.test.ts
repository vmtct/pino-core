/// <reference types="vite/client" />
// PAP-1990 / PAP-1956 / Epic PAP-1063 — actual local Workers D1 full-chain rehearsal.
// Unnumbered candidate is applied to this isolated test DB only, not registered for deployment.
import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import candidate from "../ops/pap1990-payroll-cancel-rehearsal.sql?raw";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { PayrollPeriodService } from "../src/modules/workforce/application/payroll-period-service";
import { cancellationMetadata, enrichCancellationPage } from "../src/modules/workforce/application/payroll-period-cancellation-projection";
import { dispatchPayrollPeriodCancelCandidate } from "../src/transport/bo/payroll-period-cancel-candidate";
const db=env.DB,ctx=createRequestContext("development"),access=new AccessService(db),service=new PayrollPeriodService(db,access);
type PeriodId=CanonicalId<"payroll_period">;
let founder:AccessPrincipal,reader:AccessPrincipal,centerId:CanonicalId<"center">;
let open:PeriodId,archive:PeriodId,locked:PeriodId,adjusted:PeriodId;
const at="2026-11-14T00:00:00Z";
async function create(startDate:string,endDate:string,key:string){
 return (await service.create(ctx,founder,centerId,{startDate,endDate},key)).id;
}
function cancel(id:PeriodId,key="pap1990-cancel-key",principal=founder,version=1,center=centerId){
 return dispatchPayrollPeriodCancelCandidate(db,ctx,access,principal,{
  method:"POST",path:"workforce/payroll/periods/"+id+"/cancel?centerId="+center,
  resource:{centerId:center},body:{centerId:center,expectedVersion:version},idempotencyKey:key,
 });
}
async function read(id:PeriodId,principal=founder){
 return cancellationMetadata(db,await service.getForBoRead(principal,centerId,id));
}
describe("PAP-1990 full migration chain plus unnumbered candidate, local D1 only",()=>{
 beforeAll(async()=>{
  const boot=await ensureFounderBootstrap(db,ctx,"pap1990-founder@pino.invalid");
  founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail};
  await ensurePermissionRegistry(db,ctx);
  centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
  const u=createCanonicalId<"access_user">(),staff=createCanonicalId<"staff_member">(),settle=createCanonicalId<"payroll_staff_settlement">();
  await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").bind(u,at,at).run();
  const role=await access.createRole(ctx,founder,{roleKey:"pap1990-read",displayName:"Payroll reader",permissionKeys:["team.bo.access","payroll.period.view"]});
  await access.assignRole(ctx,founder,{userId:u,roleId:role,scopeType:"CENTER",scopeId:centerId});
  reader={userId:u,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+u,email:"pap1990-reader@pino.invalid"};
  open=await create("2026-10-01","2026-10-31","pap1990-open");
  archive=await create("2026-09-01","2026-09-30","pap1990-archive");
  locked=await create("2026-08-01","2026-08-31","pap1990-locked");
  adjusted=await create("2026-07-01","2026-07-31","pap1990-adjusted");
  await db.prepare("UPDATE payroll_periods SET status='ARCHIVED' WHERE id=?").bind(archive).run();
  await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Synthetic cancellation fixture','active',?,?)").bind(staff,at,at).run();
  await db.batch([
   db.prepare("INSERT INTO payroll_staff_settlements(id,period_id,center_id,staff_member_id,period_version,period_start_date,period_end_date,snapshot_json,amount_minor,source_fingerprint,acknowledged_warnings_json,finalize_idempotency_key,finalized_by_user_id,finalized_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(settle,locked,centerId,staff,1,"2026-08-01","2026-08-31",JSON.stringify({days:[],adjustments:[],adjustmentsMinor:0,amountMinor:0}),0,"a".repeat(64),"[]","pap1990-finalize",founder.userId,at),
   db.prepare("INSERT INTO payroll_period_date_locks(period_id,first_settlement_id,locked_by_user_id,locked_at) VALUES(?,?,?,?)").bind(locked,settle,founder.userId,at),
   db.prepare("INSERT INTO payroll_period_staff_adjustments(id,period_id,center_id,staff_member_id,amount_minor,reason,idempotency_key,created_by_user_id,created_at) VALUES(?,?,?,?,100,'Synthetic adjustment','pap1990-adjustment',?,?)").bind(createCanonicalId(),adjusted,centerId,staff,founder.userId,at),
  ]);
  // Exact candidate statements: top-level CREATE/DROP at column 1; trigger bodies retain nested semicolons.
  const queries=candidate.replace(/^--.*$/gm,"").split(/(?=^CREATE (?:TABLE|TRIGGER) |^DROP TRIGGER )/m).filter(s=>/^(?:CREATE |DROP )/.test(s.trim())).map(s=>s.trim());
  expect(queries).toHaveLength(9);
  await applyD1Migrations(db,[{name:"PAP-1990-local-rehearsal-only",queries}]);
 });
 it("real Founder selected-Center capability, scoped reader denied mutation and legacy/locked/adjusted rows preserved",async()=>{
  expect(await read(open)).toMatchObject({canCancel:true,canceledAt:null,status:"ACTIVE"});
  expect(await read(open,reader)).toMatchObject({canCancel:false});
  await expect(cancel(open,"pap1990-reader-deny",reader)).rejects.toMatchObject({httpStatus:403});
  for(const id of [archive,locked,adjusted]){
   expect(await read(id)).toMatchObject({canCancel:false,canceledAt:null});
   await expect(cancel(id,"pap1990-denied-"+id)).rejects.toMatchObject({httpStatus:409});
  }
  await expect(create("2026-09-01","2026-09-30","pap1990-overlap")).rejects.toMatchObject({httpStatus:409});
  const page=await enrichCancellationPage(db,await service.list(founder,centerId));
  expect(page.data.find(r=>r.id===open)).toMatchObject({canCancel:true});
  expect(page.data.find(r=>r.id===locked)).toMatchObject({canCancel:false,dateLocked:true});
 });
 it("exact command, concurrent retry, authorized history/readback and reuse dates; no hard delete or stale writes",async()=>{
  await expect(cancel(open,"pap1990-stale",founder,2)).rejects.toMatchObject({httpStatus:409});
  await expect(cancel(open,"pap1990-foreign",founder,1,createCanonicalId<"center">())).rejects.toMatchObject({httpStatus:404});
  const results=await Promise.all([cancel(open),cancel(open)]);
  expect(results[0]).toEqual(results[1]);
  expect(results[0]).toMatchObject({status:200,body:{data:{status:"CANCELLED",version:2}}});
  const row=await read(open);
  expect(row).toMatchObject({status:"ARCHIVED",version:2,canCancel:false});
  expect(row.canceledAt).toBeTruthy();
  expect((await service.history(reader,centerId,open)).events.filter(e=>e.action==="PAYROLL_PERIOD_CANCELLED")).toHaveLength(1);
  expect(await create("2026-10-01","2026-10-31","pap1990-recreate")).not.toBe(open);
  await expect(db.prepare("DELETE FROM payroll_periods WHERE id=?").bind(open).run()).rejects.toThrow();
  await expect(db.prepare("UPDATE payroll_period_cancellations SET previous_version=2 WHERE period_id=?").bind(open).run()).rejects.toThrow();
  await expect(cancel(open,"pap1990-different-key")).rejects.toMatchObject({httpStatus:409});
  expect((await db.prepare("SELECT count(*) n FROM payroll_staff_settlements WHERE period_id=?").bind(locked).first<{n:number}>())?.n).toBe(1);
  expect((await db.prepare("SELECT count(*) n FROM payroll_period_staff_adjustments WHERE period_id=?").bind(adjusted).first<{n:number}>())?.n).toBe(1);
  expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
 });
});
