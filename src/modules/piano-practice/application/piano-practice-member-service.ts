import type { StudentProfileId } from "../../identity/domain/student-profile";
import type { PianoContentAccessService } from "../../member-content/application/piano-content-access-service";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { PracticePageId, PracticeResourceId } from "../domain/piano-practice";
import type { PianoPracticeService } from "./piano-practice-service";

export type PracticeMediaRole="SHEET"|"WORKSHEET";

export class PianoPracticeMemberService {
  constructor(private readonly practice:Pick<PianoPracticeService,"getPublished">,private readonly access:Pick<PianoContentAccessService,"resolvePianoContentAccess">){}

  async read(studentId:StudentProfileId,resourceId:PracticeResourceId,effectiveAt:string){
    const detail=await dependencyRead(()=>this.practice.getPublished(resourceId)),version=detail.currentPublished!;
    const decision=await dependencyRead(()=>this.access.resolvePianoContentAccess({studentProfileId:studentId,pianoRepertoireItemId:detail.pianoRepertoireItemId,effectiveAt}));
    requireViewer(decision.capabilities,version.pages.some(page=>page.order>1));
    return{resourceId:detail.id,pathProgramId:detail.pathProgramId,pianoRepertoireItemId:detail.pianoRepertoireItemId,family:detail.family,
      version:{id:version.id,number:version.versionNumber,title:version.title,formatDefinition:version.formatDefinition,publishedAt:version.publishedAt},
      pages:version.pages.map(page=>({id:page.id,order:page.order,sheetMediaPath:mediaPath(studentId,detail.id,page.id,"SHEET"),worksheetMediaPath:page.worksheetMediaAssetId&&decision.capabilities.LEFT_HAND_GUIDANCE==="ALLOWED"?mediaPath(studentId,detail.id,page.id,"WORKSHEET"):null}))};
  }
  async mediaAsset(studentId:StudentProfileId,resourceId:PracticeResourceId,pageId:PracticePageId,role:PracticeMediaRole,effectiveAt:string):Promise<CanonicalId<"media_asset">>{
    const detail=await dependencyRead(()=>this.practice.getPublished(resourceId)),version=detail.currentPublished!,page=version.pages.find(value=>value.id===pageId);if(!page)notFound();
    const decision=await dependencyRead(()=>this.access.resolvePianoContentAccess({studentProfileId:studentId,pianoRepertoireItemId:detail.pianoRepertoireItemId,effectiveAt}));
    if(decision.capabilities.OPEN_VIEWER!=="ALLOWED"||decision.capabilities[page.order===1?"PAGE_1":"LATER_PAGES"]!=="ALLOWED")forbidden();
    if(role==="SHEET")return page.sheetMediaAssetId;
    if(decision.capabilities.LEFT_HAND_GUIDANCE!=="ALLOWED"||!page.worksheetMediaAssetId)notFound();
    return page.worksheetMediaAssetId;
  }
}

function requireViewer(capabilities:Awaited<ReturnType<PianoContentAccessService["resolvePianoContentAccess"]>>["capabilities"],hasLaterPages:boolean){
  if(capabilities.OPEN_VIEWER!=="ALLOWED"||capabilities.PAGE_1!=="ALLOWED"||(hasLaterPages&&capabilities.LATER_PAGES!=="ALLOWED"))forbidden();
}
async function dependencyRead<T>(read:()=>Promise<T>):Promise<T>{try{return await read();}catch(cause){if(cause instanceof DomainError&&cause.category!=="infrastructure")throw cause;dependencyUnavailable(cause);}}
function mediaPath(studentId:StudentProfileId,resourceId:PracticeResourceId,pageId:PracticePageId,role:PracticeMediaRole){return`/v1/member/students/${studentId}/piano/practice-resources/${resourceId}/pages/${pageId}/media/${role}`;}
function forbidden():never{throw new DomainError({code:ErrorCode.PracticeForbidden,message:"Practice resource is not available to this learner",category:"forbidden",httpStatus:403});}
function notFound():never{throw new DomainError({code:ErrorCode.NotFound,message:"Published Practice page or media was not found",category:"not_found",httpStatus:404});}
function dependencyUnavailable(cause:unknown):never{throw new DomainError({code:ErrorCode.PracticeDependencyUnavailable,message:"Practice authorization or persistence dependency is unavailable",category:"infrastructure",httpStatus:503,retryable:true,cause});}
