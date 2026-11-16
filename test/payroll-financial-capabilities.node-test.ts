import assert from "node:assert/strict";
import test from "node:test";
import {payrollFinancialCapabilities} from "../src/modules/workforce/application/payroll-financial-capabilities";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import type {CenterId} from "../src/modules/center/domain/center";
const center="synthetic-center" as CenterId;
const principal={} as AccessPrincipal;
function fixture(founder:boolean,missing:string[]=[]){
 const calls:string[]=[];
 const deny=()=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"denied",category:"forbidden",httpStatus:403});};
 const guard={
  authorizeSurface:(_p:AccessPrincipal,_surface:string,scope:{centerId?:string})=>{assert.equal(scope.centerId,center);calls.push("surface");if(missing.includes("surface"))deny();return Promise.resolve();},
  hasFounderCenterAuthority:(_p:AccessPrincipal,c:CenterId)=>{assert.equal(c,center);calls.push("founder");return Promise.resolve(founder);},
  authorize:(_p:AccessPrincipal,permission:string,scope:{centerId?:string})=>{assert.equal(scope.centerId,center);calls.push(permission);if(missing.includes(permission))deny();return Promise.resolve();}
 };
 return {guard,calls};
}
void test("PAP-1956 no Founder authority or BO surface means no financial capabilities",async()=>{
 for(const f of [fixture(false),fixture(true,["surface"])]){
  assert.deepEqual(await payrollFinancialCapabilities(f.guard,principal,center),{centerId:center,canManageSettlement:false,canReviewExtraTime:false});
  assert.ok(!f.calls.includes("payroll.settlement.manage"));
 }
});
void test("PAP-1956 exact current financial grants are independent and Center scoped",async()=>{
 for(const [missing,settlement,review] of [[[],true,true],[["payroll.settlement.manage"],false,true],[["payroll.daily.view"],false,true],[["payroll.extra_time.review.view"],true,false],[["payroll.extra_time.review.manage"],true,false]] as const){
  const f=fixture(true,[...missing]);
  assert.deepEqual(await payrollFinancialCapabilities(f.guard,principal,center),{centerId:center,canManageSettlement:settlement,canReviewExtraTime:review});
 }
});
void test("PAP-1956 infrastructure error is not silently represented as a grant",async()=>{
 const {guard}=fixture(true);
 await assert.rejects(payrollFinancialCapabilities({...guard,authorize:()=>Promise.reject(Error("unavailable"))},principal,center),/unavailable/);
});
