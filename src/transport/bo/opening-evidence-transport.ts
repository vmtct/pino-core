import {ClassClosing} from "../../modules/delivery/application/class-closing";
import {checklistRuntimeMode} from "../../modules/delivery/application/checklist-runtime-mode";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {WorkforceStaffMemberAccessProofProvider} from "../../modules/workforce/application/staff-member-access-proof-provider";
import {OpeningEvidenceReadService,type OpeningEvidenceList} from "../../modules/delivery/application/opening-evidence-read-service";
import {OpeningEvidenceEventStore,type EvidenceScope} from "../../modules/delivery/application/opening-evidence-event-store";
import {readVerifiedOpeningPhoto} from "../../modules/delivery/application/read-verified-opening-photo";
import {ClassChecklistMediaPolicy} from "../../modules/delivery/application/class-checklist-media-policy";
import {ClassChecklistHistoryReader} from "../../modules/delivery/application/class-checklist-history-reader";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId} from "../../platform/ids/canonical-id";
import {validateIsoDate} from "../../modules/operating-cycle/domain/operating-cycle";
import type {BoAccessRequest} from "./bo-transport";
const view="delivery.opening_evidence.view",review="delivery.opening_evidence.review";
function bad():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid opening evidence request",category:"validation",httpStatus:400});}
function deny():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Opening evidence review denied",category:"forbidden",httpStatus:403});}
function missing():never{throw new DomainError({code:ErrorCode.NotFound,message:"Opening evidence unavailable",category:"not_found",httpStatus:404});}
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"EVIDENCE_VERSION_OR_REVIEW_CONFLICT",category:"conflict",httpStatus:409});}
const id=(x:unknown)=>{if(typeof x!=="string"||!isCanonicalId(x))bad();return x;};
const ok=(data:unknown)=>({status:200,body:{data}});
export async function dispatchBoOpeningEvidence(env:Env,access:AccessService,principal:AccessPrincipal,req:BoAccessRequest){
 const url=new URL(req.path.replace(/^\/+/,""),"https://internal.invalid/");
 const parts=url.pathname.replace(/^\/+|\/+$/g,"").split("/");
 if(parts[0]!=="opening-evidence")return null;
 const method=req.method.toUpperCase();
 const list=parts.length===1&&method==="GET", detail=parts.length===3&&method==="GET",
   photo=parts.length===5&&parts[3]==="photo"&&method==="GET", decide=parts.length===4&&parts[3]==="review"&&method==="POST";
 const isClosing=parts[1]==="CLASS"&&parts[3]==="closing";
 if(!isClosing&&!list&&!detail&&!photo&&!decide)missing();
 const centerId=parseCanonicalId<"center">(id(req.resource?.centerId));
 const input=url.searchParams;
 const allowed=list?["phase","unclosed","offset","limit","status","subjectType","search","startDate","endDate"]:[];
 for(const k of input.keys())if(!allowed.includes(k)||input.getAll(k).length!==1)bad();
 if(!(isClosing&&method==="POST")&&!decide&&req.body!==undefined)bad();
 const authorize=async(permission:string)=>{
   const current=await access.validatePrincipal(principal);
   await access.authorizeSurface(current,"BO",{centerId});
   await access.authorize(current,permission,{centerId});
   if(!await env.DB.prepare("SELECT 1 present FROM centers WHERE id=? AND status='active'").bind(centerId).first())missing();
   return current;
 };
 const reviewer=async()=>{
   const current=await authorize(review);
   if(!current.staffMemberId){
     if(!await access.hasFounderCenterAuthority(current,centerId))deny();
     return {staffId:null,userId:current.userId};
   }
   const proof=await new WorkforceStaffMemberAccessProofProvider(env.DB).getProof(current.staffMemberId);
   if(!proof?.active||proof.staffMemberId!==current.staffMemberId)deny();
   return {staffId:current.staffMemberId,userId:current.userId};
 };
 await authorize(view);
 if(parts[1]==="CLASS"&&parts[3]==="closing"){
   if(checklistRuntimeMode(env)!=="CHECKLIST_V1")deny();
   const scope={centerId,openingReceiptId:id(parts[2])};
   const closing=new ClassClosing(env,scope);
   await authorize("delivery.class_closing.view");
   if(parts.length===4&&method==="GET"){
     const data=await closing.presentation();
     let canReview=false;
     if(data?.status==="PENDING"){
       try{const actor=await reviewer();await authorize("delivery.class_closing.review");canReview=actor.staffId!==data.closedBy}
       catch(e){if(!(e instanceof DomainError&&e.httpStatus===403))throw e}
     }
     await authorize("delivery.class_closing.view");return ok(data?{...data,canReview}:null);
   }
   if(parts.length===6&&parts[4]==="photo"&&method==="GET"){
     const data=await closing.photo(id(parts[5]));await authorize("delivery.class_closing.view");return ok(data);
   }
   if(parts.length===5&&parts[4]==="review"&&method==="POST"){
     const actor=await reviewer();
     await authorize("delivery.class_closing.review");
     if(!req.body||typeof req.body!=="object"||Array.isArray(req.body))bad();
     return ok(await closing.review(actor,req.body as Record<string,unknown>));
   }
   missing();
 }
 const reads=new OpeningEvidenceReadService(env.DB);
 const bucket=env.MEMBER_MEDIA??null,identity=env.MEMBER_MEDIA_BUCKET_IDENTITY??null;
 const events=new OpeningEvidenceEventStore(env.DB,bucket,identity);
 if(list||detail){
   let admittedReviewer:Awaited<ReturnType<typeof reviewer>>|null=null;
   try{admittedReviewer=await reviewer();}catch(e){if(!(e instanceof DomainError&&e.httpStatus===403))throw e;}
   if(list){
     const numeric=(k:string,d:number)=>{const val=input.get(k);if(val===null)return d;if(!/^\d+$/.test(val))bad();return Number(val);};
     const status=input.get("status"),subjectType=input.get("subjectType"),search=input.get("search"),
       start=input.get("startDate"),end=input.get("endDate");
     if(status!==null&&status!=="PENDING"&&status!=="APPROVED"&&status!=="REJECTED")bad();
     if(subjectType!==null&&subjectType!=="CLASS"&&subjectType!=="RECEPTION")bad();
     if(start)validateIsoDate(start,"startDate");if(end)validateIsoDate(end,"endDate");if(start&&end&&start>end)bad();
     const offset=numeric("offset",0),limit=numeric("limit",25);
     if(!Number.isSafeInteger(offset)||offset>100000||!Number.isSafeInteger(limit)||limit<1||limit>50||(search?.length??0)>120)bad();
     const phase=input.get("phase"),unclosed=input.get("unclosed");
     if(phase!==null&&phase!=="BOTH"&&phase!=="OPENING"&&phase!=="CLOSING")bad();
     if(unclosed!==null&&(!phase||phase==="OPENING"||!["UNCLOSED","OVERDUE"].includes(unclosed)))bad();
     if(phase){if(checklistRuntimeMode(env)!=="CHECKLIST_V1")deny();await authorize("delivery.class_closing.view");}
     const query:OpeningEvidenceList={...(phase?{phase}:{}),...(unclosed==="UNCLOSED"||unclosed==="OVERDUE"?{unclosed}:{}),centerId,offset,limit,...(status?{status}:{}),...(subjectType?{subjectType}:{}),
       ...(search?{search}:{}),...(start?{startDate:start}:{}),...(end?{endDate:end}:{})};
     return ok(await reads.list(query,admittedReviewer?.staffId??null,Boolean(admittedReviewer&&admittedReviewer.staffId===null)));
   }
   if(parts[1]!=="CLASS"&&parts[1]!=="RECEPTION")bad();
   const result=await reads.detail({subjectType:parts[1],openingReceiptId:id(parts[2]),centerId},admittedReviewer?.staffId??null,Boolean(admittedReviewer&&admittedReviewer.staffId===null));
   if(!result)missing();
   if(parts[1]==="CLASS"){
     const checklist=await new ClassChecklistHistoryReader(env.DB).readAdmitted(centerId,id(parts[2]));
     if(!checklist)missing();
     if(checklist.kind==="CHECKLIST"&&checklist.version!==result.row.version)conflict();
     return ok({...result,checklist:checklist.kind==="CHECKLIST"?checklist:null});
   }
   return ok(result);
 }
 if(parts[1]!=="CLASS"&&parts[1]!=="RECEPTION")bad();
 const scope:EvidenceScope={subjectType:parts[1],openingReceiptId:id(parts[2]),centerId};
 if(photo){
   const assetId=id(parts[4]);
   const admission=scope.subjectType==="CLASS"?await new ClassChecklistMediaPolicy(env.DB).photoAdmitted({...scope,subjectType:"CLASS"},assetId):null;
   if(scope.subjectType==="CLASS"&&!admission)missing();
   const record=await events.photoRecordForAuthorizedCenter(scope,assetId);
   if(!record)missing();
   const bytes=await readVerifiedOpeningPhoto(record,bucket,identity,admission?.kind==="CHECKLIST"?admission.binding:undefined);if(!bytes)missing();
   await authorize(view);
   const raw=new Uint8Array(bytes.bytes);let binary="";
   for(let i=0;i<raw.length;i+=8192)binary+=String.fromCharCode(...raw.subarray(i,i+8192));
   return ok({mimeType:bytes.mimeType,base64:btoa(binary)});
 }
 const actor=await reviewer();
 if(!req.body||typeof req.body!=="object"||Array.isArray(req.body))bad();
 const body=req.body as Record<string,unknown>;
 if(Object.keys(body).some(k=>!["expectedVersion","roundId","verdict","reason","requestKey"].includes(k)))bad();
 const {expectedVersion,verdict,reason}=body;
 if(typeof expectedVersion!=="number"||!Number.isSafeInteger(expectedVersion)||expectedVersion<1||
   (verdict!=="APPROVED"&&verdict!=="REJECTED")||(reason!==undefined&&typeof reason!=="string")||
   (typeof reason==="string"&&reason.trim().length>1000)||(verdict==="REJECTED"&&(typeof reason!=="string"||reason.trim().length<8)))bad();
 try{
   const saved=await events.reviewAdmitted(scope,{...actor,effectiveCenterId:centerId},{expectedVersion,roundId:id(body.roundId),
     requestKey:id(body.requestKey),verdict,...(typeof reason==="string"?{reason}:{}),occurredAt:new Date().toISOString()});
   if(!saved)conflict();
   return ok({outcome:saved.outcome,event:{version:saved.event.version,round_id:saved.event.round_id,verdict:saved.event.verdict}});
 }catch(e){if(e instanceof Error&&(e.message==="EVIDENCE_IDEMPOTENCY_CONFLICT"||e.message==="EVIDENCE_VERSION_CONFLICT"))conflict();throw e;}
}
