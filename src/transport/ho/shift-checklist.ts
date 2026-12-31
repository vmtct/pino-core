import type {RequestContext} from "../../app/request-context";
import {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {OpeningChecklistConfigurationStore} from "../../modules/delivery/application/opening-checklist-configuration-store";
import {checklistRuntimeMode} from "../../modules/delivery/application/checklist-runtime-mode";
import {publishStationChecklist} from "../../modules/workforce/application/station-shift-checklist-publisher";
import {StationShiftStateReader} from "../../modules/workforce/application/station-shift-state-reader";
import {StationShiftRuleError,type StationChecklistItem} from "../../modules/workforce/domain/station-shift";
import {isCanonicalId} from "../../platform/ids/canonical-id";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import type {BoAccessRequest} from "../bo/bo-transport";

const items:StationChecklistItem[]=[
 {id:"ALL_DUE_CLASSES_OPEN",factKey:"ALL_DUE_CLASSES_OPEN",phase:"OPEN",kind:"FACT",label:"Các lớp đến giờ đã mở"},
 {id:"ALL_ASSIGNED_STAFF_CHECKED_IN",factKey:"ALL_ASSIGNED_STAFF_CHECKED_IN",phase:"OPEN",kind:"FACT",label:"Nhân sự trong ca đã có mặt"},
 {id:"ALL_CLASSES_CLOSED",factKey:"ALL_CLASSES_CLOSED",phase:"CLOSE",kind:"FACT",label:"Các lớp trong ca đã đóng"},
 {id:"ALL_LEARNERS_CHECKED_OUT",factKey:"ALL_LEARNERS_CHECKED_OUT",phase:"CLOSE",kind:"FACT",label:"Học viên đã ra về"},
 {id:"OTHER_STAFF_CHECKED_OUT",factKey:"OTHER_STAFF_CHECKED_OUT",phase:"CLOSE",kind:"FACT",label:"Nhân sự khác đã chấm công ra"},
 {id:"UNIFORM",label:"Xác nhận đồng phục",phase:"OPEN",kind:"ATTESTATION"}
];
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,httpStatus:400,category:"validation",message:"INVALID_SHIFT_CHECKLIST"});}
function exact(x:unknown,keys:string[]){
 if(!x||typeof x!=="object"||Array.isArray(x)||Object.keys(x).length!==keys.length||keys.some(k=>!Object.hasOwn(x,k)))invalid();
 return x as Record<string,unknown>;
}
// Called only after local password resolution in HoChecklistControlPlane.
export async function shiftChecklist(env:Env,ctx:RequestContext,p:AccessPrincipal,req:BoAccessRequest){
 const post=req.method==="POST";
 if(ctx.environment!=="staging"||env.APP_ENV!=="staging"||p.externalProvider!=="local_password"||
    ctx.actor?.actorType!=="user"||ctx.actor.support||ctx.actor.actorId!==p.userId||checklistRuntimeMode(env)!=="CHECKLIST_V1")
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,httpStatus:403,category:"forbidden",message:"SHIFT_CONFIG_DENIED"});
 const access=new AccessService(env.DB);
 await access.authorizeFounderHo(p);
 await access.authorizeSurfaceEntry(p,"BO");
 await access.authorize(p,"delivery.checklist.ho_view",{});
 if(req.resource!==undefined||(!post&&req.method!=="GET"))invalid();
 if(!post){
  if(req.body!==undefined||req.idempotencyKey!==undefined)invalid();
  const templates=(await env.DB.prepare("SELECT id,center_id AS centerId,start_local_time AS startTime,end_local_time AS endTime FROM workforce_shift_templates WHERE status='ACTIVE' ORDER BY id").all<{id:string;centerId:string|null;startTime:string;endTime:string}>()).results;
  const revisions=(await env.DB.prepare("SELECT shift_template_id AS id,version,items_json AS items FROM workforce_station_shift_checklist_revisions r WHERE version=(SELECT MAX(version) FROM workforce_station_shift_checklist_revisions WHERE shift_template_id=r.shift_template_id)").all<{id:string;version:number;items:string}>()).results;
  const latest=new Map(revisions.map(r=>[r.id,r]));
  const catalog=(await new OpeningChecklistConfigurationStore(env.DB).readCatalog()).filter(r=>r.status==="PUBLISHED").map(({itemId,label,version,mode})=>({itemId,label,version,mode}));
  return {status:200,body:{data:{schema:1,catalog,templates:templates.map(t=>{
   const r=latest.get(t.id);
   return {...t,expectedVersion:r?.version??0,items:r?JSON.parse(r.items) as StationChecklistItem[]:[]};
  })}}};
 }
 await access.authorize(p,"delivery.checklist.ho_manage",{});
 const b=exact(req.body,["schema","shiftTemplateId","centerId","expectedVersion","catalogItems"]);
 if(b.schema!==1||typeof b.shiftTemplateId!=="string"||!isCanonicalId(b.shiftTemplateId)||
  !(b.centerId===null||typeof b.centerId==="string"&&isCanonicalId(b.centerId))||
  typeof b.expectedVersion!=="number"||!Number.isSafeInteger(b.expectedVersion)||b.expectedVersion<0||
  !Array.isArray(b.catalogItems)||b.catalogItems.length>94)invalid();
 const catalogItems=b.catalogItems.map((v:unknown):{phase:"OPEN"|"CLOSE";itemId:string;version:number}=>{
  const ref=exact(v,["phase","itemId","version"]);
  if((ref.phase!=="OPEN"&&ref.phase!=="CLOSE")||typeof ref.itemId!=="string"||!isCanonicalId(ref.itemId)||typeof ref.version!=="number"||!Number.isSafeInteger(ref.version)||ref.version<1)invalid();
  return {phase:ref.phase,itemId:ref.itemId,version:ref.version};
 });
 const input={shiftTemplateId:b.shiftTemplateId,centerId:b.centerId,expectedVersion:b.expectedVersion,catalogItems};
 const bytes=new TextEncoder().encode(JSON.stringify({schema:1,...input}));
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
 if(req.idempotencyKey!==digest)invalid();
 try{
  const latest=await new StationShiftStateReader(env.DB).config(input.shiftTemplateId);
  if(latest?.version===input.expectedVersion+1){
   const template=await env.DB.prepare("SELECT center_id FROM workforce_shift_templates WHERE id=? AND status='ACTIVE'").bind(input.shiftTemplateId).first<{center_id:string|null}>();
   const prior=latest.items;
   if(template?.center_id===input.centerId&&prior.length===items.length+catalogItems.length&&
     items.every((it,i)=>JSON.stringify(it)===JSON.stringify(prior[i]))&&
     catalogItems.every((r,i)=>prior[i+items.length]?.id==="HO:"+r.phase+":"+r.itemId+":"+r.version))
    return {status:200,body:{data:{shiftTemplateId:input.shiftTemplateId,version:latest.version,items:prior,checksum:digest,replayed:true}}};
  }
  const receipt=await publishStationChecklist(env.DB,ctx,p,{...input,items});
  const stored=await new StationShiftStateReader(env.DB).config(receipt.shiftTemplateId,receipt.version);
  if(!stored)throw Error("Missing readback");
  return {status:201,body:{data:{...receipt,items:stored.items,checksum:digest}}};
 }catch(e){
  if(!(e instanceof StationShiftRuleError))throw e;
  throw new DomainError({code:ErrorCode.Conflict,httpStatus:409,category:"conflict",message:e.code});
 }
}
