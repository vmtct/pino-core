import {test} from "node:test";
import assert from "node:assert/strict";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import {planClassEntryAuditFact,classEntryAuditIdentity} from "../src/modules/delivery/domain/class-entry-audit-fact";
const id=(n:number)=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
const centerId=parseCanonicalId<"center">(id(1)),runningClassId=parseCanonicalId<"running_class">(id(2)),localDate="2026-11-30";
const occurrence={status:"PROJECTED" as const,centerId,runningClassId,localDate,occurrenceKey:runningClassId+":"+localDate,runningClassVersion:1};
const actor={staffId:id(3),userId:id(4),centerId},intent={action:"CONFIRMED_ENTRY" as const,requestKey:id(5)},at="2026-11-30T06:00:00.000Z";
void test("confirmed operational entry produces only an immutable audit fact",()=>{
 const fact=planClassEntryAuditFact(occurrence,actor,intent,at,false);assert.ok(fact);
 assert.equal(fact.kind,"CLASS_ENTRY_WITHOUT_OPENING");assert.equal(fact.occurredAt,at);assert.equal(fact.actorUserId,actor.userId);assert.equal(fact.occurrenceKey,occurrence.occurrenceKey);assert.ok(Object.isFrozen(fact));
 for(const k of ["openingReceiptId","reviewStatus","photo","checklist","openedAt"])assert.equal(Object.hasOwn(fact,k),false);
});
void test("cancel, passive view and an already opened occurrence create no entry audit fact",()=>{
 for(const action of ["CANCEL","VIEW"] as const)assert.equal(planClassEntryAuditFact(occurrence,actor,{...intent,action},at,false),null);
 assert.equal(planClassEntryAuditFact(occurrence,actor,intent,at,true),null);
});
void test("invalid actor, foreign Center, occurrence or time fail closed",()=>{
 assert.throws(()=>planClassEntryAuditFact(occurrence,{...actor,centerId:parseCanonicalId<"center">(id(9))},intent,at,false));
 assert.throws(()=>planClassEntryAuditFact(occurrence,{...actor,staffId:"invalid"},intent,at,false));
 assert.throws(()=>planClassEntryAuditFact({...occurrence,occurrenceKey:"wrong"},actor,intent,at,false));
 assert.throws(()=>planClassEntryAuditFact({...occurrence,runningClassVersion:0},actor,intent,at,false));
 assert.throws(()=>planClassEntryAuditFact(occurrence,actor,intent,"invalid",false));
});
void test("retry identity is stable across time, but distinct key, actor or occurrence changes it",()=>{
 const a=planClassEntryAuditFact(occurrence,actor,intent,at,false)!;
 const b=planClassEntryAuditFact(occurrence,actor,intent,"2026-11-30T06:01:00.000Z",false)!;
 const c=planClassEntryAuditFact(occurrence,actor,{...intent,requestKey:id(6)},at,false)!;
 const d=planClassEntryAuditFact(occurrence,{...actor,userId:id(7)},intent,at,false)!;
 assert.equal(classEntryAuditIdentity(a),classEntryAuditIdentity(b));assert.notEqual(classEntryAuditIdentity(a),classEntryAuditIdentity(c));assert.notEqual(classEntryAuditIdentity(a),classEntryAuditIdentity(d));
});
