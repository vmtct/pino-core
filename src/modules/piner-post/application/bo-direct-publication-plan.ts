/** PAP-2472: pure atomic direct-publication plan for server-owned facts.
 * Not authority, storage verification, a database write or a receipt.
 * Only an admitted BO command may commit both snapshots in one transaction.
 */
import {planEditorialTransition,type EditorialMedia,type EditorialScope,type EditorialStatus} from "./post-editorial-contract";

export type DirectPublicationDraft=Readonly<{
 scope:EditorialScope;status:EditorialStatus;version:number;caption:string;
}>;
export function planBoDirectPublication(
 draft:DirectPublicationDraft,expectedVersion:number,orderedIds:readonly string[],
 verifiedMedia:readonly EditorialMedia[],
){
 if(draft.status!=="DRAFT"||!Number.isSafeInteger(expectedVersion)||expectedVersion<1||
    expectedVersion!==draft.version||expectedVersion>Number.MAX_SAFE_INTEGER-2||
    !Array.isArray(orderedIds)||orderedIds.length<1||orderedIds.length>5||
    orderedIds.length!==verifiedMedia.length||
    orderedIds.some((id,i)=>id!==verifiedMedia[i]?.attachmentId))return null;
 const scope=Object.freeze({...draft.scope}),submittedVersion=expectedVersion+1;
 const media=Object.freeze(verifiedMedia.map(m=>Object.freeze({...m})));
 const submission=Object.freeze({scope,submittedVersion,media});
 const plan=planEditorialTransition(
  {scope,status:"PENDING_APPROVAL",version:submittedVersion,submittedVersion,publishedVersion:null},
  {action:"PUBLISH",expectedVersion:submittedVersion},
  submission,{...submission,caption:draft.caption},
 );
 if(!plan?.publication)return null;
 return Object.freeze({expectedVersion,submission,publication:plan.publication});
}
