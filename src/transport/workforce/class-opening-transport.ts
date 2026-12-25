import {ClassClosing} from "../../modules/delivery/application/class-closing";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {StaffCenterAssignmentReader} from "../../modules/access-control/application/staff-center-assignment";
import {WorkforceStaffMemberAccessProofProvider} from "../../modules/workforce/application/staff-member-access-proof-provider";
import {resolvePayrollVerifiedNames} from "../../modules/workforce/application/payroll-verified-name";
import {openingReviewAccountRecorded} from "../../modules/delivery/application/opening-review-attribution";
import {OccurrenceResolver} from "../../modules/delivery/application/occurrence-resolver";
import {ClassFirstOpeningStore,type ClassOpeningDenialReason} from "../../modules/delivery/application/class-first-opening-store";
import {ClassChecklistOpeningCommand} from "../../modules/delivery/application/class-checklist-opening-command";
import {ClassFirstOpeningCommand} from "../../modules/delivery/application/class-first-opening-command";
import {checklistRuntimeMode,permitsNewLegacyOpening} from "../../modules/delivery/application/checklist-runtime-mode";
import {OpeningChecklistConfigurationStore} from "../../modules/delivery/application/opening-checklist-configuration-store";
import {OpeningEvidenceEventStore,type EvidenceScope} from "../../modules/delivery/application/opening-evidence-event-store";
import {OpeningEvidenceCommand} from "../../modules/delivery/application/opening-evidence-command";
import {ClassChecklistMediaPolicy} from "../../modules/delivery/application/class-checklist-media-policy";
import {ClassChecklistCorrectionCommand} from "../../modules/delivery/application/class-checklist-correction-command";
import {ClassChecklistHistoryReader} from "../../modules/delivery/application/class-checklist-history-reader";
import {validateIsoDate} from "../../modules/operating-cycle/domain/operating-cycle";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId} from "../../platform/ids/canonical-id";
import {decodeReceptionPhoto} from "./reception-ready-transport";

function bad(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function deny(reason?:ClassOpeningDenialReason|null):never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Class opening scope denied",category:"forbidden",httpStatus:403,...(reason?{details:{openingDenialReason:reason}}:{})});}
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"CLASS_OPENING_CONFLICT",category:"conflict",httpStatus:409});}
function key(value:unknown):string{if(typeof value!=="string"||!isCanonicalId(value))bad("Invalid opening identifier");return value;}
const view="delivery.class_opening.view_self",confirm="delivery.class_opening.confirm_self",append="delivery.class_opening.append_self";

/** TOS only. Existing Workforce RPC authenticates TOS; Delivery owns the OPEN fact.
 * No schedule read or Diary permission grants opening, append or photo access.
 */
