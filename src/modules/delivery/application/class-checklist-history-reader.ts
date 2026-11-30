/** PAP-761 / PAP-2439. Checklist evidence read model; server-side after
 * real subject/Center authorization. Original snapshot is immutable. The
 * subsequent ledger and media projection use one consistent D1 batch. */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {canonicalInstant} from "../domain/occurrence";
import {OriginalClassChecklistReader,type OriginalClassChecklist} from "./original-class-checklist-reader";

type Row={event_id:string;round_id:string;version:number;kind:string;actor_staff_id:string|null;actor_user_id:string|null;occurred_at:string;verdict:string|null;reason:string|null;submission_note:string;photo_receipt_id:string|null;private_asset_id:string|null;additional_photos_json:string;checklist_correction_json:string};
type Photo={photo_receipt_id:string;private_asset_id:string;actor_staff_id:string;occurred_at:string};
type Media=Readonly<{itemId:string;itemVersion:number;privateAssetId:string}>;
type Base=Readonly<{eventId:string;roundId:string;version:number;occurredAt:string;staffId:string|null;userId:string|null}>;
export type ChecklistHistoryEvent=(Base&Readonly<{kind:"SUBMISSION";note:string;items:readonly Media[]}>)|(Base&Readonly<{kind:"REVIEW";verdict:"APPROVED"|"REJECTED";reason:string}>);
export type ClassChecklistHistory=Readonly<{kind:"LEGACY";openingReceiptId:string;roundId:string}>|Readonly<{kind:"CHECKLIST";original:Extract<OriginalClassChecklist,{kind:"CHECKLIST"}>;version:number;history:readonly ChecklistHistoryEvent[]}>;
function ensure(v:unknown):asserts v{if(!v)throw new Error("CHECKLIST_HISTORY_READ_CONFLICT");}
function arr(s:string):unknown[]{const value:unknown=JSON.parse(s);ensure(Array.isArray(value));return value;}
function obj(v:unknown):v is Record<string,unknown>{return typeof v==="object"&&v!==null&&!Array.isArray(v);}
function pair(r:unknown,a:unknown){ensure(typeof r==="string"&&isCanonicalId(r)&&typeof a==="string"&&isCanonicalId(a));return {receipt:r,asset:a};}
export class ClassChecklistHistoryReader{
 constructor(private readonly db:D1Database){}
 async readAdmitted(centerId:string,openingReceiptId:string):Promise<ClassChecklistHistory|null>{
  const original=await new OriginalClassChecklistReader(this.db).readAdmitted(centerId,openingReceiptId);
  if(!original||original.kind==="LEGACY")return original;
  const [ledger,media]=await this.db.batch<Row|Photo>([
   this.db.prepare("SELECT event_id,round_id,version,kind,actor_staff_id,actor_user_id,occurred_at,verdict,reason,submission_note,photo_receipt_id,private_asset_id,additional_photos_json,checklist_correction_json FROM delivery_opening_evidence_events WHERE subject_type='CLASS' AND opening_receipt_id=? AND center_id=? ORDER BY version").bind(openingReceiptId,centerId),
   this.db.prepare("SELECT photo_receipt_id,private_asset_id,actor_staff_id,occurred_at FROM delivery_opening_evidence_photos WHERE subject_type='CLASS' AND opening_receipt_id=? AND center_id=?").bind(openingReceiptId,centerId)
  ]);
  ensure(ledger?.success&&media?.success&&ledger.results.length>0);
  const photos=media.results as Photo[],rows=ledger.results as Row[];
  const seenEvents=new Set<string>(),seenReceipts=new Set<string>(),seenAssets=new Set<string>(),history:ChecklistHistoryEvent[]=[];
  let lastTime=original.openedAt;
  for(const [i,r] of rows.entries()){
   ensure(r.version===i+1&&isCanonicalId(r.event_id)&&!seenEvents.has(r.event_id)&&isCanonicalId(r.round_id)&&r.occurred_at>=lastTime);
   canonicalInstant(r.occurred_at);lastTime=r.occurred_at;seenEvents.add(r.event_id);
   ensure((r.actor_staff_id===null||isCanonicalId(r.actor_staff_id))&&(r.actor_user_id===null||isCanonicalId(r.actor_user_id))&&(r.actor_staff_id!==null||r.actor_user_id!==null));
   const base={eventId:r.event_id,roundId:r.round_id,version:r.version,occurredAt:r.occurred_at,staffId:r.actor_staff_id,userId:r.actor_user_id};
   const mapping=arr(r.checklist_correction_json),extras=arr(r.additional_photos_json);
   ensure((r.photo_receipt_id===null)===(r.private_asset_id===null));
   const pairs=r.photo_receipt_id===null?[]:[pair(r.photo_receipt_id,r.private_asset_id)];
   ensure(pairs.length>0||extras.length===0);
   for(const x of extras){ensure(obj(x));pairs.push(pair(x.photo_receipt_id,x.private_asset_id));}
   ensure(pairs.length<=10);
   if(r.kind==="REVIEW"){
    const prior=history.at(-1);
    ensure(i>0&&prior?.kind==="SUBMISSION"&&prior.roundId===r.round_id&&r.actor_staff_id!==prior.staffId&&pairs.length===0&&mapping.length===0&&r.submission_note===""&&(r.verdict==="APPROVED"||r.verdict==="REJECTED")&&typeof r.reason==="string"&&(r.verdict!=="REJECTED"||r.reason.trim().length>=8));
    history.push(Object.freeze({...base,kind:"REVIEW",verdict:r.verdict,reason:r.reason}));continue;
   }
   ensure(r.kind==="SUBMISSION"&&r.event_id===r.round_id&&r.actor_staff_id!==null&&r.actor_user_id===null&&r.verdict===null&&r.reason===null&&typeof r.submission_note==="string");
   for(const p of pairs){
    ensure(!seenReceipts.has(p.receipt)&&!seenAssets.has(p.asset));seenReceipts.add(p.receipt);seenAssets.add(p.asset);
    const found=photos.filter(x=>x.photo_receipt_id===p.receipt||x.private_asset_id===p.asset);
    ensure(found.length===1&&found[0]?.photo_receipt_id===p.receipt&&found[0].private_asset_id===p.asset&&found[0].actor_staff_id===r.actor_staff_id&&found[0].occurred_at===r.occurred_at);
   }
   const items:Media[]=[];
   if(i===0){
    ensure(r.round_id===original.roundId&&r.occurred_at===original.openedAt&&mapping.length===0);
    const required=original.items.filter(x=>x.mode==="CHECK_PHOTO");ensure(required.length===pairs.length);
    for(const [n,item] of required.entries()){
     const p=pairs[n];ensure(p&&p.asset===item.privateAssetId);
     items.push(Object.freeze({itemId:item.itemId,itemVersion:item.itemVersion,privateAssetId:p.asset}));
    }
   }else{
    ensure(mapping.length>0&&mapping.length===pairs.length);
    let previous=-1;
    for(const [n,x] of mapping.entries()){
     ensure(obj(x));const p=pairs[n];ensure(p&&x.photoReceiptId===p.receipt&&x.privateAssetId===p.asset);
     const index=original.items.findIndex(item=>item.itemId===x.itemId),item=original.items[index];
     ensure(index>previous&&item?.mode==="CHECK_PHOTO"&&item.itemVersion===x.itemVersion);previous=index;
     items.push(Object.freeze({itemId:item.itemId,itemVersion:item.itemVersion,privateAssetId:p.asset}));
    }
   }
   history.push(Object.freeze({...base,kind:"SUBMISSION",note:r.submission_note,items:Object.freeze(items)}));
  }
  ensure(seenReceipts.size===photos.length&&seenAssets.size===photos.length);
  return Object.freeze({kind:"CHECKLIST",original,version:rows.length,history:Object.freeze(history)});
 }
}
