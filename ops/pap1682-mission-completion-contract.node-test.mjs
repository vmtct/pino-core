// PAP-1682 / PAP-1676 MISSION-ASSIGNMENT — pure contract, no Diary/C2 implicit writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialMissionExecution, planMissionCompletion,
 MissionCompletionContractError, isExplicitTosCompletion } from '../src/modules/learning-mission/domain/mission-completion-signal.ts';

const code = (fn,expected) => assert.throws(fn,e=>
 e instanceof MissionCompletionContractError && e.code===expected);

test('No Core completion event means IN_PROGRESS version 0, never completed by Diary',()=>{
 assert.deepEqual(initialMissionExecution(),{status:'IN_PROGRESS',version:0});
});
test('TOS checkbox COMPLETE plans a durable v0→v1 event',()=>{
 assert.deepEqual(planMissionCompletion('ASSIGNED',null,{
  action:'COMPLETE',source:'TOS',expectedVersion:0
 }),{action:'COMPLETE',source:'TOS',statusBefore:'IN_PROGRESS',
  statusAfter:'COMPLETED',expectedVersion:0,nextVersion:1,reason:null});
});
test('BO Manager REOPEN plans v1→v2 and preserves rejection reason',()=>{
 assert.deepEqual(planMissionCompletion('ASSIGNED',{status:'COMPLETED',version:1},{
  action:'REOPEN',source:'BO',expectedVersion:1,reason:'  Chưa đạt yêu cầu hoàn tất bài.  '
 }),{action:'REOPEN',source:'BO',statusBefore:'COMPLETED',
  statusAfter:'IN_PROGRESS',expectedVersion:1,nextVersion:2,
  reason:'Chưa đạt yêu cầu hoàn tất bài.'});
});
test('Recompleted after reopen is another event, not overwrite old event',()=>{
 const completed=planMissionCompletion('ASSIGNED',{status:'IN_PROGRESS',version:2},{
  action:'COMPLETE',source:'TOS',expectedVersion:2
 });
 assert.equal(completed.nextVersion,3);
 assert.equal(completed.statusAfter,'COMPLETED');
});
test('Cannot COMPLETE twice without Manager reopening',()=>code(()=>
 planMissionCompletion('ASSIGNED',{status:'COMPLETED',version:1},{
  action:'COMPLETE',source:'TOS',expectedVersion:1
 }),'MISSION_COMPLETION_ALREADY_COMPLETED'));
test('Cannot REOPEN an unfinished task or canceled assignment',()=>{
 code(()=>planMissionCompletion('ASSIGNED',null,{
  action:'REOPEN',source:'BO',expectedVersion:0,reason:'Không đạt bài thực hành'
 }),'MISSION_COMPLETION_NOT_COMPLETED');
 code(()=>planMissionCompletion('CANCELLED',{status:'COMPLETED',version:1},{
  action:'REOPEN',source:'BO',expectedVersion:1,reason:'Không đạt bài thực hành'
 }),'MISSION_COMPLETION_ASSIGNMENT_TERMINAL');
});
test('Only TOS can COMPLETE and only BO can REOPEN',()=>{
 code(()=>planMissionCompletion('ASSIGNED',null,{
  action:'COMPLETE',source:'BO',expectedVersion:0
 }),'MISSION_COMPLETION_SOURCE_DENIED');
 code(()=>planMissionCompletion('ASSIGNED',{status:'COMPLETED',version:1},{
  action:'REOPEN',source:'TOS',expectedVersion:1,reason:'Không đạt bài thực hành'
 }),'MISSION_COMPLETION_SOURCE_DENIED');
});
test('CAS rejects stale or malformed versions',()=>{
 code(()=>planMissionCompletion('ASSIGNED',{status:'COMPLETED',version:2},{
  action:'REOPEN',source:'BO',expectedVersion:1,reason:'Không đạt bài thực hành'
 }),'MISSION_COMPLETION_VERSION_CONFLICT');
 code(()=>planMissionCompletion('ASSIGNED',null,{
  action:'COMPLETE',source:'TOS',expectedVersion:-1
 }),'MISSION_COMPLETION_INVALID_EXPECTED_VERSION');
});
test('BO Reopen requires a meaningful reason',()=>{
 for(const reason of [undefined,'   ','too short','x'.repeat(501)]) {
  code(()=>planMissionCompletion('ASSIGNED',{status:'COMPLETED',version:1},{
   action:'REOPEN',source:'BO',expectedVersion:1,reason
  }),reason===undefined?'MISSION_COMPLETION_REASON_REQUIRED':'MISSION_COMPLETION_REASON_INVALID');
 }
});
test('TOS COMPLETE cannot claim a BO rejection reason',()=>code(()=>
 planMissionCompletion('ASSIGNED',null,{
  action:'COMPLETE',source:'TOS',expectedVersion:0,reason:'wrong'
 }),'MISSION_COMPLETION_UNEXPECTED_REASON'));
test('Unchecked and Diary-only values cannot trigger a Core COMPLETE event',()=>{
 assert.equal(isExplicitTosCompletion(true),true);
 for(const value of [false,null,undefined,0,1,'true',{},[]])assert.equal(isExplicitTosCompletion(value),false);
});
