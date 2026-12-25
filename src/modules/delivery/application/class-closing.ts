import {resolvePayrollVerifiedNames} from "../../workforce/application/payroll-verified-name";
import {createCanonicalId,isCanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {validateChecklistSubmission,type ChecklistSnapshot} from "../domain/opening-checklist-contract";
import {putAdmittedOpeningPhoto,type OpeningPhotoUpload} from "./private-opening-photo-producer";
import type {OpeningPhotoStorageRecord} from "./private-opening-photo";
import {readVerifiedOpeningPhoto} from "./read-verified-opening-photo";

type Scope={centerId:string;openingReceiptId:string};
type Actor={userId:string;staffId:string|null};
type Kind="CLOSED"|"RESUBMITTED"|"APPROVED"|"REJECTED";
type Media={itemId:string;record:OpeningPhotoStorageRecord};
type Row={version:number;kind:Kind;actor_user_id:string;actor_staff_id:string|null;occurred_at:string;reason:string|null;snapshot:string|null;media:string|null};
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"CLOSING_VERSION_OR_SCOPE_CONFLICT",category:"conflict",httpStatus:409})}
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid closing checklist",category:"validation",httpStatus:400})}
function denied():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Class closing denied",category:"forbidden",httpStatus:403})}
type Answer={itemId:string;photo?:OpeningPhotoUpload};
export function closingAnswers(snapshot:ChecklistSnapshot,input:unknown,decode:(v:unknown)=>OpeningPhotoUpload,correction:boolean){
 if(!Array.isArray(input)||input.length!==snapshot.requirements.length)invalid();
 let bytes=0;
 const answers:Answer[]=snapshot.requirements.map((r,i)=>{
  const a=input[i] as Record<string,unknown>|null;
  if(!a||typeof a!=="object"||a.itemId!==r.itemId||a.checked!==true||Object.keys(a).some(k=>!["itemId","checked","photo"].includes(k)))invalid();
  if(a.photo===undefined){if(r.mode==="CHECK_PHOTO"&&!correction)invalid();return {itemId:r.itemId}}
  if(r.mode!=="CHECK_PHOTO")invalid();
  const photo=decode(a.photo);bytes+=photo.bytes.length;
  if(!photo.bytes.length||photo.bytes.length>2097152||bytes>10485760)invalid();
  return {itemId:r.itemId,photo};
 });
 const count=answers.filter(a=>a.photo).length;
 if(count>10||(correction&&!count))invalid();
 return answers;
}
/** All reads are scoped to an admitted opening; no object key leaves Core. */
export class ClassClosing {
 constructor(private env:Env,private scope:Scope){}
 private async history(){
  const {centerId,openingReceiptId}=this.scope;
  const result=await this.env.DB.prepare("SELECT version,kind,actor_user_id,actor_staff_id,occurred_at,reason,snapshot,media FROM delivery_class_closing_events WHERE center_id=? AND opening_receipt_id=? ORDER BY version").bind(centerId,openingReceiptId).all<Row>();
  if(!result.success)conflict();
  const rows=result.results,first=rows[0],last=rows.at(-1);
  const snapshot:ChecklistSnapshot|null=first?.snapshot?JSON.parse(first.snapshot) as ChecklistSnapshot:null;
  if(first&&(!snapshot||snapshot.centerId!==centerId||last?.version!==rows.length))conflict();
  const assets=new Map<string,Media>();
  for(const row of rows)if(row.media)for(const m of JSON.parse(row.media) as Media[]){
   const r=m.record.receipt;
   if(r.centerId!==centerId||r.firstOpeningReceiptId!==openingReceiptId||r.submittedByStaffId!==first?.actor_staff_id||!snapshot?.requirements.some(i=>i.itemId===m.itemId&&i.mode==="CHECK_PHOTO"))conflict();
   assets.set(m.itemId,m);
  }
  return {rows,first,last,snapshot,assets};
 }
 async read(){
  const {rows,first,last,snapshot,assets}=await this.history();
  if(!first||!last||!snapshot)return null;
  return {...this.scope,version:last.version,closedAt:first.occurred_at,closedBy:first.actor_staff_id,status:last.kind==="CLOSED"||last.kind==="RESUBMITTED"?"PENDING":last.kind,reason:last.reason,
    checklist:snapshot.requirements.map(r=>({...r,checked:true,assetId:assets.get(r.itemId)?.record.receipt.privateAssetId??null})),
    history:rows.map(e=>({version:e.version,kind:e.kind,at:e.occurred_at,staffId:e.actor_staff_id,reason:e.reason}))};
 }
 async presentation(){
  const result=await this.read();
  if(!result)return null;
  const names=await resolvePayrollVerifiedNames(this.env.DB,[...new Set(result.history.flatMap(e=>e.staffId?[e.staffId]:[]))],[]);
  return {...result,closedByName:names.staff.get(result.closedBy!)??null,history:result.history.map(e=>({...e,actorName:e.staffId?names.staff.get(e.staffId)??null:null}))};
 }
 private async append(actor:Actor,version:number,kind:Kind,reason:string|null,snapshot:ChecklistSnapshot|null,media:Media[]|null){
  const {centerId,openingReceiptId}=this.scope;
  try{
   const [result]=await this.env.DB.batch([this.env.DB.prepare("INSERT INTO delivery_class_closing_events(opening_receipt_id,center_id,version,kind,actor_user_id,actor_staff_id,occurred_at,reason,snapshot,media) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(openingReceiptId,centerId,version,kind,actor.userId,actor.staffId,new Date().toISOString(),reason,snapshot?JSON.stringify(snapshot):null,media?JSON.stringify(media):null)]);
   if(!result?.success||result.meta.changes!==1)conflict();
  }catch(e){if(e instanceof Error&&/CLOSING_|UNIQUE constraint/.test(e.message))conflict();throw e}
  return this.read();
 }
 async review(actor:Actor,input:Record<string,unknown>){
  const {first,last}=await this.history();
  const {expectedVersion,verdict,reason}=input;
  if(Object.keys(input).some(k=>!["expectedVersion","verdict","reason"].includes(k))||(verdict!=="APPROVED"&&verdict!=="REJECTED"))invalid();
  if(!last||last.version!==expectedVersion||!["CLOSED","RESUBMITTED"].includes(last.kind))conflict();
  if(actor.userId===first?.actor_user_id||actor.staffId===first?.actor_staff_id)denied();
  if(verdict==="REJECTED"&&(typeof reason!=="string"||reason.trim().length<8||reason.length>1000))invalid();
  return this.append(actor,last.version+1,verdict,verdict==="REJECTED"?String(reason).trim():null,null,null);
 }
 async submit(actor:Actor,input:Record<string,unknown>,current:()=>Promise<ChecklistSnapshot>,decode:(v:unknown)=>OpeningPhotoUpload,reauthorize:()=>Promise<void>){
  const {first,last,snapshot,assets}=await this.history(),staffId=actor.staffId;
  if(!staffId||(first&&first.actor_staff_id!==staffId))denied();
  if(input.expectedVersion!==(last?.version??0)||(last&&last.kind!=="REJECTED"))conflict();
  const s=snapshot??await current();
  if(!first&&input.fingerprint!==s.fingerprint)conflict();
  const answers=closingAnswers(s,input.answers,decode,!!first);
  const media:Media[]=[];
  for(const [i,a] of answers.entries()){
   if(!a.photo)continue;
   const record=await putAdmittedOpeningPhoto({...this.scope,staffId,photoReceiptId:createCanonicalId(),privateAssetId:createCanonicalId(),checklistBinding:{occurrenceKey:s.occurrenceKey,itemId:a.itemId,itemVersion:s.requirements[i]!.itemVersion}},a.photo,this.env.MEMBER_MEDIA??null,this.env.MEMBER_MEDIA_BUCKET_IDENTITY??null);
   if(!record)conflict();
   if(record.checksumSha256===assets.get(a.itemId)?.record.checksumSha256)invalid();
   const m={itemId:a.itemId,record};assets.set(a.itemId,m);media.push(m);
  }
  if(new Set([...assets.values()].map(m=>m.record.checksumSha256)).size!==assets.size)invalid();
  validateChecklistSubmission(s,{openingReceiptId:this.scope.openingReceiptId,staffId,openedAt:new Date().toISOString()},{fingerprint:s.fingerprint,answers:answers.map(({itemId})=>({itemId,checked:true,...(assets.has(itemId)?{photoReceiptId:assets.get(itemId)!.record.receipt.receiptId}:{})}))},[...assets.values()].map(m=>({itemId:m.itemId,receipt:m.record.receipt})));
  await reauthorize();
  if(!first&&(await current()).fingerprint!==s.fingerprint)conflict();
  return this.append(actor,(last?.version??0)+1,first?"RESUBMITTED":"CLOSED",null,first?null:s,media);
 }
 async photo(assetId:string){
  if(!isCanonicalId(assetId))invalid();
  const {assets,snapshot}=await this.history();
  const m=[...assets.values()].find(m=>m.record.receipt.privateAssetId===assetId);
  const r=snapshot?.requirements.find(i=>i.itemId===m?.itemId);
  if(!m||!r||!snapshot)denied();
  const image=await readVerifiedOpeningPhoto(m.record,this.env.MEMBER_MEDIA??null,this.env.MEMBER_MEDIA_BUCKET_IDENTITY??null,{occurrenceKey:snapshot.occurrenceKey,itemId:m.itemId,itemVersion:r.itemVersion});
  if(!image)conflict();
  const bytes=new Uint8Array(image.bytes);let data="";
  for(let i=0;i<bytes.length;i+=8192)data+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return {mimeType:image.mimeType,base64:btoa(data)};
 }
}
