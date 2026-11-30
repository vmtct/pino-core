/** PAP-2439 / PAP-761 actual Core domain policy, no network or live DB. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import {nextChecklistRevision,replaceChecklistAssignment,resolveChecklistSnapshot,validateChecklistSubmission,type ChecklistItemRevision,type ChecklistOccurrence,type ChecklistAssignment,type VerifiedChecklistPhoto} from "../src/modules/delivery/domain/opening-checklist-contract";
const id=(n:number)=>"00000000-0000-7000-8000-"+n.toString(16).padStart(12,"0");
const center=parseCanonicalId<"center">(id(1)),classId=parseCanonicalId<"running_class">(id(2)),staff=id(3),opening=id(4),a=id(5),b=id(6),c=id(7);
const at="2026-11-30T00:40:00.000Z",date="2026-11-30";
const occurrence:ChecklistOccurrence={status:"PROJECTED",centerId:center,runningClassId:classId,localDate:date,occurrenceKey:classId+":"+date,runningClassVersion:3};
const empty:ChecklistAssignment={centerId:center,runningClassId:classId,version:0,itemIds:[]};
const item=(itemId:string,mode:"CHECK"|"CHECK_PHOTO",status:"DRAFT"|"PUBLISHED"|"RETIRED"="PUBLISHED",version=1):ChecklistItemRevision=>({itemId,label:"Item "+itemId.slice(-2),mode,status,version});
const catalog=[item(a,"CHECK"),item(b,"CHECK_PHOTO"),item(c,"CHECK_PHOTO","DRAFT")];
const assigned=replaceChecklistAssignment(empty,0,[a,b],catalog);
const snapshot=resolveChecklistSnapshot(occurrence,assigned,catalog);
const scope={openingReceiptId:opening,staffId:staff,openedAt:at};
const photo:VerifiedChecklistPhoto={itemId:b,receipt:{kind:"OPENING_PHOTO_CONFIRMED",source:"PRIVATE_MEDIA_REPOSITORY",receiptId:id(8),firstOpeningReceiptId:opening,centerId:center,submittedByStaffId:staff,privateAssetId:id(9),submittedAt:"2026-11-30T00:39:00.000Z"}};
const input={fingerprint:snapshot.fingerprint,answers:[{itemId:a,checked:true},{itemId:b,checked:true,photoReceiptId:photo.receipt.receiptId}]};
const deny=(f:()=>unknown,code:string)=>assert.throws(f,(e:unknown)=>e instanceof Error&&e.message===code);
void test("create revision with canonical identity and trimmed label",()=>{
 const r=nextChecklistRevision(null,{itemId:a,label:"  One ",mode:"CHECK",status:"DRAFT"},0);
 assert.deepEqual(r,{itemId:a,label:"One",mode:"CHECK",status:"DRAFT",version:1});assert.ok(Object.isFrozen(r));
});
void test("publish and revise with CAS and no mutation of history",()=>{
 const first=item(a,"CHECK","DRAFT"),pub=nextChecklistRevision(first,{...first,status:"PUBLISHED"},1),rev=nextChecklistRevision(pub,{...pub,label:"Changed",mode:"CHECK_PHOTO"},2);
 assert.equal(first.status,"DRAFT");assert.equal(pub.version,2);assert.equal(rev.version,3);assert.equal(pub.mode,"CHECK");deny(()=>nextChecklistRevision(pub,{...pub,label:"stale"},1),"STALE_ITEM");
});
void test("reject invalid IDs, empty labels and illegal lifecycle transitions",()=>{
 deny(()=>nextChecklistRevision(null,{...catalog[0]!,itemId:"bad"},0),"INVALID_ITEM");
 deny(()=>nextChecklistRevision(null,{...catalog[0]!,label:"   "},0),"INVALID_ITEM_LABEL");
 deny(()=>nextChecklistRevision(catalog[0]!,{...catalog[0]!,status:"DRAFT"},1),"INVALID_ITEM_LIFECYCLE");
 deny(()=>nextChecklistRevision(item(a,"CHECK","RETIRED"),catalog[0]!,1),"RETIRED_ITEM");
 deny(()=>nextChecklistRevision(null,item(a,"CHECK","RETIRED"),0),"INVALID_ITEM_LIFECYCLE");
});
void test("assignment is ordered and CAS protected",()=>{
 const r=replaceChecklistAssignment(assigned,1,[b,a],catalog);assert.deepEqual(r.itemIds,[b,a]);assert.equal(r.version,2);assert.deepEqual(assigned.itemIds,[a,b]);assert.ok(Object.isFrozen(r.itemIds));
 deny(()=>replaceChecklistAssignment(assigned,0,[b],catalog),"STALE_ASSIGNMENT");
});
void test("reject duplicate draft missing or newly retired assignment",()=>{
 deny(()=>replaceChecklistAssignment(assigned,1,[a,a],catalog),"DUPLICATE_OR_INVALID_ITEM");
 deny(()=>replaceChecklistAssignment(assigned,1,[c],catalog),"UNAVAILABLE_ITEM");
 deny(()=>replaceChecklistAssignment(assigned,1,[id(99)],catalog),"UNAVAILABLE_ITEM");
 deny(()=>replaceChecklistAssignment(empty,0,[a],[item(a,"CHECK","RETIRED")]),"UNAVAILABLE_ITEM");
});
void test("scope, status and revision mismatches fail closed",()=>{
 deny(()=>resolveChecklistSnapshot({...occurrence,centerId:parseCanonicalId<"center">(id(99))},assigned,catalog),"ASSIGNMENT_SCOPE_MISMATCH");
 deny(()=>resolveChecklistSnapshot({...occurrence,status:"EXCLUDED"},assigned,catalog),"INVALID_OCCURRENCE");
 deny(()=>resolveChecklistSnapshot({...occurrence,occurrenceKey:"other"},assigned,catalog),"INVALID_OCCURRENCE");
 deny(()=>resolveChecklistSnapshot(occurrence,assigned,[catalog[0]!]),"MISSING_CATALOG_REVISION");
 deny(()=>resolveChecklistSnapshot(occurrence,assigned,[...catalog,catalog[0]!]),"AMBIGUOUS_CATALOG_REVISION");
 deny(()=>resolveChecklistSnapshot(occurrence,assigned,[item(a,"CHECK","DRAFT"),catalog[1]!]),"DRAFT_ASSIGNED");
});
void test("latest versions affect future openings without altering prior snapshots",()=>{
 const edited=nextChecklistRevision(catalog[0]!,{...catalog[0]!,label:"Changed"},1);
 const next=resolveChecklistSnapshot(occurrence,assigned,[edited,catalog[1]!,catalog[2]!]);
 assert.notEqual(next.fingerprint,snapshot.fingerprint);assert.equal(next.requirements[0]!.itemVersion,2);assert.equal(snapshot.requirements[0]!.itemVersion,1);
 assert.ok(Object.isFrozen(snapshot.requirements)&&Object.isFrozen(snapshot.requirements[0]));
 deny(()=>validateChecklistSubmission(next,scope,input,[photo]),"STALE_REQUIREMENTS");
});
void test("retirement filters only future requirements and retained assignment may be removed",()=>{
 const retired=[item(a,"CHECK","RETIRED",2),catalog[1]!,catalog[2]!];
 const next=resolveChecklistSnapshot(occurrence,assigned,retired);assert.deepEqual(next.requirements.map(x=>x.itemId),[b]);assert.equal(snapshot.requirements.length,2);
 assert.deepEqual(replaceChecklistAssignment(assigned,1,[a,b],retired).itemIds,[a,b]);assert.deepEqual(replaceChecklistAssignment(assigned,1,[b],retired).itemIds,[b]);
});
void test("fingerprint binds Center, date, class version, assignment order and content",()=>{
 for(const s of [resolveChecklistSnapshot({...occurrence,localDate:"2026-12-07",occurrenceKey:classId+":2026-12-07"},assigned,catalog),
 resolveChecklistSnapshot({...occurrence,runningClassVersion:4},assigned,catalog),resolveChecklistSnapshot(occurrence,replaceChecklistAssignment(assigned,1,[b,a],catalog),catalog)])
 assert.notEqual(s.fingerprint,snapshot.fingerprint);
});
void test("no-checklist class requires neither photo nor answer",()=>{
 const s=resolveChecklistSnapshot(occurrence,empty,[]);
 const r=validateChecklistSubmission(s,scope,{fingerprint:s.fingerprint,answers:[]},[]);assert.deepEqual(r.answers,[]);
 deny(()=>validateChecklistSubmission(s,scope,{fingerprint:s.fingerprint,answers:[]},[photo]),"UNEXPECTED_ITEM_PHOTO");
});
void test("CHECK-only class needs a tick but no photo",()=>{
 const s=resolveChecklistSnapshot(occurrence,replaceChecklistAssignment(empty,0,[a],catalog),catalog);
 const r=validateChecklistSubmission(s,scope,{fingerprint:s.fingerprint,answers:[{itemId:a,checked:true}]},[]);assert.equal(r.answers[0]!.photo,null);
 deny(()=>validateChecklistSubmission(s,scope,{fingerprint:s.fingerprint,answers:[{itemId:a,checked:false}]},[]),"UNCHECKED_OR_FOREIGN_ITEM");
});
void test("per-item verified photo and immutable ordered results",()=>{
 const r=validateChecklistSubmission(snapshot,scope,{...input,answers:[input.answers[1]!,input.answers[0]!]},[photo]);
 assert.deepEqual(r.answers.map(x=>x.itemId),[a,b]);assert.equal(r.answers[0]!.photo,null);assert.deepEqual(r.answers[1]!.photo,photo.receipt);
 assert.ok(Object.isFrozen(r)&&Object.isFrozen(r.answers)&&Object.isFrozen(r.answers[1]!.photo));
});
void test("reject missing extra duplicate or unchecked answers",()=>{
 deny(()=>validateChecklistSubmission(snapshot,scope,{...input,answers:[input.answers[0]!]},[photo]),"INCOMPLETE_OR_DUPLICATE_ANSWERS");
 deny(()=>validateChecklistSubmission(snapshot,scope,{...input,answers:[input.answers[0]!,input.answers[0]!]},[photo]),"INCOMPLETE_OR_DUPLICATE_ANSWERS");
 deny(()=>validateChecklistSubmission(snapshot,scope,{...input,answers:[{itemId:c,checked:true},input.answers[1]!]},[photo]),"UNCHECKED_OR_FOREIGN_ITEM");
 deny(()=>validateChecklistSubmission(snapshot,scope,{...input,answers:[{itemId:a,checked:false},input.answers[1]!]},[photo]),"UNCHECKED_OR_FOREIGN_ITEM");
});
void test("reject missing or forged photo even with client photo ID",()=>{
 deny(()=>validateChecklistSubmission(snapshot,scope,input,[]),"REQUIRED_ITEM_PHOTO");
 deny(()=>validateChecklistSubmission(snapshot,scope,{...input,answers:[input.answers[0]!,{...input.answers[1]!,photoReceiptId:id(99)}]},[photo]),"REQUIRED_ITEM_PHOTO");
});
void test("reject wrong actor Center or opening receipt, photo after opening",()=>{
 for(const receipt of [{...photo.receipt,centerId:id(99)},{...photo.receipt,submittedByStaffId:id(99)},{...photo.receipt,firstOpeningReceiptId:id(99)}])
  deny(()=>validateChecklistSubmission(snapshot,scope,input,[{itemId:b,receipt}]),"PHOTO_SCOPE_MISMATCH");
 deny(()=>validateChecklistSubmission(snapshot,scope,input,[{itemId:b,receipt:{...photo.receipt,submittedAt:"2026-11-30T00:41:00.000Z"}}]),"PHOTO_AFTER_OPENING");
});
void test("reject extra photos on checkbox or unassigned item",()=>{
 deny(()=>validateChecklistSubmission(snapshot,scope,input,[{...photo,itemId:a}]),"UNEXPECTED_ITEM_PHOTO");
 deny(()=>validateChecklistSubmission(snapshot,scope,input,[photo,{itemId:c,receipt:{...photo.receipt,receiptId:id(10),privateAssetId:id(11)}}]),"UNEXPECTED_ITEM_PHOTO");
});
void test("each photo item needs distinct receipt and asset",()=>{
 const s=resolveChecklistSnapshot(occurrence,replaceChecklistAssignment(empty,0,[a,b],[item(a,"CHECK_PHOTO"),catalog[1]!]),[item(a,"CHECK_PHOTO"),catalog[1]!]);
 const x={fingerprint:s.fingerprint,answers:[{itemId:a,checked:true,photoReceiptId:id(10)},input.answers[1]!]};
 deny(()=>validateChecklistSubmission(s,scope,x,[photo,{itemId:a,receipt:{...photo.receipt,receiptId:id(10)}}]),"DUPLICATE_PHOTO");
 deny(()=>validateChecklistSubmission(s,scope,x,[photo,photo]),"DUPLICATE_ITEM_PHOTO");
 const r=validateChecklistSubmission(s,scope,x,[photo,{itemId:a,receipt:{...photo.receipt,receiptId:id(10),privateAssetId:id(11)}}]);assert.equal(r.answers.length,2);
});
