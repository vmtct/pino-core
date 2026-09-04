import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { MediaAssetService } from "../../media/application/media-asset-service";
import type { PianoPracticeService } from "../../piano-practice/application/piano-practice-service";
import type { PracticePageId, PracticeResourceId, PracticeResourceVersionId } from "../../piano-practice/domain/piano-practice";

export type SyllabusRichContent={type:"doc";content:unknown[]};
export interface PublishedPracticePageRef{practiceResourceId:PracticeResourceId;practiceResourceVersionId:PracticeResourceVersionId;practicePageId:PracticePageId}

export function normalizeRichContent(value:unknown):SyllabusRichContent{
  if(!isRecord(value)||value.type!=="doc"||!Array.isArray(value.content)||value.content.length===0)invalid("Profile rich content must be one non-empty structured document");
  let json:string;try{json=JSON.stringify(value);}catch{invalid("Profile rich content must be JSON serializable");}
  if(json.length>65536||/<script\b|javascript:/i.test(json))invalid("Profile rich content is outside the bounded 64 KiB structured-content contract");
  return JSON.parse(json) as SyllabusRichContent;
}
export function normalizeToolTags(values:string[]):string[]{
  if(!Array.isArray(values)||values.length>32)invalid("Profile tool tags exceed the bounded limit");
  const normalized=values.map(value=>typeof value==="string"?value.trim().replace(/\s+/g," "):"");
  if(normalized.some(value=>!value||value.length>80)||new Set(normalized.map(value=>value.toLocaleLowerCase("vi"))).size!==normalized.length)invalid("Profile tool tags are invalid or duplicated");
  return normalized;
}
export function normalizeWorksheetIds(values:CanonicalId<"media_asset">[]):CanonicalId<"media_asset">[]{
  if(!Array.isArray(values)||values.length>20||new Set(values).size!==values.length)invalid("Worksheet Media references must contain at most 20 unique IDs");
  return[...values];
}
export async function requireReadyWorksheets(media:Pick<MediaAssetService,"get">,ids:CanonicalId<"media_asset">[],required:boolean):Promise<void>{
  if(required&&(ids.length<1||ids.length>20))invalid("At least one and at most 20 worksheet Media references are required");
  for(const id of ids){let asset;try{asset=await media.get(id);}catch(cause){dependency("Media validation is unavailable",cause);}if(!asset||asset.status!=="ready"||asset.deliveryClass!=="PROTECTED_MEMBER"||!(["application/pdf","image/png","image/jpeg","image/webp"] as string[]).includes(asset.mimeType))invalid("Worksheet references must be ready protected-member PDF or image Media assets");}
}
export async function requirePublishedPracticePage(practice:Pick<PianoPracticeService,"version"|"getResource">,ref:PublishedPracticePageRef):Promise<void>{
  let resource,version;try{[resource,version]=await Promise.all([practice.getResource(ref.practiceResourceId),practice.version(ref.practiceResourceVersionId)]);}catch(cause){dependency("Piano Practice validation is unavailable",cause);}
  if(!version||version.status!=="PUBLISHED"||version.resourceId!==ref.practiceResourceId||resource.id!==ref.practiceResourceId||!version.pages.some(page=>page.id===ref.practicePageId&&page.versionId===ref.practiceResourceVersionId))invalid("Profile requires one exact certificate-verified published Practice resource/version/page relation");
}
export function invalid(message:string):never{throw new DomainError({code:ErrorCode.SyllabusPublishInvalid,message,category:"validation",httpStatus:400});}
export function stale(label:string):never{throw new DomainError({code:ErrorCode.SyllabusProfileStaleRevision,message:`${label} profile revision is stale`,category:"conflict",httpStatus:409});}
export function dependency(message:string,cause?:unknown):never{throw new DomainError({code:ErrorCode.SyllabusProfileDependencyUnavailable,message,category:"infrastructure",httpStatus:503,retryable:true,cause});}
function isRecord(value:unknown):value is Record<string,unknown>{return typeof value==="object"&&value!==null&&!Array.isArray(value);}
