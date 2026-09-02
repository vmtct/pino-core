import type { StudentProfileId } from "../../identity/domain/student-profile";
import type { PianoContentAccessService } from "../../member-content/application/piano-content-access-service";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { PracticePageId, PracticeResourceId } from "../domain/piano-practice";
import type { PracticePublicationMediaSeal } from "./practice-publication-certificate";
import type { PianoPracticeService } from "./piano-practice-service";

export type PracticeMediaRole="SHEET"|"WORKSHEET";

export class PianoPracticeMemberService {
  constructor(private readonly practice:Pick<PianoPracticeService,"getPublished"|"publishedMediaSeal">,private readonly access:Pick<PianoContentAccessService,"resolvePianoContentAccess">){}

  async read(studentId:StudentProfileId,resourceId:PracticeResourceId,effectiveAt:string){
    const detail=await dependencyRead(()=>this.practice.getPublished(resourceId)),version=detail.currentPublished!;
    const decision=await dependencyRead(()=>this.access.resolvePianoContentAccess({studentProfileId:studentId,pianoRepertoireItemId:detail.pianoRepertoireItemId,effectiveAt}));
    requireViewer(decision.capabilities,version.pages.some(page=>page.order>1));
    return{resourceId:detail.id,pathProgramId:detail.pathProgramId,pianoRepertoireItemId:detail.pianoRepertoireItemId,family:detail.family,
      version:{id:version.id,number:version.versionNumber,title:version.title,formatDefinition:version.formatDefinition,publishedAt:version.publishedAt},
      pages:version.pages.map(page=>({id:page.id,order:page.order,sheetMediaPath:mediaPath(studentId,detail.id,page.id,"SHEET"),worksheetMediaPath:page.worksheetMediaAssetId&&decision.capabilities.LEFT_HAND_GUIDANCE==="ALLOWED"?mediaPath(studentId,detail.id,page.id,"WORKSHEET"):null}))};
  }
  async mediaAsset(studentId:StudentProfileId,resourceId:PracticeResourceId,pageId:PracticePageId,role:PracticeMediaRole,effectiveAt:string):Promise<PracticePublicationMediaSeal>{
    const detail=await dependencyRead(()=>this.practice.getPublished(resourceId)),version=detail.currentPublished!,page=version.pages.find(value=>value.id===pageId);if(!page)notFound();
    const decision=await dependencyRead(()=>this.access.resolvePianoContentAccess({studentProfileId:studentId,pianoRepertoireItemId:detail.pianoRepertoireItemId,effectiveAt}));
    requireViewer(decision.capabilities,version.pages.some(value=>value.order>1));
    const expectedId=role==="SHEET"?page.sheetMediaAssetId:page.worksheetMediaAssetId;
    if(role==="WORKSHEET"&&(decision.capabilities.RIGHT_HAND_GUIDANCE!=="ALLOWED"||decision.capabilities.LEFT_HAND_GUIDANCE!=="ALLOWED"||!expectedId))notFound();
    if(!expectedId)notFound();
    const seal=await dependencyRead(()=>this.practice.publishedMediaSeal(resourceId,pageId,role));if(seal.mediaAssetId!==expectedId)notFound();return seal;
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
