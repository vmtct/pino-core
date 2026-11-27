/** PAP-2388/PAP-2391: pure consistency proof for a selected current publication attachment.
 * Fresh server-owned scope, publication and storage facts are mandatory. This does
 * not authorize access, verify bytes, call storage or mount a member endpoint.
 */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {POST_MEDIA_MAX_BYTES,type VerifiedPostImage} from "./post-image-integrity";
import {stablePortfolioPublicationCandidate,type PublicationFacts} from "./member-portfolio-publication-candidate";
import type {AfterschoolScopeCandidate} from "./member-portfolio-scope-candidate";
import type {MyTimePortfolioPersonScope} from "../../identity/application/mytime-portfolio-person-session-scope";
type Scope=AfterschoolScopeCandidate|MyTimePortfolioPersonScope;
type Pin=Readonly<{
 postId:string;personId:string;centerId:string;studentId:string|null;programKey:string;
 editorialVersion:number;submittedVersion:number;position:number;sourcePosition:number;
 attachmentId:string;attachmentVersion:number;assetId:string;attachmentState:string;
 bucket:string;objectKey:string;mimeType:string;byteSize:number;checksumSha256:string;
 storageEtag:string;storageVersion:string;provider:string;deliveryClass:string;assetStatus:string;
 assetBucket:string;assetObjectKey:string;assetMimeType:string;assetByteSize:number;assetChecksumSha256:string;
}>;
type Snapshot=Readonly<{scope:Scope;publication:PublicationFacts|null;pin:Pin|null}>;
type Request=Readonly<{postId:string;editorialVersion:number;attachmentId:string}>;
function validMime(m:string):m is VerifiedPostImage["mimeType"]{return m==="image/png"||m==="image/jpeg"||m==="image/webp";}
function canonical(request:Request,expectedBucket:string,s:Snapshot){
 const p=s.publication,r=s.pin;
 if(!p||!r||![request.postId,request.attachmentId].every(isCanonicalId)||!Number.isSafeInteger(request.editorialVersion)||
  request.postId!==p.postId||request.editorialVersion!==p.editorialVersion||
  r.postId!==p.postId||r.personId!==p.personId||r.centerId!==p.centerId||r.studentId!==p.studentId||r.programKey!==p.programKey||
  r.editorialVersion!==p.editorialVersion||r.submittedVersion!==p.submittedVersion||r.attachmentId!==request.attachmentId)return null;
 const media=p.media.filter(m=>m.attachmentId===request.attachmentId),m=media[0];
 if(media.length!==1||!m||r.position!==m.position||r.sourcePosition!==m.sourcePosition||r.attachmentVersion!==m.attachmentVersion||
  r.assetId!==m.assetId||r.attachmentState!=="READY"||r.provider!=="r2"||r.deliveryClass!=="PROTECTED_MEMBER"||r.assetStatus!=="ready"||
  expectedBucket.length<3||expectedBucket.length>64||r.bucket!==expectedBucket||r.assetBucket!==r.bucket||
  r.objectKey!=="piner/posts/"+r.attachmentId||r.assetObjectKey!==r.objectKey||
  !validMime(r.mimeType)||r.assetMimeType!==r.mimeType||!Number.isSafeInteger(r.byteSize)||r.byteSize<1||r.byteSize>POST_MEDIA_MAX_BYTES||
  r.assetByteSize!==r.byteSize||! /^[0-9a-f]{64}$/.test(r.checksumSha256)||r.assetChecksumSha256!==r.checksumSha256||
  !r.storageEtag||!r.storageVersion)return null;
 return JSON.stringify([r.postId,r.personId,r.centerId,r.studentId,r.programKey,r.editorialVersion,r.submittedVersion,r.position,r.sourcePosition,r.attachmentId,r.attachmentVersion,r.assetId,r.bucket,r.objectKey,r.mimeType,r.byteSize,r.checksumSha256,r.storageEtag,r.storageVersion]);
}
/** Returns internal pin evidence only; never send this descriptor to a member. */
export function stablePublicationMediaPin(request:Request,expectedBucket:string,before:Snapshot,after:Snapshot){
 if(!stablePortfolioPublicationCandidate(before.scope,before.publication,after.scope,after.publication))return null;
 const a=canonical(request,expectedBucket,before),b=canonical(request,expectedBucket,after),r=after.pin;
 if(!a||a!==b||!r||!validMime(r.mimeType))return null;
 return Object.freeze({attachmentId:r.attachmentId,expected:Object.freeze({mimeType:r.mimeType,byteSize:r.byteSize,checksumSha256:r.checksumSha256}),
  pin:Object.freeze({etag:r.storageEtag,version:r.storageVersion})});
}