import {test} from "node:test";
import assert from "node:assert/strict";
import {planCorrectionPhotos,mapVerifiedCorrectionPhotos} from "../src/modules/delivery/application/class-checklist-correction-media";
import type {OriginalClassChecklist} from "../src/modules/delivery/application/original-class-checklist-reader";
import type {OpeningPhotoStorageRecord} from "../src/modules/delivery/application/private-opening-photo";
const id=(n:number)=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
const center=id(1),receipt=id(2),staff=id(3),runningClass=id(4),check=id(5),a=id(6),b=id(7),oldAsset=id(8),otherOld=id(9);
const at="2026-11-30T02:30:00.000Z";
const snapshot:Extract<OriginalClassChecklist,{kind:"CHECKLIST"}>={kind:"CHECKLIST",openingReceiptId:receipt,roundId:id(10),centerId:center,runningClassId:runningClass,localDate:"2026-11-30",runningClassVersion:1,assignmentVersion:1,openedAt:"2026-11-30T00:00:00.000Z",items:[
 {itemId:check,itemVersion:1,label:"Tick",mode:"CHECK",checked:true,privateAssetId:null},
 {itemId:a,itemVersion:2,label:"Desk",mode:"CHECK_PHOTO",checked:true,privateAssetId:oldAsset},
 {itemId:b,itemVersion:3,label:"Tools",mode:"CHECK_PHOTO",checked:true,privateAssetId:otherOld}
]};
const scope={centerId:center,openingReceiptId:receipt,staffId:staff};
const upload=(size=9)=>({mimeType:"image/png" as const,bytes:Uint8Array.from({length:size},()=>1)});
const input=(itemId:string,itemVersion:number,size=9)=>({itemId,itemVersion,upload:upload(size)});
const proof=(p:ReturnType<typeof planCorrectionPhotos>[number],n:number,overrides:Partial<OpeningPhotoStorageRecord["receipt"]>={})=>{
 const record:OpeningPhotoStorageRecord={receipt:{kind:"OPENING_PHOTO_CONFIRMED",source:"PRIVATE_MEDIA_REPOSITORY",receiptId:id(n),privateAssetId:id(n+1),firstOpeningReceiptId:receipt,centerId:center,submittedByStaffId:staff,submittedAt:at,...overrides},
  bucketIdentity:"private",objectKey:"test-only",mimeType:p.upload.mimeType,byteSize:p.upload.bytes.length,etag:"etag",version:"1",checksumSha256:"a".repeat(64)};
 return {binding:p.binding,record};
};
void test("supplementary subset uses original versions and canonical order, copying upload bytes",()=>{
 const first=input(b,3),second=input(a,2);
 const plan=planCorrectionPhotos(snapshot,scope,[first,second]);
 first.upload.bytes[0]=9;
 assert.deepEqual(plan.map(p=>[p.binding.itemId,p.binding.itemVersion]),[[a,2],[b,3]]);
 assert.equal(plan[1]?.upload.bytes[0],1);
 assert.deepEqual(planCorrectionPhotos(snapshot,scope,[first]).map(p=>p.binding.itemId),[b]);
 const [firstPlan,secondPlan]=plan;assert.ok(firstPlan&&secondPlan); const mapped=mapVerifiedCorrectionPhotos(snapshot,scope,at,plan,[proof(firstPlan,20),proof(secondPlan,22)]);
 assert.deepEqual(mapped,[{itemId:a,itemVersion:2,photoReceiptId:id(20),privateAssetId:id(21)},{itemId:b,itemVersion:3,photoReceiptId:id(22),privateAssetId:id(23)}]);
 assert.equal(snapshot.items[1]?.privateAssetId,oldAsset);
});
void test("reject stale, foreign, CHECK-only, duplicated, empty and wrong Center before upload",()=>{
 for(const inputs of [[input(a,3)],[input(check,1)],[input(id(99),1)],[input(a,2),input(a,2)],[],[input(b,3,2097153)]])
  assert.throws(()=>planCorrectionPhotos(snapshot,scope,inputs),/INVALID_CHECKLIST_CORRECTION_MEDIA/);
 assert.throws(()=>planCorrectionPhotos(snapshot,{...scope,centerId:id(99)},[input(a,2)]),/INVALID_CHECKLIST_CORRECTION_MEDIA/);
});
void test("reject mismatched binding, reused original asset, wrong actor/receipt/time and duplicate proof",()=>{
 const plan=planCorrectionPhotos(snapshot,scope,[input(a,2),input(b,3)]),p=proof(plan[0]!,20),q=proof(plan[1]!,22);
 const bad=[
  [{...p,binding:{...p.binding,itemVersion:99}},q],
  [proof(plan[0]!,20,{privateAssetId:oldAsset}),q],
  [proof(plan[0]!,20,{submittedByStaffId:id(99)}),q],
  [proof(plan[0]!,20,{firstOpeningReceiptId:id(99)}),q],
  [proof(plan[0]!,20,{submittedAt:snapshot.openedAt}),q],
  [p,proof(plan[1]!,20)]
 ];
 for(const items of bad)assert.throws(()=>mapVerifiedCorrectionPhotos(snapshot,scope,at,plan,items),/INVALID_CHECKLIST_CORRECTION_MEDIA/);
 assert.throws(()=>mapVerifiedCorrectionPhotos(snapshot,scope,"2026-11-29T02:30:00.000Z",plan,[p,q]),/INVALID_CHECKLIST_CORRECTION_MEDIA/);
});
void test("round media cap is enforced before any R2 activity",()=>{
 const extra=Array.from({length:6},(_,i)=>({itemId:id(40+i),itemVersion:1,label:"Photo",mode:"CHECK_PHOTO" as const,checked:true as const,privateAssetId:id(60+i)}));
 assert.throws(()=>planCorrectionPhotos({...snapshot,items:extra},scope,extra.map(x=>input(x.itemId,1,2097152))),/INVALID_CHECKLIST_CORRECTION_MEDIA/);
});