export async function dispatchClassOpening(env:Env,access:AccessService,principal:AccessPrincipal,
  method:string,path:string,input:Record<string,unknown>):Promise<{data:unknown}|null>{
  const closing=path==="class-closing"||path==="class-closing/photo";
  if(!closing&&!["class-opening","class-opening/append","class-opening/photo"].includes(path))return null;
  if(!(path==="class-closing/photo"&&method==="GET")&&!((path==="class-opening"||path==="class-closing")&&(method==="GET"||method==="POST"))&&
    !(path==="class-opening/append"&&method==="POST")&&!(path==="class-opening/photo"&&method==="GET"))
    throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Unsupported class opening method",category:"validation",httpStatus:405});
  const base=["centerId","runningClassId","localDate"];
  const extra=closing?(method==="POST"?["openingReceiptId","expectedVersion","fingerprint","answers"]:path==="class-closing/photo"?["assetId"]:[]):path==="class-opening/append"?["openingReceiptId","expectedVersion","requestKey","photo","photos","note","itemPhotos"]:
    path==="class-opening/photo"?["openingReceiptId","assetId"]:method==="POST"?["photo","fingerprint","answers"]:[];
  if(Object.keys(input).some(k=>![...base,...extra].includes(k)))bad("Unexpected opening field");
  const centerId=parseCanonicalId<"center">(key(input.centerId)),runningClassId=parseCanonicalId<"running_class">(key(input.runningClassId));
  if(typeof input.localDate!=="string")bad("Invalid date");
  const localDate=input.localDate;
  try{validateIsoDate(localDate,"localDate");}catch{return bad("Invalid date");}
  const resolve=()=>new OccurrenceResolver(env.DB).resolve({runningClassId,localDate,asOfEffectiveInstant:new Date().toISOString()});
  const bucket=env.MEMBER_MEDIA??null,identity=env.MEMBER_MEDIA_BUCKET_IDENTITY??null;
  const store=new ClassFirstOpeningStore(env.DB,bucket,identity),events=new OpeningEvidenceEventStore(env.DB,bucket,identity);
  const authorizeCenter=async(actor:AccessPrincipal,permission:string)=>{
    const current=await access.validatePrincipal(actor),staffId=current.staffMemberId;
    if(!staffId||staffId!==actor.staffMemberId)deny();
    const proof=await new WorkforceStaffMemberAccessProofProvider(env.DB).getProof(staffId);
    if(!proof?.active)deny();
    await new StaffCenterAssignmentReader(env.DB).require(staffId,centerId,new Date().toISOString());
    const resource={centerId,targetStaffMemberId:staffId};
    await access.authorizeSurface(current,"TOS",resource,proof);
    await access.authorize(current,permission,resource);
    const occurrence=await resolve();
    if(occurrence.centerId!==centerId||occurrence.runningClassId!==runningClassId||occurrence.localDate!==localDate)deny();
    return {staffId,occurrence};
  };
  const authorize=async(actor:AccessPrincipal,permission:string)=>{
    const {staffId,occurrence}=await authorizeCenter(actor,permission);
    const at=new Date().toISOString();
    if(!await store.canPersistAdmitted(occurrence,staffId,at)){
      // Only after actor, surface, Center, permission and exact occurrence checks.
      deny(path==="class-opening"?await store.denialReason(occurrence,staffId,at):null);
    }
    return {staffId,occurrence};
  };
  const readScope=async(actor:AccessPrincipal,permission:string,scope?:EvidenceScope)=>{
    const a=await authorize(actor,permission);
    const opening=await store.readAdmitted(a.occurrence,a.staffId,new Date().toISOString());
    if(scope&&(scope.subjectType!=="CLASS"||scope.centerId!==centerId||opening?.receipt.receiptId!==scope.openingReceiptId))deny();
    return {...a,opening};
  };
  const mediaPolicy=new ClassChecklistMediaPolicy(env.DB),configuration=new OpeningChecklistConfigurationStore(env.DB),mode=checklistRuntimeMode(env);
  if(closing){
    if(mode!=="CHECKLIST_V1")deny();
    const confirmClose="delivery.class_closing.confirm_self",viewClose="delivery.class_closing.view_self";
    const scopeForClosing=async()=>{
      let permission=confirmClose;
      const actor=await authorizeCenter(principal,confirmClose).catch(async error=>{
        if(method!=="GET"||!(error instanceof DomainError&&error.httpStatus===403))throw error;
        permission=viewClose;
        return authorizeCenter(principal,viewClose);
      });
      const id=await store.openingForClosing(actor.occurrence,actor.staffId,new Date().toISOString());
      if(!id)deny();
      return {...actor,id,permission};
    };
    const admitted=await scopeForClosing(),openingReceiptId=admitted.id;
    const service=new ClassClosing(env,{centerId,openingReceiptId});
    const check=async()=>{
      const next=await scopeForClosing();
      if(next.staffId!==admitted.staffId||next.id!==openingReceiptId||next.permission!==admitted.permission)deny();
    };
    const checkProof=async(closedBy:string|null)=>{
      const reader=await authorizeCenter(principal,viewClose);
      if(reader.staffId!==admitted.staffId)deny();
      if(closedBy!==reader.staffId&&!await store.canPersistAdmitted(reader.occurrence,reader.staffId,new Date().toISOString()))deny();
    };
    const requirements=()=>new OpeningChecklistConfigurationStore(env.DB,"CLOSING").readRequirements(admitted.occurrence);
    if(path==="class-closing/photo"){
      const saved=await service.presentation();
      if(!saved)deny();
      await checkProof(saved.closedBy);
      const data=await service.photo(key(input.assetId));await check();return {data};
    }
    if(method==="GET"){
      const saved=await service.presentation();
      if(saved)await checkProof(saved.closedBy);
      else if(admitted.permission!==confirmClose)deny();
      const receipt=saved?{...saved,canCorrect:admitted.permission===confirmClose&&saved.status==="REJECTED"&&saved.closedBy===admitted.staffId}:null;
      const data={openingReceiptId,receipt,requirements:receipt?null:await requirements()};
      await check();return {data};
    }
    if(key(input.openingReceiptId)!==openingReceiptId)conflict();
    return {data:await service.submit({userId:principal.userId,staffId:admitted.staffId},input,requirements,decodeReceptionPhoto,check)};
  }
  const evidence=new OpeningEvidenceCommand(async(actor,scope,operation)=>{
    if(operation==="REVIEW")deny();
    const a=await readScope(actor,operation==="APPEND"?append:view,scope);
    return {staffId:a.staffId,effectiveCenterId:centerId};
  },events,bucket,identity);
  const permitted=async(permission:string,needsMedia=true)=>{
    if(needsMedia&&(!bucket||!identity?.trim()))return false;
    try{await authorize(principal,permission);return true;}catch(error){
      if(error instanceof DomainError&&error.httpStatus===403)return false;throw error;
    }
  };
  const snapshot=async()=>{
    const a=await readScope(principal,view);
    const receipt=a.opening?.receipt??null;
    const history=receipt?await evidence.history(principal,{subjectType:"CLASS",openingReceiptId:receipt.receiptId,centerId}):[];
    if(!history)conflict();
    const checklist=receipt?await new ClassChecklistHistoryReader(env.DB).readAdmitted(centerId,receipt.receiptId):null;
    const requirements=receipt?null:await configuration.readRequirements(a.occurrence);
    if(receipt&&(!checklist||(checklist.kind==="CHECKLIST"&&checklist.version!==history.at(-1)?.version)))conflict();
    const names=await resolvePayrollVerifiedNames(env.DB,[...new Set(history.flatMap(e=>e.actor_staff_id?[e.actor_staff_id]:[]).concat(receipt?[receipt.openedByStaffId]:[]))],[]);
    return {centerId,runningClassId,localDate,state:receipt?"OPENED":"NOT_OPENED",receipt,
      openedByLegalFullName:receipt?names.staff.get(receipt.openedByStaffId)??null:null,
      history:history.map(e=>({eventId:e.event_id,roundId:e.round_id,version:e.version,kind:e.kind,actorLegalFullName:e.actor_staff_id?names.staff.get(e.actor_staff_id)??null:null,...openingReviewAccountRecorded(e),
        occurredAt:e.occurred_at,privateAssetId:e.private_asset_id,privateAssetIds:e.private_asset_ids,note:e.submission_note,verdict:e.verdict,reason:e.reason})),
      ...(mode==="CHECKLIST_V1"||checklist?.kind==="CHECKLIST"?{checklist:checklist?.kind==="CHECKLIST"?checklist:null,requirements:mode==="CHECKLIST_V1"?requirements:null}:{}),
      canConfirm:!receipt&&Boolean(requirements)&&(mode==="CHECKLIST_V1"?await permitted(confirm,Boolean(requirements?.requirements.some(i=>i.mode==="CHECK_PHOTO"))):permitsNewLegacyOpening(mode,requirements!.requirements.length)&&await permitted(confirm)),
      canAppend:Boolean(receipt)&&mode!=="HOLD"&&await permitted(append)&&(checklist?.kind!=="CHECKLIST"||mode==="CHECKLIST_V1"&&checklist.original.items.some(i=>i.mode==="CHECK_PHOTO"))};
  };
  await authorize(principal,view);
  if(path==="class-opening"&&method==="GET")return {data:await snapshot()};
  if(path==="class-opening"){
    const a=await readScope(principal,confirm);
    // Existing OPEN is immutable. Every mode can read the original receipt
    // on retry. No legacy write is admitted against active requirements.
    if(a.opening)return {data:await snapshot()};
    if(mode==="HOLD")conflict();
    if(mode==="BRIDGE"){
      if(input.fingerprint!==undefined||input.answers!==undefined)conflict();
      const requireLegacy=async(occurrence:typeof a.occurrence)=>{
        const current=await configuration.readRequirements(occurrence);
        if(!permitsNewLegacyOpening(mode,current.requirements.length))conflict();
      };
      await requireLegacy(a.occurrence);
      const photo=input.photo===undefined?undefined:decodeReceptionPhoto(input.photo);
      const command=new ClassFirstOpeningCommand(async(actor,occurrence)=>{
        const current=await authorize(actor,confirm);
        if(current.occurrence.runningClassVersion!==occurrence.runningClassVersion)conflict();
        await requireLegacy(current.occurrence);
      },new OccurrenceResolver(env.DB),store,()=>new Date(),bucket,identity);
      // Immutable D1 guard independently checks requirements at commit.
      try{
        if(!await command.confirm(principal,{centerId,runningClassId,localDate,...(photo?{photo}:{})}))conflict();
      }catch(error){
        if(error instanceof Error&&error.message.includes("CHECKLIST_OPEN_SNAPSHOT_REQUIRED"))conflict();
        throw error;
      }
      return {data:await snapshot()};
    }
    if(input.photo!==undefined)conflict();
    if(typeof input.fingerprint!=="string"||!Array.isArray(input.answers))bad("Checklist fingerprint and answers required");
    const expected=await configuration.readRequirements(a.occurrence);
    if(input.fingerprint!==expected.fingerprint||input.answers.length!==expected.requirements.length)conflict();
    const answers=input.answers.map((raw:unknown)=>{
      if(!raw||typeof raw!=="object"||Array.isArray(raw))bad("Invalid checklist answer");
      const v=raw as Record<string,unknown>;
      if(Object.keys(v).some(k=>!["itemId","checked","photo"].includes(k))||typeof v.checked!=="boolean")bad("Invalid checklist answer");
      return {itemId:key(v.itemId),checked:v.checked,...(v.photo!==undefined?{photo:decodeReceptionPhoto(v.photo)}:{})};
    });
    const command=new ClassChecklistOpeningCommand(async(actor,occurrence)=>{
      const current=await authorize(actor,confirm);
      if(current.occurrence.runningClassVersion!==occurrence.runningClassVersion)conflict();
    },new OccurrenceResolver(env.DB),configuration,store,()=>new Date(),bucket,identity);
    if(!await command.confirm(principal,{centerId,runningClassId,localDate,fingerprint:input.fingerprint,answers}))conflict();
    return {data:await snapshot()};
  }
  const scope={subjectType:"CLASS" as const,centerId,openingReceiptId:key(input.openingReceiptId)};
  if(path==="class-opening/photo"){
    await readScope(principal,view,scope);
    const assetId=key(input.assetId),admission=await mediaPolicy.photoAdmitted(scope,assetId);
    const photo=admission?await evidence.privatePhoto(principal,scope,assetId,admission.kind==="CHECKLIST"?admission.binding:undefined):null;
    if(!photo)throw new DomainError({code:ErrorCode.NotFound,message:"Private setup photo unavailable",category:"not_found",httpStatus:404});
    const bytes=new Uint8Array(photo.bytes);
    let binary="";for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    return {data:{mimeType:photo.mimeType,base64:btoa(binary)}};
  }
  if(typeof input.expectedVersion!=="number"||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1)bad("Invalid opening version");
  await readScope(principal,append,scope);
  if(mode==="HOLD")conflict();
  try{
        if(input.photos!==undefined&&(!Array.isArray(input.photos)||input.photos.length<1||input.photos.length>10||input.photo!==undefined))bad("Invalid correction photos");
    if(input.note!==undefined&&(typeof input.note!=="string"||input.note.trim().length>1000))bad("Invalid correction note");
    if(input.itemPhotos!==undefined){
      if(mode!=="CHECKLIST_V1")conflict();
      if(input.photo!==undefined||input.photos!==undefined||!Array.isArray(input.itemPhotos)||input.itemPhotos.length<1||input.itemPhotos.length>10)bad("Invalid item correction photos");
      const photos=input.itemPhotos.map((raw:unknown)=>{
        if(!raw||typeof raw!=="object"||Array.isArray(raw))bad("Invalid item correction photo");
        const p=raw as Record<string,unknown>;
        if(Object.keys(p).some(k=>!["itemId","itemVersion","photo"].includes(k))||typeof p.itemVersion!=="number"||!Number.isSafeInteger(p.itemVersion)||p.itemVersion<1)bad("Invalid item correction photo");
        return {itemId:key(p.itemId),itemVersion:p.itemVersion,upload:decodeReceptionPhoto(p.photo)};
      });
      const command=new ClassChecklistCorrectionCommand(async(actor,target)=>{
        const a=await readScope(actor,append,target);
        return {staffId:a.staffId,effectiveCenterId:centerId};
      },env.DB,bucket,identity);
      const result=await command.append(principal,scope,{expectedVersion:input.expectedVersion,requestKey:key(input.requestKey),photos,...(typeof input.note==="string"?{note:input.note}:{})});
      if(!result)conflict();
      return {data:await snapshot()};
    }
    await mediaPolicy.requireLegacyAppend(scope);
    const photos=Array.isArray(input.photos)?input.photos.map(decodeReceptionPhoto):[decodeReceptionPhoto(input.photo)];
    const result=await evidence.append(principal,scope,{expectedVersion:input.expectedVersion,requestKey:key(input.requestKey),photo:photos[0]!,additionalPhotos:photos.slice(1),...(typeof input.note==="string"?{note:input.note}:{})});
    if(!result)conflict();
  }catch(error){
    if(error instanceof Error&&(error.message==="EVIDENCE_IDEMPOTENCY_CONFLICT"||error.message==="EVIDENCE_VERSION_CONFLICT"||error.message==="CHECKLIST_ITEM_BOUND_APPEND_REQUIRED"||error.message==="CHECKLIST_CORRECTION_IDEMPOTENCY_CONFLICT"))conflict();
    if(error instanceof Error&&error.message==="INVALID_CHECKLIST_CORRECTION_MEDIA")bad("Invalid item correction media");
    throw error;
  }
  return {data:await snapshot()};
}
