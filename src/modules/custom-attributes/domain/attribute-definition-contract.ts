/**
 * PAP-1668 / PAP-1665 PLT-ATTR — Core attribute definition CREATE contract.
 * No transport, schema or live D1 write in this contract-only slice.
 */
export const ENTITY_TYPES = ["Student","Parent","Center","Staff","Subscription","Mission"] as const;
export const VALUE_TYPES = ["text","number","boolean","date","datetime","select","multiselect","json"] as const;
export const SURFACES = ["BO","HO","TOS"] as const;
export type EntityType = typeof ENTITY_TYPES[number];
export type ValueType = typeof VALUE_TYPES[number];
export type Surface = typeof SURFACES[number];
export type Scope = "GLOBAL"|"CENTER";
export interface DefinitionDraft {
 displayName:string; attributeKey:string; entityType:EntityType; valueType:ValueType;
 scope:Scope; centerId:string|null; required:boolean; visibility:readonly Surface[];
 options:readonly string[];
}
export type DefinitionIdentity = Pick<DefinitionDraft,"entityType"|"attributeKey"|"scope"|"centerId">;
export class AttributeContractError extends Error {
 constructor(public readonly code:string,public readonly status:400|409|422){
  super(code);this.name="AttributeContractError";
 }
}
const PERMITTED=new Set(["displayName","attributeKey","entityType","valueType","scope","centerId","required","visibility","options"]);
const RESERVED=new Set(["id","status","role","permissions","center_id","user_id","created_at","created_by","updated_at","revision","version","password","token","secret"]);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KEY=/^[a-z][a-z0-9_]{1,63}$/;
function reject(code:string,status:400|409|422=422):never{throw new AttributeContractError(code,status);}
function inList<T extends string>(list:readonly T[],value:unknown):value is T{
 return typeof value==="string"&&(list as readonly string[]).includes(value);
}
function unique(list:readonly string[]):boolean{
 return new Set(list.map(v=>v.normalize("NFKC").toLocaleLowerCase("en-US"))).size===list.length;
}
/** All identity, revision, lifecycle and audit fields are server-owned. */
export function parseAttributeDefinitionDraft(raw:unknown):DefinitionDraft {
 if(raw===null||typeof raw!=="object"||Array.isArray(raw)||
   (Object.getPrototypeOf(raw)!==Object.prototype&&Object.getPrototypeOf(raw)!==null))
  reject("ATTRIBUTE_BODY_INVALID",400);
 const input=raw as Record<string,unknown>;
 if(Object.keys(input).some(k=>!PERMITTED.has(k)))reject("ATTRIBUTE_FIELD_NOT_ALLOWED",400);
 let bytes: number;
 try{bytes=new TextEncoder().encode(JSON.stringify(input)).byteLength;}
 catch{return reject("ATTRIBUTE_BODY_INVALID",400);}
 if(bytes>12288)reject("ATTRIBUTE_PAYLOAD_TOO_LARGE",400);
 if(typeof input.displayName!=="string"||input.displayName.trim().length<1||input.displayName.trim().length>120)
  reject("ATTRIBUTE_NAME_INVALID");
 if(typeof input.attributeKey!=="string"||!KEY.test(input.attributeKey)||RESERVED.has(input.attributeKey))
  reject("ATTRIBUTE_KEY_INVALID");
 if(!inList(ENTITY_TYPES,input.entityType))reject("ATTRIBUTE_ENTITY_TYPE_INVALID");
 if(!inList(VALUE_TYPES,input.valueType))reject("ATTRIBUTE_VALUE_TYPE_INVALID");
 if(input.scope!=="GLOBAL"&&input.scope!=="CENTER")reject("ATTRIBUTE_SCOPE_INVALID");
 const scope=input.scope;
 if(scope==="CENTER"&&(typeof input.centerId!=="string"||!UUID.test(input.centerId)))
  reject("ATTRIBUTE_CENTER_REQUIRED");
 if(scope==="GLOBAL"&&input.centerId!=null)reject("ATTRIBUTE_GLOBAL_CENTER_FORBIDDEN");
 if(typeof input.required!=="boolean")reject("ATTRIBUTE_REQUIRED_INVALID");
 if(!Array.isArray(input.visibility)||input.visibility.length<1||input.visibility.length>3)
  reject("ATTRIBUTE_VISIBILITY_INVALID");
 const rawVisibility:unknown[]=input.visibility;
 const visibility=rawVisibility.map((v):Surface=>{
  if(!inList(SURFACES,v))reject("ATTRIBUTE_VISIBILITY_INVALID");
  return v;
 });
 if(!unique(visibility))reject("ATTRIBUTE_VISIBILITY_INVALID");
 const rawOptions=input.options===undefined?[]:input.options;
 if(!Array.isArray(rawOptions)||rawOptions.length>50)reject("ATTRIBUTE_OPTIONS_INVALID");
 const optionValues:unknown[]=rawOptions;
 const options=optionValues.map((v):string=>{
  if(typeof v!=="string"||v!==v.trim()||v.length<1||v.length>100)
   reject("ATTRIBUTE_OPTIONS_INVALID");
  return v;
 });
 const select=input.valueType==="select"||input.valueType==="multiselect";
 if(select&&(!options.length||!unique(options)))reject("ATTRIBUTE_OPTIONS_INVALID");
 if(!select&&options.length)reject("ATTRIBUTE_OPTIONS_NOT_APPLICABLE");
 return {
  displayName:input.displayName.trim(),attributeKey:input.attributeKey,
  entityType:input.entityType,valueType:input.valueType,scope,
  centerId:scope==="CENTER"?input.centerId as string:null,required:input.required,
  visibility,options,
 };
}
/** Preflight only; database must enforce duplicate-scope exclusion atomically. */
export function assertDefinitionKeyAvailable(draft:DefinitionIdentity,existing:readonly DefinitionIdentity[]):void {
 if(existing.some(row=>row.entityType===draft.entityType&&row.attributeKey===draft.attributeKey&&
    (row.scope==="GLOBAL"||draft.scope==="GLOBAL"||row.centerId===draft.centerId)))
  reject("ATTRIBUTE_KEY_CONFLICT",409);
}

