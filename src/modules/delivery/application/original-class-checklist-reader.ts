/** PAP-2439 / PAP-761: read the original immutable checklist evidence.
 * Call only after the actual Center/subject read authorization. No transport
 * admission is implied. Legacy photo-only openings remain distinguishable. */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {canonicalLocalDate} from "../domain/calendar-exclusion";
import {canonicalInstant} from "../domain/occurrence";

type Parent={receipt_id:string;center_id:string;running_class_id:string;local_date:string;running_class_version:number;opened_by_staff_id:string;opened_at:string};
type Snapshot={opening_receipt_id:string;center_id:string;running_class_id:string;local_date:string;running_class_version:number;assignment_version:number;items_json:string};
type Event={event_id:string;round_id:string;version:number;kind:string;actor_staff_id:string;occurred_at:string;photo_receipt_id:string|null;private_asset_id:string|null;additional_photos_json:string};
type Photo={photo_receipt_id:string;private_asset_id:string;actor_staff_id:string;occurred_at:string};
type Item=Readonly<{itemId:string;itemVersion:number;label:string;mode:"CHECK"|"CHECK_PHOTO";checked:true;privateAssetId:string|null}>;
export type OriginalClassChecklist=Readonly<{kind:"LEGACY";openingReceiptId:string;roundId:string}>|Readonly<{
 kind:"CHECKLIST";openingReceiptId:string;roundId:string;centerId:string;runningClassId:string;localDate:string;runningClassVersion:number;assignmentVersion:number;openedAt:string;items:readonly Item[];
}>;
function invariant(value:unknown):asserts value{if(!value)throw new Error("CHECKLIST_EVIDENCE_READ_CONFLICT");}
function version(v:unknown,min:number):v is number{return typeof v==="number"&&Number.isSafeInteger(v)&&v>=min;}
function object(v:unknown):v is Record<string,unknown>{return typeof v==="object"&&v!==null&&!Array.isArray(v);}
function array(v:string):unknown[]{const value:unknown=JSON.parse(v);invariant(Array.isArray(value));return value;}
function mediaPair(receiptId:unknown,assetId:unknown){
 invariant(typeof receiptId==="string"&&isCanonicalId(receiptId)&&typeof assetId==="string"&&isCanonicalId(assetId));
 return {receiptId,assetId};
}
export class OriginalClassChecklistReader{
 constructor(private readonly db:D1Database){}
 async readAdmitted(centerId:string,openingReceiptId:string):Promise<OriginalClassChecklist|null>{
  invariant(isCanonicalId(centerId)&&isCanonicalId(openingReceiptId));
  const [p,s,e,m]=await this.db.batch<Parent|Snapshot|Event|Photo>([
   this.db.prepare("SELECT receipt_id,center_id,running_class_id,local_date,running_class_version,opened_by_staff_id,opened_at FROM delivery_class_opening_receipts WHERE receipt_id=? AND center_id=?").bind(openingReceiptId,centerId),
   this.db.prepare("SELECT s.* FROM delivery_class_checklist_snapshots s JOIN delivery_class_opening_receipts p ON p.receipt_id=s.opening_receipt_id WHERE p.receipt_id=? AND p.center_id=?").bind(openingReceiptId,centerId),
   this.db.prepare("SELECT event_id,round_id,version,kind,actor_staff_id,occurred_at,photo_receipt_id,private_asset_id,additional_photos_json FROM delivery_opening_evidence_timeline WHERE subject_type='CLASS' AND opening_receipt_id=? AND center_id=? AND version=1").bind(openingReceiptId,centerId),
   this.db.prepare("SELECT photo_receipt_id,private_asset_id,actor_staff_id,occurred_at FROM delivery_opening_evidence_photos WHERE subject_type='CLASS' AND opening_receipt_id=? AND center_id=?").bind(openingReceiptId,centerId),
  ]);
  invariant(p?.success&&s?.success&&e?.success&&m?.success);
  if(!p.results.length){invariant(!s.results.length&&!e.results.length&&!m.results.length);return null;}
  invariant(p.results.length===1&&s.results.length<=1&&e.results.length===1);
  const parent=p.results[0] as Parent,event=e.results[0] as Event;
  invariant(parent.receipt_id===openingReceiptId&&parent.center_id===centerId&&isCanonicalId(parent.running_class_id)&&isCanonicalId(parent.opened_by_staff_id)&&version(parent.running_class_version,1));
  canonicalLocalDate(parent.local_date);canonicalInstant(parent.opened_at);
  invariant(event.version===1&&event.kind==="SUBMISSION"&&event.event_id===event.round_id&&isCanonicalId(event.round_id)&&isCanonicalId(event.actor_staff_id)&&event.occurred_at>=parent.opened_at);
  canonicalInstant(event.occurred_at);
  // Only a genuine Checklist snapshot requires an atomic first opening/submission.
  if(s.results.length)invariant(event.actor_staff_id===parent.opened_by_staff_id&&event.occurred_at===parent.opened_at);
  invariant((event.photo_receipt_id===null)===(event.private_asset_id===null));
  const extras=array(event.additional_photos_json);
  invariant(event.photo_receipt_id!==null||extras.length===0);
  const pairs=event.photo_receipt_id===null?[]:[mediaPair(event.photo_receipt_id,event.private_asset_id)];
  for(const v of extras){invariant(object(v));pairs.push(mediaPair(v.photo_receipt_id,v.private_asset_id));}
  invariant(pairs.length<=10&&new Set(pairs.map(x=>x.receiptId)).size===pairs.length&&new Set(pairs.map(x=>x.assetId)).size===pairs.length);
  const media=m.results as Photo[];
  for(const pair of pairs){
   const rows=media.filter(x=>x.photo_receipt_id===pair.receiptId||x.private_asset_id===pair.assetId);
   invariant(rows.length===1&&rows[0]?.photo_receipt_id===pair.receiptId&&rows[0].private_asset_id===pair.assetId&&rows[0].actor_staff_id===event.actor_staff_id&&rows[0].occurred_at===event.occurred_at);
  }
  if(!s.results.length){
   invariant(pairs.length>0);
   return Object.freeze({kind:"LEGACY",openingReceiptId,roundId:event.round_id});
  }
  const snapshot=s.results[0] as Snapshot;
  invariant(snapshot.opening_receipt_id===openingReceiptId&&snapshot.center_id===centerId&&snapshot.running_class_id===parent.running_class_id&&snapshot.local_date===parent.local_date&&snapshot.running_class_version===parent.running_class_version&&version(snapshot.assignment_version,0));
  const rows=array(snapshot.items_json),items:Item[]=[],ids=new Set<string>();
  invariant(snapshot.assignment_version!==0||rows.length===0);
  let photoIndex=0;
  for(const v of rows){
   invariant(object(v)&&typeof v.itemId==="string"&&isCanonicalId(v.itemId)&&!ids.has(v.itemId)&&version(v.itemVersion,1)&&typeof v.label==="string"&&v.label===v.label.trim()&&v.label.length>0&&v.label.length<=200&&(v.mode==="CHECK"||v.mode==="CHECK_PHOTO")&&v.checked===true);
   ids.add(v.itemId);
   let privateAssetId:string|null=null;
   if(v.mode==="CHECK_PHOTO"){
    const pair=mediaPair(v.photoReceiptId,v.privateAssetId),expected=pairs[photoIndex++];
    invariant(expected?.receiptId===pair.receiptId&&expected.assetId===pair.assetId);privateAssetId=pair.assetId;
   }else invariant(v.photoReceiptId===null&&v.privateAssetId===null);
   items.push(Object.freeze({itemId:v.itemId,itemVersion:v.itemVersion,label:v.label,mode:v.mode,checked:true,privateAssetId}));
  }
  invariant(photoIndex===pairs.length);
  return Object.freeze({kind:"CHECKLIST",openingReceiptId,roundId:event.round_id,centerId,runningClassId:parent.running_class_id,localDate:parent.local_date,runningClassVersion:parent.running_class_version,assignmentVersion:snapshot.assignment_version,openedAt:parent.opened_at,items:Object.freeze(items)});
 }
}
