// PAP-2454: shared source-only config validation, not host admission.
import type {PersonViewSelection} from "../../modules/access-control/application/person-view-eligibility";
type Surface=PersonViewSelection["surface"];
export type StagingPersonViewOrigins=Readonly<Record<Surface,string>>;
export const stagingPersonViewSurfaces=["BO","TOS","PINER"] as const;
const ordinary=new Set(["ho.staging.pinohouse.art","bo.staging.pinohouse.art","tos.staging.pinohouse.art","app.staging.pinohouse.art","piner.staging.pinohouse.art","staging.pinohouse.art"]);
function targetOrigin(value:unknown):boolean{
  try{
    if(typeof value!=="string")return false;
    const url=new URL(value);
    return url.protocol==="https:"&&url.port===""&&url.origin===value&&!ordinary.has(url.hostname)&&/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.staging\.pinohouse\.art$/.test(url.hostname);
  }catch{return false;}
}
export function parseStagingPersonViewOrigins(value:unknown):StagingPersonViewOrigins|null{
  if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).sort().join(",")!=="BO,PINER,TOS")return null;
  const row=value as Record<string,unknown>;
  const {BO,TOS,PINER}=row;
  if(typeof BO!=="string"||typeof TOS!=="string"||typeof PINER!=="string"||
    ![BO,TOS,PINER].every(targetOrigin)||new Set([BO,TOS,PINER]).size!==3)return null;
  return Object.freeze({BO,TOS,PINER});
}
