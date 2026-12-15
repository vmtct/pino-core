/** PAP-2794 / PAP-2787 source-only review candidate.
 * No runtime mount or database mutation. Both manifest and expected digest
 * must come from a separately admitted server-side batch authority, not the request.
 */
import type {RequestContext} from "../src/app/request-context";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";
import {isCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {pinoLocalDate} from "../src/platform/time/pino-calendar";

export interface HistoricalImportSource {
 readonly sourceKey:string; readonly centerId:CanonicalId<"center">;
 readonly studentProfileId:CanonicalId<"student_profile">; readonly pathProgramId:CanonicalId<"path_program">;
 readonly contractualStartsOn:string; readonly contractualEndsOn:string; readonly serviceStartsOn:string;
 readonly cadence:number; readonly commercialReference:string|null;
 readonly sourceNote:string|null; readonly sourceBillReference:string|null;
 readonly sourceDigest:string; readonly intent:"ACTIVE_VERIFIED_CONTRACT";
}
export interface HistoricalImportManifest {
 readonly approvalReference:string; readonly actorId:CanonicalId<"access_user">;
 readonly centerId:CanonicalId<"center">; readonly entries:readonly HistoricalImportSource[];
}
type NativeAccess=Pick<AccessService,"hasFounderCenterAuthority"|"authorizeSurface"|"authorize">;
const hex64=/^[a-f0-9]{64}$/;
const notionKey=/^[a-f0-9]{32}$/;
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Historical import manifest is invalid",category:"validation",httpStatus:400});}
function denied():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Historical import batch is not admitted for this native actor and Center",category:"forbidden",httpStatus:403});}
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"Historical import source is not an eligible date-effective contract",category:"conflict",httpStatus:409});}
function validDate(date:string):boolean{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;
 const instant=new Date(date+"T00:00:00Z");
 return !Number.isNaN(instant.valueOf())&&instant.toISOString().slice(0,10)===date;
}
function sourceTuple(row:HistoricalImportSource){
 return [row.sourceKey,row.centerId,row.studentProfileId,row.pathProgramId,row.contractualStartsOn,row.contractualEndsOn,row.serviceStartsOn,row.cadence,row.commercialReference,row.sourceNote,row.sourceBillReference,row.sourceDigest,row.intent] as const;
}
export async function historicalManifestDigest(manifest:HistoricalImportManifest):Promise<string>{
 const tuples=manifest.entries.map(sourceTuple).sort((a,b)=>a[0].localeCompare(b[0]));
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([manifest.approvalReference,manifest.actorId,manifest.centerId,tuples])));
 return Array.from(new Uint8Array(digest),value=>value.toString(16).padStart(2,"0")).join("");
}
export async function admitHistoricalImportSourceDraft(
 context:RequestContext,access:NativeAccess,principal:AccessPrincipal,
 selectedCenter:CanonicalId<"center">,sourceKey:string,
 trustedManifest:HistoricalImportManifest,expectedManifestDigest:string,clock:()=>Date=()=>new Date(),
):Promise<Readonly<HistoricalImportSource & {batchApprovalReference:string;asOfLocalDate:string;manifestDigest:string}>>{
 const manifest:HistoricalImportManifest={approvalReference:trustedManifest.approvalReference,actorId:trustedManifest.actorId,centerId:trustedManifest.centerId,entries:trustedManifest.entries.map(row=>({...row}))};
 if(context.environment==="production"||context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId||context.actor.support||principal.externalProvider==="support"||manifest.actorId!==principal.userId||selectedCenter!==manifest.centerId)denied();
 if(!isCanonicalId(selectedCenter)||!isCanonicalId(manifest.actorId)||!manifest.approvalReference.trim()||manifest.approvalReference.length>200||!hex64.test(expectedManifestDigest)||!notionKey.test(sourceKey)||manifest.entries.length===0||new Set(manifest.entries.map(row=>row.sourceKey)).size!==manifest.entries.length)invalid();
 if(await historicalManifestDigest(manifest)!==expectedManifestDigest)denied();
 const row=manifest.entries.find(entry=>entry.sourceKey===sourceKey);
 if(!row||row.centerId!==selectedCenter)denied();
 if(!isCanonicalId(row.studentProfileId)||!isCanonicalId(row.pathProgramId)||!hex64.test(row.sourceDigest)||!Number.isSafeInteger(row.cadence)||row.cadence<1||
    !validDate(row.contractualStartsOn)||!validDate(row.contractualEndsOn)||!validDate(row.serviceStartsOn)||
    (row.commercialReference!==null&&(!row.commercialReference.trim()||row.commercialReference.length>200||row.commercialReference.startsWith("bill:")))||
    (row.sourceBillReference!==null&&(!row.sourceBillReference.trim()||row.sourceBillReference.length>255)))invalid();
 const asOf=pinoLocalDate(clock());
 // Proposed inclusive end-date policy; not a live policy change.
 if(row.intent!=="ACTIVE_VERIFIED_CONTRACT"||row.contractualStartsOn>row.serviceStartsOn||row.serviceStartsOn>asOf||asOf>row.contractualEndsOn)conflict();
 if(!await access.hasFounderCenterAuthority(principal,selectedCenter))denied();
 const resource={centerId:selectedCenter,pathId:row.pathProgramId};
 await access.authorizeSurface(principal,"BO",resource);
 await access.authorize(principal,"student.profile.view",{centerId:selectedCenter});
 await access.authorize(principal,"membership.subscription.view",resource);
 await access.authorize(principal,"membership.subscription.manage",resource);
 return Object.freeze({...row,batchApprovalReference:manifest.approvalReference,asOfLocalDate:asOf,manifestDigest:expectedManifestDigest});
}
