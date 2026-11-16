import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import { DomainError } from "../../../platform/errors/domain-error";

type Guard = Pick<AccessService,"authorizeSurface"|"authorize"|"hasFounderCenterAuthority">;
/** PAP-1956: advisory read projection only, not a grant. Every command reauthorizes independently. */
export async function payrollFinancialCapabilities(access:Guard,principal:AccessPrincipal,centerId:CenterId){
 const denied={centerId,canManageSettlement:false,canReviewExtraTime:false};
 const allowed=async(check:()=>Promise<void>)=>{
  try{await check();return true;}
  catch(error){if(error instanceof DomainError&&error.httpStatus===403)return false;throw error;}
 };
 const scope={centerId};
 if(!await allowed(()=>access.authorizeSurface(principal,"BO",scope)))return denied;
 if(!await access.hasFounderCenterAuthority(principal,centerId))return denied;
 const canManageSettlement=await allowed(async()=>{
  for(const permission of ["payroll.period.view","payroll.daily.view","payroll.settlement.view","payroll.settlement.manage"])
   await access.authorize(principal,permission,scope);
 });
 const canReviewExtraTime=await allowed(async()=>{
  for(const permission of ["payroll.extra_time.review.view","payroll.extra_time.review.manage"])
   await access.authorize(principal,permission,scope);
 });
 return {centerId,canManageSettlement,canReviewExtraTime};
}
