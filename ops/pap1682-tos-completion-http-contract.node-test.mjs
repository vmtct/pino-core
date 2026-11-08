// PAP-1682 / PAP-1676 MISSION-ASSIGNMENT
// Browser-viable scoped GET, bounded POST. No auth/session/DB side effects.
import test from 'node:test';
import assert from 'node:assert/strict';
import {missionCompletionHttpPayload} from '../src/transport/tos/student-mission-completion-input.ts';

const scope={
 centerId:'11111111-1111-4111-8111-111111111111',
 studentId:'22222222-2222-4222-8222-222222222222',
 runningClassId:'33333333-3333-4333-8333-333333333333',
 localDate:'2026-11-08',
 teachingContextKey:'33333333-3333-4333-8333-333333333333:2026-11-08',
};
const endpoint='learning/mission-assignments/44444444-4444-4444-8444-444444444444/completion';
const url=endpoint+'?'+new URLSearchParams(scope).toString();
test('Browser GET reads exact query scope without a fetch body',()=>{
 assert.deepEqual(missionCompletionHttpPayload('GET',url,undefined),scope);
 assert.deepEqual(missionCompletionHttpPayload('GET',url,null),scope);
});
test('GET rejects duplicate query values, even if identical',()=>{
 assert.throws(()=>missionCompletionHttpPayload('GET',url+'&centerId='+scope.centerId,null),/QUERY_DUPLICATE/);
});
test('GET rejects unexpected query fields or injected source/actor',()=>{
 for(const part of ['actorUserId=xxx','source=BO','completed=true'])
  assert.throws(()=>missionCompletionHttpPayload('GET',url+'&'+part,null),/QUERY_FIELD_INVALID/);
});
test('GET refuses client-supplied JSON body',()=>{
 assert.throws(()=>missionCompletionHttpPayload('GET',url,scope),/GET_BODY_FORBIDDEN/);
});
test('POST reads verified input only from JSON body, no URL query',()=>{
 assert.deepEqual(missionCompletionHttpPayload('POST',endpoint,{...scope,completed:true,expectedVersion:0}),{...scope,completed:true,expectedVersion:0});
 assert.throws(()=>missionCompletionHttpPayload('POST',url,{...scope,completed:true,expectedVersion:0}),/WRITE_QUERY_FORBIDDEN/);
});
test('POST rejects missing or invalid body',()=>{
 for(const body of [undefined,null,[],123,'x'])
  assert.throws(()=>missionCompletionHttpPayload('POST',endpoint,body),/BODY_REQUIRED/);
});
