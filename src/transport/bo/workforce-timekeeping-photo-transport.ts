import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { WorkforceTimekeepingPhotoEvidenceService } from "../../modules/workforce/application/timekeeping-photo-evidence-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

const uuid="[0-9a-f-]{36}";
const staffPhotos=new RegExp("^workforce/payroll/periods/("+uuid+")/staff/("+uuid+")/checkin-photos$");
const photoImage=new RegExp("^workforce/timekeeping/photos/("+uuid+")$");

export async function dispatchWorkforceTimekeepingPhotoTransport(
  env:Env,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest,
):Promise<{status:number;body:{data:unknown}}|null>{
  const [path,query]=request.path.replace(/^\/+|\/+$/g,"").split("?",2);
  const matched=staffPhotos.exec(path??"");
  const image=photoImage.exec(path??"");
  if(!matched&&!image)return null;
  if(request.method.toUpperCase()!=="GET")invalid();
  const body=(request.body&&typeof request.body==="object"&&!Array.isArray(request.body)
    ?request.body:{}) as Record<string,unknown>;
  const center=body.centerId??new URLSearchParams(query??"").get("centerId");
  if(typeof center!=="string")invalid();
  const centerId=parseCanonicalId<"center">(center);
  if(request.resource?.centerId&&request.resource.centerId!==centerId)invalid();
  const service=new WorkforceTimekeepingPhotoEvidenceService(env.DB,env.STAFF_DOCUMENTS,access);
  if(matched){
    const periodId=parseCanonicalId<"payroll_period">(matched[1]!);
    const staffId=parseCanonicalId<"staff_member">(matched[2]!);
    const raw=body.offset??new URLSearchParams(query??"").get("offset")??0;
    const offset=typeof raw==="number"?raw:Number(raw);
    return {status:200,body:{data:await service.listForPayroll(principal,centerId,periodId,staffId,offset)}};
  }
  const id=parseCanonicalId<"workforce_checkin_photo_evidence">(image![1]!);
  return {status:200,body:{data:await service.imageForManager(principal,centerId,id)}};
}
function invalid():never{throw new DomainError({
  code:ErrorCode.InvalidInput,message:"Invalid payroll photo evidence request",
  category:"validation",httpStatus:400,
});}
