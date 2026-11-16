/** PAP-1668 / PAP-1665 PLT-ATTR — pure CAS command planning.
 * Caller must independently authorize entity, Center, actor, surface and live definition,
 * then enforce all snapshot predicates and append audit atomically at persistence.
 */
import { AttributeContractError, type DefinitionDraft } from "./attribute-definition-contract";
import { parseAttributeValue } from "./attribute-value-contract";

export type ValueCommand = {
 expectedDefinitionRevision: number;
 expectedValueRevision: number;
 value: unknown;
};
type DefinitionSnapshot = Pick<DefinitionDraft,"valueType"|"required"|"options"> & {
 revision:number; status:string;
};
export type ValueMutationPlan = {
 action:"VALUE_CREATED"|"VALUE_UPDATED";
 nextRevision:number;
 valueJson:string;
};

const reject=(code:string,status:400|409|422):never=>{throw new AttributeContractError(code,status);};
const revision=(v:unknown,min:number):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min;

/** Zero expected value revision explicitly means that no row exists. */
export function parseValueCommand(raw:unknown):ValueCommand {
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.getPrototypeOf(raw)!==Object.prototype)
  return reject("ATTRIBUTE_VALUE_COMMAND_INVALID",400);
 const fields=["expectedDefinitionRevision","expectedValueRevision","value"] as const;
 const keys=Reflect.ownKeys(raw);
 if(keys.length!==fields.length||keys.some(k=>typeof k!=="string"||!(fields as readonly string[]).includes(k)))
  return reject("ATTRIBUTE_VALUE_COMMAND_INVALID",400);
 const read=(key:typeof fields[number]):unknown=>{
  const d=Object.getOwnPropertyDescriptor(raw,key);
  if(!d||!d.enumerable||!("value" in d))return reject("ATTRIBUTE_VALUE_COMMAND_INVALID",400);
  return d.value;
 };
 const dr=read("expectedDefinitionRevision"),vr=read("expectedValueRevision"),value=read("value");
 if(!revision(dr,1)||!revision(vr,0)||value===null||value===undefined)
  return reject("ATTRIBUTE_VALUE_COMMAND_INVALID",400);
 return {expectedDefinitionRevision:dr,expectedValueRevision:vr,value};
}

/** This is not a grant, transaction, route, or proof of membership. */
export function planValueMutation(definition:DefinitionSnapshot,storedRevision:number|null,command:ValueCommand):ValueMutationPlan {
 // Revalidate even for internal callers that bypass the transport parser.
 const parsed=parseValueCommand(command);
 if(!revision(definition.revision,1)||(storedRevision!==null&&(!revision(storedRevision,1)||storedRevision===Number.MAX_SAFE_INTEGER)))
  return reject("ATTRIBUTE_VALUE_SNAPSHOT_INVALID",409);
 if(definition.revision!==parsed.expectedDefinitionRevision)
  return reject("ATTRIBUTE_DEFINITION_REVISION_CONFLICT",409);
 if(definition.status!=="PILOT"&&definition.status!=="ACTIVE")
  return reject("ATTRIBUTE_VALUE_STATE_CONFLICT",409);
 if((storedRevision??0)!==parsed.expectedValueRevision)
  return reject("ATTRIBUTE_VALUE_REVISION_CONFLICT",409);
 const value=parseAttributeValue(definition,parsed.value);
 return {action:storedRevision===null?"VALUE_CREATED":"VALUE_UPDATED",nextRevision:(storedRevision??0)+1,valueJson:JSON.stringify(value)};
}