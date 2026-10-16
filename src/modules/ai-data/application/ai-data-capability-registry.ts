export type AiDataOperationKind = "create"|"update";
export type AiDataResource = "operating_term"|"operating_term_week";
export type AiDataCapabilityId = "operating_term.create"|"operating_term.update"|"operating_term_week.create"|"operating_term_week.update";

export interface AiDataCapabilityDescriptor {
  id: AiDataCapabilityId;
  version: string;
  resource: AiDataResource;
  operation: AiDataOperationKind;
  authorityScope: string;
  sideEffectClass: "CREATE"|"UPDATE";
  targetProjection: string;
  idempotency: "CHANGE_SET_EXACT_PLAN";
  reconciliation: "EXACT_TARGET_STATE";
  cleanup: "DOMAIN_NEUTRALIZE"|"REVERSE_UPDATE";
  input: { required: readonly string[]; writableFields: readonly string[] };
}

const CAPABILITIES: readonly AiDataCapabilityDescriptor[] = [
  {
    id:"operating_term.create",version:"2",resource:"operating_term",operation:"create",
    authorityScope:"operating_cycle.manage",sideEffectClass:"CREATE",targetProjection:"terms",
    idempotency:"CHANGE_SET_EXACT_PLAN",reconciliation:"EXACT_TARGET_STATE",cleanup:"DOMAIN_NEUTRALIZE",
    input:{required:["centerId","code","displayName","startDate","endDate"],writableFields:["centerId","code","displayName","startDate","endDate"]},
  },
  {
    id:"operating_term.update",version:"2",resource:"operating_term",operation:"update",
    authorityScope:"operating_cycle.manage",sideEffectClass:"UPDATE",targetProjection:"terms",
    idempotency:"CHANGE_SET_EXACT_PLAN",reconciliation:"EXACT_TARGET_STATE",cleanup:"REVERSE_UPDATE",
    input:{required:["id","expectedCurrentState","patch"],writableFields:["displayName"]},
  },
  {
    id:"operating_term_week.create",version:"2",resource:"operating_term_week",operation:"create",
    authorityScope:"operating_cycle.manage",sideEffectClass:"CREATE",targetProjection:"term_weeks",
    idempotency:"CHANGE_SET_EXACT_PLAN",reconciliation:"EXACT_TARGET_STATE",cleanup:"DOMAIN_NEUTRALIZE",
    input:{required:["termId","code","ordinal","startDate","endDate","rhythmKey"],writableFields:["termId","code","ordinal","startDate","endDate","rhythmKey"]},
  },
  {
    id:"operating_term_week.update",version:"4",resource:"operating_term_week",operation:"update",
    authorityScope:"operating_cycle.manage",sideEffectClass:"UPDATE",targetProjection:"term_weeks",
    idempotency:"CHANGE_SET_EXACT_PLAN",reconciliation:"EXACT_TARGET_STATE",cleanup:"REVERSE_UPDATE",
    input:{required:["id","expectedCurrentState","patch"],writableFields:["code","ordinal","startDate","endDate","rhythmKey"]},
  },
] as const;

export function listAiDataCapabilities(): AiDataCapabilityDescriptor[] {
  return CAPABILITIES.map(capability=>({...capability,input:{required:[...capability.input.required],writableFields:[...capability.input.writableFields]}}));
}

export function aiDataCapability(resource:AiDataResource,operation:AiDataOperationKind):AiDataCapabilityDescriptor|null{
  return CAPABILITIES.find(capability=>capability.resource===resource&&capability.operation===operation)??null;
}

export function requireAiDataCapability(resource:unknown,operation:unknown):AiDataCapabilityDescriptor{
  if((resource!=="operating_term"&&resource!=="operating_term_week")||(operation!=="create"&&operation!=="update")){
    throw new Error(`AI_DATA_UNSUPPORTED_CAPABILITY:${String(resource)}.${String(operation)}`);
  }
  const capability=aiDataCapability(resource,operation);
  if(!capability)throw new Error(`AI_DATA_UNSUPPORTED_CAPABILITY:${resource}.${operation}`);
  return capability;
}

export function aiDataCapabilityVersions():Record<string,string>{
  return Object.fromEntries(CAPABILITIES.map(capability=>[capability.id,capability.version]));
}
