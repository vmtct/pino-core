// PAP-1299 S4: BO Center-scoped canonical Self–Item Grant/Revoke writer.
import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { PinoriaSelfItemOwnershipCommandService } from "../../modules/pinoria/application/pinoria-self-item-ownership-command-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import { commandReplayEvidence } from "../command-replay-evidence";
import type { BoAccessRequest } from "./bo-transport";

export async function dispatchPinoriaSelfItemCommandTransport(
  env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest
) {
  const path=request.path.replace(/^\/+|\/+$/g,"");
  const match=/^pinoria\/selfs\/([0-9a-f-]{36})\/items\/([0-9a-f-]{36})\/(grant|revoke)$/.exec(path);
  if(!match)return null;
  if(request.method.toUpperCase()!=="POST")
    throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"POST required",category:"validation",httpStatus:405});
  if(!request.resource||Object.keys(request.resource).some(k=>k!=="centerId")||!request.resource.centerId)
    invalid("Explicit Center scope is required");
  let selfId,itemId,centerId;
  try{
    selfId=parseCanonicalId<"pinoria_self">(match[1]!);
    itemId=parseCanonicalId<"pinoria_item">(match[2]!);
    centerId=parseCanonicalId<"center">(request.resource.centerId);
  }catch{invalid("Invalid Self, Item or Center ID");}
  if(!request.body||typeof request.body!=="object"||Array.isArray(request.body))invalid("Body is required");
  const body=request.body as Record<string,unknown>;
  if(Object.keys(body).some(k=>!["expectedSelfVersion","reason"].includes(k)))
    invalid("Unexpected command property");
  const expectedSelfVersion=body.expectedSelfVersion,reason=body.reason;
  if(!Number.isSafeInteger(expectedSelfVersion)||Number(expectedSelfVersion)<1
    ||typeof reason!=="string"||!reason.trim()||reason.trim().length>1000)
    invalid("Valid expectedSelfVersion and reason required");
  const scope={centerId};
  const authorize=async()=>{
    await access.validatePrincipal(principal);
    await access.authorizeSurface(principal,"BO",scope);
    await access.authorize(principal,"pinoria.self.item.manage",scope);
  };
  await authorize();
  const evidence=await commandReplayEvidence({
    method:"POST",path,idempotencyKey:request.idempotencyKey,
    body:{...body,centerId} // Subject Center belongs in fingerprint; no cross-Center replay.
  });
  await authorize();
  const command=new PinoriaSelfItemOwnershipCommandService(env.DB);
  const data=await command.execute({
    context,actorId:principal.userId,selfId,itemId,centerId,
    mode:match[3]==="grant"?"GRANT":"REVOKE",
    expectedSelfVersion:Number(expectedSelfVersion),reason:reason.trim(),evidence
  });
  return {status:match[3]==="grant"?201:200,body:{data}};
}
function invalid(message:string):never{
  throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});
}
