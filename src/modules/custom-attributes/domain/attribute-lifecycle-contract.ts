/** PAP-1906 / PLT-ATTR: forward-only Definition lifecycle; no value mutation. */
import { AttributeContractError } from "./attribute-definition-contract";
const targets=["PILOT","ACTIVE","DEPRECATED","ARCHIVED"] as const;
type Target=typeof targets[number];
export type LifecycleCommand={selectedCenterId:string|null;expectedRevision:number;targetStatus:Target;confirmGlobalActivation?:true};
function invalid(code:string,status:400|409|422=400):never {throw new AttributeContractError(code,status);}
export function parseLifecycleCommand(body:unknown):LifecycleCommand {
  if(!body||typeof body!=="object"||Array.isArray(body)||Object.getPrototypeOf(body)!==Object.prototype)
    invalid("ATTRIBUTE_LIFECYCLE_BODY_INVALID");
  const b=body as Record<string,unknown>;
  if(Object.keys(b).some(k=>!["selectedCenterId","expectedRevision","targetStatus","confirmGlobalActivation"].includes(k)))
    invalid("ATTRIBUTE_LIFECYCLE_FIELD_NOT_ALLOWED");
  const c=b.selectedCenterId,r=b.expectedRevision,t=b.targetStatus,f=b.confirmGlobalActivation;
  if((c!==null&&(typeof c!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(c)))||
     typeof r!=="number"||!Number.isSafeInteger(r)||r<1||typeof t!=="string"||!(targets as readonly string[]).includes(t)||
     (Object.prototype.hasOwnProperty.call(b,"confirmGlobalActivation")&&f!==true))
    invalid("ATTRIBUTE_LIFECYCLE_BODY_INVALID");
  return {selectedCenterId:c,expectedRevision:r,targetStatus:t as Target,...(f===true?{confirmGlobalActivation:true as const}:{})};
}
export function assertLifecycleTransition(scope:string,from:string,command:LifecycleCommand):void {
  const to=command.targetStatus;
  const allowed=scope==="CENTER"
    ? (from==="DRAFT"&&to==="PILOT")||(from==="PILOT"&&to==="ACTIVE")||(from==="ACTIVE"&&to==="DEPRECATED")||(from==="DEPRECATED"&&to==="ARCHIVED")
    : scope==="GLOBAL"&&((from==="DRAFT"&&to==="ACTIVE")||(from==="ACTIVE"&&to==="DEPRECATED")||(from==="DEPRECATED"&&to==="ARCHIVED"));
  if(!allowed)invalid("ATTRIBUTE_LIFECYCLE_TRANSITION_FORBIDDEN",409);
  const globalActivation=scope==="GLOBAL"&&from==="DRAFT"&&to==="ACTIVE";
  if(globalActivation&&command.confirmGlobalActivation!==true)invalid("ATTRIBUTE_GLOBAL_ACTIVATION_CONFIRM_REQUIRED",422);
  if(!globalActivation&&command.confirmGlobalActivation===true)invalid("ATTRIBUTE_GLOBAL_CONFIRM_NOT_APPLICABLE");
}
