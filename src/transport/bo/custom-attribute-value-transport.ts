/** PAP-1668 / PAP-1665 PLT-ATTR. Unmounted BO private transport adapter.
 * Mounting is a separate admission step after exact live ACL and applicable gates.
 */
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { EntityValueService } from "../../modules/custom-attributes/application/entity-value-service";
import { AttributeContractError } from "../../modules/custom-attributes/domain/attribute-definition-contract";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { isCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";
import type { BoDispatchResult } from "./learner-delivery-control-plane";

function invalid(message:string):never{
 throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});
}
function notFound():never{
 throw new DomainError({code:ErrorCode.NotFound,message:"Custom attribute route not found",category:"not_found",httpStatus:404});
}
function canonical(raw:unknown):string{
 if(typeof raw!=="string"||!isCanonicalId(raw))return invalid("Canonical identifier required");
 return raw;
}

export async function dispatchCustomAttributeValueTransport(
 env:Env,principal:AccessPrincipal,request:BoAccessRequest,
):Promise<BoDispatchResult|null>{
 const [rawPath,...queryParts]=request.path.split("?");
 const path=rawPath!.replace(/^\/+|\/+$/g,"");
 const match=/^(students|identity\/parents)\/([^/]+)\/custom-attributes(?:\/([^/]+))?$/.exec(path);
 if(!match)return null;
 if(queryParts.length>1)invalid("Malformed custom attribute query");
 const entityType=match[1]==="students"?"Student" as const:"Parent" as const;
 const entityId=canonical(match[2]);
 const definitionId=match[3]===undefined?undefined:canonical(match[3]);
 const method=request.method.toUpperCase();
 const read=method==="GET"&&definitionId===undefined;
 const write=method==="PATCH"&&definitionId!==undefined;
 if(!read&&!write)notFound();
 if(!request.resource||Object.keys(request.resource).some(k=>k!=="centerId"))invalid("Explicit selected Center only");
 const centerId=canonical(request.resource.centerId);
 const query=new URLSearchParams(queryParts[0]??"");
 const allowed=read?["centerId","limit","afterDefinitionId"]:["centerId"];
 if([...query.keys()].some(k=>!allowed.includes(k)||query.getAll(k).length!==1)||
    (query.has("centerId")&&query.get("centerId")!==centerId))invalid("Unexpected or ambiguous custom attribute query");
 const target={entityType,entityId,centerId,surface:"BO" as const};
 const service=new EntityValueService(env.DB);
 try{
  if(read){
   if(request.body!==undefined&&(!request.body||typeof request.body!=="object"||
      Array.isArray(request.body)||Reflect.ownKeys(request.body).length!==0))invalid("Custom attribute GET body must be empty");
   const rawLimit=query.get("limit")??"50";
   if(!/^[1-9][0-9]{0,2}$/.test(rawLimit))invalid("Invalid attribute page limit");
   const limit=Number(rawLimit);
   if(limit>100)invalid("Invalid attribute page limit");
   const after=query.get("afterDefinitionId");
   const page={limit,...(after!==null?{afterDefinitionId:canonical(after)}:{})};
   const data=await service.list(principal,target,page);
   return {status:200,body:{data:{...data,scopeCenterId:centerId}}};
  }
  if(definitionId===undefined)notFound();
  return {status:200,body:{data:await service.mutate(principal,{...target,definitionId},request.body)}};
 }catch(error){
  if(error instanceof AttributeContractError){
   // Preserve only bounded contract error code, never raw values or SQL.
   throw new DomainError({code:error.status===409?ErrorCode.Conflict:ErrorCode.InvalidInput,
    message:error.code,category:error.status===409?"conflict":"validation",httpStatus:error.status});
  }
  throw error;
 }
}
