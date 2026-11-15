/** PAP-1668 / PAP-1665 PLT-ATTR — internal value contract, no persistence or admission. */
import { AttributeContractError, type DefinitionDraft } from "./attribute-definition-contract";

export type AttributeJson = null | boolean | number | string | AttributeJson[] | { [key:string]: AttributeJson };
export type AttributeValue = string | number | boolean | string[] | { [key:string]: AttributeJson };
type ValueDefinition = Pick<DefinitionDraft,"valueType"|"required"|"options">;
const fail = (code = "ATTRIBUTE_VALUE_INVALID"): never => { throw new AttributeContractError(code,422); };
const plain = (x:unknown): x is Record<string,unknown> =>
 x !== null && typeof x === "object" && !Array.isArray(x) &&
 (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
const forbidden = new Set(["__proto__","constructor","prototype"]);

function dateValid(s:string):boolean {
 if(!/^\d{4}-\d{2}-\d{2}$/.test(s) || s.startsWith("0000")) return false;
 const d = new Date(s+"T00:00:00.000Z");
 return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10)===s;
}
function datetimeValid(s:string):boolean {
 const m=/^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.exec(s);
 return !!m && dateValid(m[1]!) && Number.isFinite(Date.parse(s));
}
function arrayMembers(value:unknown[],limit:number):unknown[] {
 if(value.length>limit||Object.keys(value).length!==value.length||Object.getOwnPropertySymbols(value).length)return fail();
 const out:unknown[]=[];
 for(let i=0;i<value.length;i++){
  const descriptor=Object.getOwnPropertyDescriptor(value,String(i));
  if(!descriptor||!("value" in descriptor))return fail();
  out.push(descriptor.value);
 }
 return out;
}
function jsonTree(value:unknown, depth:number, budget:{count:number}, seen:Set<object>):AttributeJson {
 if(++budget.count>1024 || depth>16) return fail("ATTRIBUTE_JSON_COMPLEXITY");
 if(value===null || typeof value==="string" || typeof value==="boolean") return value;
 if(typeof value==="number" && Number.isFinite(value)) return value;
 if(value===null || typeof value!=="object" || seen.has(value)) return fail();
 seen.add(value);
 try {
  if(Array.isArray(value)) {
   return arrayMembers(value,1024).map(v=>jsonTree(v,depth+1,budget,seen));
  }
  if(!plain(value) || Object.getOwnPropertySymbols(value).length) return fail();
  const result:Record<string,AttributeJson>={};
  for(const key of Object.keys(value)) {
   const descriptor=Object.getOwnPropertyDescriptor(value,key);
   if(forbidden.has(key)||!descriptor||!("value" in descriptor)) return fail();
   result[key]=jsonTree(descriptor.value,depth+1,budget,seen);
  }
  return result;
 } finally {seen.delete(value);}
}

/** Missing or null is not a stored value. Absence/clear/default policy belongs to the later command. */
export function parseAttributeValue(def:ValueDefinition, raw:unknown):AttributeValue {
 let value:AttributeValue;
 switch(def.valueType) {
 case "text":
  if(typeof raw!=="string" || (def.required && !raw.trim())) return fail();
  value=raw;break;
 case "number":
  if(typeof raw!=="number" || !Number.isFinite(raw)) return fail();
  value=raw;break;
 case "boolean":
  if(typeof raw!=="boolean") return fail();
  value=raw;break;
 case "date":
  if(typeof raw!=="string" || !dateValid(raw)) return fail();
  value=raw;break;
 case "datetime":
  if(typeof raw!=="string" || !datetimeValid(raw)) return fail();
  value=raw;break;
 case "select":
  if(typeof raw!=="string" || !def.options.includes(raw)) return fail();
  value=raw;break;
 case "multiselect": {
  if(!Array.isArray(raw)||raw.length>50||(def.required&&raw.length===0)||Object.keys(raw).length!==raw.length) return fail();
  const choices: string[]=[];
  for(const v of arrayMembers(raw,50)) {
   if(typeof v!=="string"||!def.options.includes(v)||choices.includes(v)) return fail();
   choices.push(v);
  }
  value=choices;break;
 }
 case "json":
  if(!plain(raw)) return fail();
  value=jsonTree(raw,0,{count:0},new Set()) as Record<string,AttributeJson>;break;
 default:return fail();
 }
 if(new TextEncoder().encode(JSON.stringify(value)).byteLength>8192) return fail("ATTRIBUTE_VALUE_TOO_LARGE");
 return value;
}
