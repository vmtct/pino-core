/** PAP-2388 / PAP-2391: pure, unmounted consistency check of fresh server facts.
 * Neither scope candidates nor this projection confer access. Query-time authority,
 * current publication lookup and protected byte verification remain mandatory.
 */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import type {AfterschoolScopeCandidate} from "./member-portfolio-scope-candidate";
import type {MyTimeSelfScopeCandidate} from "../../identity/application/mytime-post-self-scope-candidate";
type Scope=AfterschoolScopeCandidate|MyTimeSelfScopeCandidate;
type Media=Readonly<{postId:string;editorialVersion:number;submittedVersion:number;position:number;sourcePosition:number;attachmentId:string;attachmentVersion:number;assetId:string;sourceAttachmentId:string;sourceAttachmentVersion:number;sourceAssetId:string}>;
export type PublicationFacts=Readonly<{postId:string;personId:string;studentId:string|null;centerId:string;programKey:string;submittedVersion:number;editorialVersion:number;caption:string;occurredAt:string;media:readonly Media[]}>;
function version(n:number){return Number.isSafeInteger(n)&&n>=2;}
function canonical(scope:Scope,p:PublicationFacts|null){
 if(!p||![p.postId,p.personId,p.centerId].every(isCanonicalId)||p.personId!==scope.personId||p.centerId!==scope.centerId||p.programKey!==scope.programKey||
 !version(p.submittedVersion)||!version(p.editorialVersion)||p.editorialVersion<=p.submittedVersion||
 (scope.programKey==="AFTERSCHOOL"?p.studentId!==scope.studentId||!isCanonicalId(scope.studentId):p.studentId!==null||p.postId!==scope.postId)||
 !p.caption.trim()||p.caption.length>2000||!Number.isFinite(Date.parse(p.occurredAt))||p.media.length<1||p.media.length>5)return null;
 const attachments=new Set<string>(),assets=new Set<string>(),positions=new Set<number>();
 const media=p.media.map((m,i)=>{
  if(m.postId!==p.postId||m.editorialVersion!==p.editorialVersion||m.submittedVersion!==p.submittedVersion||
  m.position!==i+1||!Number.isSafeInteger(m.sourcePosition)||m.sourcePosition<1||m.sourcePosition>5||positions.has(m.sourcePosition)||
  !isCanonicalId(m.attachmentId)||!isCanonicalId(m.assetId)||!version(m.attachmentVersion)||attachments.has(m.attachmentId)||assets.has(m.assetId)||
  m.sourceAttachmentId!==m.attachmentId||m.sourceAttachmentVersion!==m.attachmentVersion||m.sourceAssetId!==m.assetId)return null;
  positions.add(m.sourcePosition);attachments.add(m.attachmentId);assets.add(m.assetId);
  return [m.position,m.sourcePosition,m.attachmentId,m.attachmentVersion,m.assetId] as const;
 });
 if(media.some(m=>m===null))return null;
 return JSON.stringify([p.postId,p.personId,p.studentId,p.centerId,p.programKey,p.submittedVersion,p.editorialVersion,p.caption,p.occurredAt,media]);
}
/** A null fresh current-publication result (including Hide) always denies. */
export function stablePortfolioPublicationCandidate(beforeScope:Scope,before:PublicationFacts|null,afterScope:Scope,after:PublicationFacts|null){
 const a=canonical(beforeScope,before),b=canonical(afterScope,after);
 if(!a||!b||a!==b||!after)return null;
 return Object.freeze({postId:after.postId,editorialVersion:after.editorialVersion,caption:after.caption,occurredAt:after.occurredAt,
 media:Object.freeze(after.media.map(m=>Object.freeze({attachmentId:m.attachmentId,position:m.position})))});
}