// PAP-2163 / PLT-MYTIME-WORKSHOP (PAP-2158 MT-WORKSHOP).
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { isCanonicalId } from "../../../platform/ids/canonical-id";

export interface WorkshopFields {
  name: string;
  centerId: string;
  startAt: string;
  endAt: string;
  missionIds: string[];
  specialtyId: string | null;
  capacity: number | null;
  note: string | null;
  eventLeadStaffId: string | null;
  academicLeadStaffId: string | null;
  otherStaffIds: string[];
  facebookUrl: string | null;
}
export type WorkshopPatch = Partial<WorkshopFields>;
export const workshopFieldKeys = ["name","centerId","startAt","endAt","missionIds","specialtyId","capacity","note","eventLeadStaffId","academicLeadStaffId","otherStaffIds","facebookUrl"] as const;
function invalid(field:string):never {
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Workshop field is invalid",category:"validation",httpStatus:400,details:{field}});
}
function requiredText(v:unknown,max:number,field:string):string {
  if(typeof v!=="string"||!v.trim()||v.trim().length>max||Array.from(v).some(c=>{const n=c.charCodeAt(0);return (n<32&&n!==9&&n!==10&&n!==13)||n===127;}))return invalid(field);
  return v.trim();
}
function nullableText(v:unknown,max:number,field:string):string|null {
  if(v===null)return null;
  return requiredText(v,max,field);
}
function identity(v:unknown,field:string):string {
  if(typeof v!=="string"||!isCanonicalId(v))return invalid(field);
  return v;
}
function nullableIdentity(v:unknown,field:string):string|null {
  return v===null?null:identity(v,field);
}
function identities(v:unknown,field:string,min:number):string[] {
  if(!Array.isArray(v)||v.length<min||v.length>100)return invalid(field);
  const ids=v.map(x=>identity(x,field));
  if(new Set(ids).size!==ids.length)return invalid(field);
  return ids.sort();
}
function instant(v:unknown,field:string):string {
  if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(v))return invalid(field);
  const day=v.slice(0,10),dayTime=Date.parse(day+"T00:00:00Z");
  if(!Number.isFinite(dayTime)||new Date(dayTime).toISOString().slice(0,10)!==day||Number(v.slice(11,13))>23||Number(v.slice(14,16))>59||Number(v.slice(17,19))>59)return invalid(field);
  const t=Date.parse(v);
  if(!Number.isFinite(t))return invalid(field);
  const canonical=new Date(t).toISOString();
  if(!/^\d{4}-/.test(canonical))return invalid(field);
  return canonical;
}
function facebook(v:unknown):string|null {
  if(v===null)return null;
  const s=requiredText(v,2048,"facebookUrl");
  try{
    const url=new URL(s);
    if(!["http:","https:"].includes(url.protocol)||!url.hostname||url.username||url.password)return invalid("facebookUrl");
    return url.href;
  }catch{return invalid("facebookUrl");}
}
export function normalizeWorkshopPatch(input:unknown):WorkshopPatch {
  if(!input||typeof input!=="object"||Array.isArray(input))return invalid("body");
  const body=input as Record<string,unknown>,result:WorkshopPatch={};
  if(Object.keys(body).some(k=>!workshopFieldKeys.includes(k as typeof workshopFieldKeys[number])))return invalid("unknown");
  for(const key of workshopFieldKeys){
    if(!Object.hasOwn(body,key))continue;
    const v=body[key];
    switch(key){
      case "name":result.name=requiredText(v,160,key);break;
      case "centerId":result.centerId=identity(v,key);break;
      case "startAt":result.startAt=instant(v,key);break;
      case "endAt":result.endAt=instant(v,key);break;
      case "missionIds":result.missionIds=identities(v,key,1);break;
      case "otherStaffIds":result.otherStaffIds=identities(v,key,0);break;
      case "specialtyId":result.specialtyId=nullableIdentity(v,key);break;
      case "eventLeadStaffId":result.eventLeadStaffId=nullableIdentity(v,key);break;
      case "academicLeadStaffId":result.academicLeadStaffId=nullableIdentity(v,key);break;
      case "capacity":
        if(v!==null&&(typeof v!=="number"||!Number.isSafeInteger(v)||v<=0))return invalid(key);
        result.capacity=v;break;
      case "note":result.note=nullableText(v,2000,key);break;
      case "facebookUrl":result.facebookUrl=facebook(v);break;
    }
  }
  if(result.startAt&&result.endAt&&result.endAt<=result.startAt)return invalid("endAt");
  return result;
}
export function normalizeWorkshopCreate(input:unknown):WorkshopFields {
  const p=normalizeWorkshopPatch(input);
  if(!p.name||!p.centerId||!p.startAt||!p.endAt||!p.missionIds)return invalid("required");
  return {name:p.name,centerId:p.centerId,startAt:p.startAt,endAt:p.endAt,missionIds:p.missionIds,specialtyId:p.specialtyId??null,capacity:p.capacity??null,note:p.note??null,eventLeadStaffId:p.eventLeadStaffId??null,academicLeadStaffId:p.academicLeadStaffId??null,otherStaffIds:p.otherStaffIds??[],facebookUrl:p.facebookUrl??null};
}
export function applyWorkshopPatch(before:WorkshopFields,input:unknown):WorkshopFields {
  const patch=normalizeWorkshopPatch(input);
  if(!Object.keys(patch).length)return invalid("empty");
  const after={...before,...patch};
  if(after.endAt<=after.startAt)return invalid("endAt");
  return after;
}
export function workshopFingerprintInput(operation:"create"|"patch"|"cancel",target:string|null,expectedVersion:number|null,patch:WorkshopPatch):string {
  const ordered=Object.fromEntries(workshopFieldKeys.filter(k=>Object.hasOwn(patch,k)).map(k=>[k,patch[k]]));
  return JSON.stringify({operation,target,expectedVersion,patch:ordered});
}