/** PAP-1904 / Epic PAP-1665 FSG5-A: one metadata field per CAS command; lifecycle held. */
export function parseDefinitionMetadataPatch(raw:unknown):{
 selectedCenterId:string|null;expectedRevision:number;field:"displayName"|"required"|"visibility"|"options";value:unknown
} {
 if(raw===null||typeof raw!=="object"||Array.isArray(raw)||
   (Object.getPrototypeOf(raw)!==Object.prototype&&Object.getPrototypeOf(raw)!==null))
   reject("ATTRIBUTE_PATCH_BODY_INVALID",400);
 const o=raw as Record<string,unknown>;
 const mutable=["displayName","required","visibility","options"] as const;
 const keys=Object.keys(o);
 const provided=mutable.filter(k=>Object.prototype.hasOwnProperty.call(o,k));
 if(provided.length!==1||keys.length!==3||
    keys.some(k=>k!=="selectedCenterId"&&k!=="expectedRevision"&&!(mutable as readonly string[]).includes(k)))
    reject("ATTRIBUTE_PATCH_FIELD_FORBIDDEN",400);
 if(o.selectedCenterId!==null&&(typeof o.selectedCenterId!=="string"||!UUID.test(o.selectedCenterId)||
    o.selectedCenterId!==o.selectedCenterId.toLowerCase()))
    reject("ATTRIBUTE_SELECTED_CENTER_INVALID",400);
 if(!Number.isSafeInteger(o.expectedRevision)||(o.expectedRevision as number)<1)
    reject("ATTRIBUTE_EXPECTED_REVISION_INVALID",400);
 return {
   selectedCenterId:o.selectedCenterId,expectedRevision:o.expectedRevision as number,
   field:provided[0]!,value:o[provided[0]!]
 };
}