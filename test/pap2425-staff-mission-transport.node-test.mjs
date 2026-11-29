import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeStaffMissionRequest,dispatchStaffMissionCandidate} from '../src/transport/staff-mission-candidate.ts';
const id=n=>'01990000-0000-7000-8000-'+String(n).padStart(12,'0');
const center=id(1),assignment=id(2),mission=id(3),path='learning/staff-mission-assignments',catalog='learning/staff-mission-catalog';
const key='staff-mission-test',tos={centerId:center},bo={resource:{centerId:center}};
const reject=(fn,status)=>assert.throws(fn,e=>e.httpStatus===status);
test('strict candidate namespace, exact read and mutation DTO, no supplied source or subject',()=>{
 assert.equal(decodeStaffMissionRequest('BO',{method:'GET',path:'learning/mission-assignments'}),null);
 assert.deepEqual(decodeStaffMissionRequest('TOS',{method:'GET',path:catalog,body:{...tos,limit:10}}),{op:'CATALOG',centerId:center,limit:10});
 assert.deepEqual(decodeStaffMissionRequest('BO',{method:'GET',path:path+'/'+assignment,...bo}),{op:'LIST',centerId:center,limit:50,assignmentId:assignment});
 assert.deepEqual(decodeStaffMissionRequest('TOS',{method:'POST',path,body:{...tos,missionId:mission},idempotencyKey:key}),{op:'REGISTER',centerId:center,missionId:mission,idempotencyKey:key});
 assert.deepEqual(decodeStaffMissionRequest('BO',{method:'POST',path:path+'/'+assignment+'/reopen',...bo,body:{expectedVersion:2,reason:' Correct evidence '},idempotencyKey:key}),{op:'REOPEN',centerId:center,assignmentId:assignment,expectedVersion:2,reason:'Correct evidence',idempotencyKey:key});
 reject(()=>decodeStaffMissionRequest('TOS',{method:'POST',path,body:{...tos,missionId:mission,staffMemberId:id(5)},idempotencyKey:key}),400);
 reject(()=>decodeStaffMissionRequest('BO',{method:'POST',path:path+'/'+assignment+'/complete',...bo,body:{expectedVersion:1,source:'TOS'},idempotencyKey:key}),400);
});
test('reject wrong surfaces, malformed routes, methods, ambiguous center, bad pagination and CAS',()=>{
 reject(()=>decodeStaffMissionRequest('BO',{method:'GET',path:catalog,...bo}),404);
 reject(()=>decodeStaffMissionRequest('TOS',{method:'POST',path:path+'/'+assignment+'/complete',body:tos,idempotencyKey:key}),404);
 reject(()=>decodeStaffMissionRequest('BO',{method:'POST',path:path+'/'+assignment+'/cancel',...bo,idempotencyKey:key}),404);
 reject(()=>decodeStaffMissionRequest('TOS',{method:'GET',path:path+'//'+assignment,body:tos}),404);
 reject(()=>decodeStaffMissionRequest('BO',{method:'DELETE',path,...bo}),405);
 reject(()=>decodeStaffMissionRequest('TOS',{method:'GET',path,body:{...tos,limit:101}}),400);
 reject(()=>decodeStaffMissionRequest('BO',{method:'GET',path,...bo,body:{centerId:center}}),400);
 reject(()=>decodeStaffMissionRequest('TOS',{method:'GET',path,body:tos,...bo}),400);
 reject(()=>decodeStaffMissionRequest('BO',{method:'POST',path:path+'/'+assignment+'/complete',...bo,body:{expectedVersion:0},idempotencyKey:key}),400);
 reject(()=>decodeStaffMissionRequest('TOS',{method:'POST',path,body:{...tos,missionId:mission},idempotencyKey:'x'}),400);
 reject(()=>decodeStaffMissionRequest('BO',{method:'POST',path:path+'/'+assignment+'/reopen',...bo,body:{expectedVersion:2,reason:'short'},idempotencyKey:key}),400);
});
test('support or mismatched actor denied before database access',async()=>{
 const db={prepare(){assert.fail('database accessed');}};
 const principal={userId:id(4),staffMemberId:id(5),externalProvider:'local_password',externalSubject:'local',email:'local@pino.invalid'};
 const ctx={environment:'development',actor:{actorType:'user',actorId:id(4),subject:'local'}};
 const r={method:'GET',path,body:tos};
 await assert.rejects(()=>dispatchStaffMissionCandidate(db,ctx,{...principal,externalProvider:'support'},'TOS',r),e=>e.httpStatus===403);
 await assert.rejects(()=>dispatchStaffMissionCandidate(db,{...ctx,actor:{...ctx.actor,subject:'foreign'}},principal,'TOS',r),e=>e.httpStatus===403);
 assert.equal(await dispatchStaffMissionCandidate(db,ctx,principal,'BO',{method:'GET',path:'learning/mission-assignments'}),null);
});
