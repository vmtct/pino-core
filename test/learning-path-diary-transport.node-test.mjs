import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatchTosPathDiaryTransport} from '../src/transport/tos/path-diary-transport.ts';
import {PathDiaryError} from '../src/modules/learning-mission/domain/path-diary.ts';
const id='018dfafb-8840-7a22-a95f-785cc68d4f01';
const center='018dfafb-8840-7a22-a95f-785cc68d4f02';
const path='018dfafb-8840-7a22-a95f-785cc68d4f03';
const student='018dfafb-8840-7a22-a95f-785cc68d4f04';
const mission='018dfafb-8840-7a22-a95f-785cc68d4f07';
const assignment='018dfafb-8840-7a22-a95f-785cc68d4f09';
const entry='018dfafb-8840-7a22-a95f-785cc68d4f08';
const source={status:'REGISTERED',id,studentId:student,teachingContextKey:id+':2026-10-20',pathKey:path,missions:[],version:1};
function harness() {
 const requests=[];
 const svc={
  get:async(...args)=>{requests.push(['get',...args]);return source;},
  resolveByOccurrence:async(...args)=>{requests.push(['resolve',...args]);return {state:'NOT_FOUND',diary:null};},
  findRegisterReceipt:async(...args)=>{requests.push(['receipt',...args]);return source;},
  register:async(...args)=>{requests.push(['register',...args]);return source;},
  saveDraft:async(...args)=>{requests.push(['draft',...args]);return source;},
  append:async(...args)=>{requests.push(['append',...args]);return source;},
  close:async(...args)=>{requests.push(['close',...args]);throw new PathDiaryError('PRIVATE_EVIDENCE_REQUIRED');},
 };
 const ctx={actor:{actorType:'user',actorId:'staff'},requestId:'req'};
 const principal={userId:'staff',staffMemberId:'staff-member'};
 const run=(method,route,body)=>dispatchTosPathDiaryTransport(
  {},ctx,{},principal,{method,path:route,idempotencyKey:'idem-1',...(body===undefined?{}:{body})},svc
 );
 return {run,requests};
}
const choice={missionId:mission,code:'ART-01',name:'Drawing'};
test('POST creates REGISTERED Diary only via Core service, with hashed idempotency',async()=>{
 const x=harness(),res=await x.run('POST','learning/path-diaries',{centerId:center,studentId:student,runningClassId:id,pathKey:path,teachingContextKey:id+':2026-10-20'});
 assert.equal(res.status,201);assert.equal(x.requests[0][0],'register');
 const input=x.requests[0][2];assert.equal(input.centerId,center);assert.equal(input.pathKey,path);
 assert.equal(input.mission,undefined);assert.match(input.idempotencyKeyHash,/^[0-9a-f]{64}$/);
 assert.match(input.requestFingerprint,/^[0-9a-f]{64}$/);
});
test('PAP-1219 TOS can register observation-only Diary without selecting Mission',async()=>{
 const x=harness(),res=await x.run('POST','learning/path-diaries',
  {centerId:center,studentId:student,runningClassId:id,pathKey:path,teachingContextKey:id+':2026-10-20'});
 assert.equal(res.status,201);
 assert.equal(x.requests[0][0],'register');
 assert.equal(x.requests[0][2].mission,undefined);
});
test('GET resolves Diary scoped to Center; unrelated paths pass through',async()=>{
 const x=harness(),res=await x.run('GET','learning/path-diaries/'+id+'?centerId='+center);
 assert.equal(res.status,200);assert.equal(x.requests[0][0],'get');
 assert.equal(x.requests[0][2],id);assert.equal(x.requests[0][3],center);
 assert.equal(await x.run('GET','learning/missions'),null);
});

test('PAP-2275 resolve-by-occurrence derives the exact class/date context and delegates to Core',async()=>{
 const x=harness();
 const route='learning/path-diaries/resolve?centerId='+center+'&runningClassId='+id+'&studentId='+student+
  '&pathKey='+path+'&localDate=2026-10-20';
 const result=await x.run('GET',route);
 assert.equal(result.status,200);assert.deepEqual(result.body.data,{state:'NOT_FOUND',diary:null});
 assert.equal(x.requests[0][0],'resolve');assert.equal(x.requests[0][2].centerId,center);
 assert.equal(x.requests[0][2].runningClassId,id);assert.equal(x.requests[0][2].studentId,student);
 assert.equal(x.requests[0][2].pathKey,path);
 assert.equal(x.requests[0][2].teachingContextKey,id+':2026-10-20');
 await assert.rejects(x.run('GET',route.replace('2026-10-20','2026-02-30')),e=>e.httpStatus===400);
 assert.equal(x.requests.length,1);
});
test('PAP-1341 GET accepts canonical BFF-forwarded Center in request body for Diary and Mission links',async()=>{
 const x=harness();
 const read=await x.run('GET','learning/path-diaries/'+id,{centerId:center});
 assert.equal(read.status,200);
 assert.deepEqual(x.requests[0].slice(0,4),['get',x.requests[0][1],id,center]);
 const calls=[];
 const link={id:entry,diaryId:id,missionId:mission,assignmentId:null};
 const links={list:async(...args)=>{calls.push(args);return [link];},link:async()=>{throw Error('not a GET')}};
 const result=await dispatchTosPathDiaryTransport({}, {actor:{actorType:'user',actorId:'staff'}},
  {},{userId:'staff',staffMemberId:'staff-member'},
  {method:'GET',path:'learning/path-diaries/'+id+'/mission-links',body:{centerId:center}},
  undefined,undefined,undefined,links);
 assert.equal(result.status,200);
 assert.deepEqual(result.body.data,[link]);
 assert.equal(calls[0][2],center);
});
test('PAP-1341 GET rejects missing, malformed or disagreeing forwarded Center before source read',async()=>{
 const x=harness();
 await assert.rejects(x.run('GET','learning/path-diaries/'+id,{}),e=>e.httpStatus===400);
 await assert.rejects(x.run('GET','learning/path-diaries/'+id,{centerId:'invalid-id'}));
 await assert.rejects(x.run('GET','learning/path-diaries/'+id+'?centerId='+center,
  {centerId:'018dfafb-8840-7a22-a95f-785cc68d4f99'}),e=>e.httpStatus===400);
 assert.equal(x.requests.length,0);
});
test('PAP-1219 notes-only Draft succeeds and rejects legacy child Mission writes',async()=>{
 const x=harness();
 const success=await x.run('POST','learning/path-diaries/'+id+'/draft',
  {centerId:center,expectedVersion:1,notes:'Observed today'});
 assert.equal(success.status,200);
 assert.equal(x.requests[0][0],'draft');
 assert.deepEqual(x.requests[0][4].outcomes,{});
 assert.equal(x.requests[0][4].notes,'Observed today');
 await assert.rejects(x.run('POST','learning/path-diaries',
  {centerId:center,studentId:student,runningClassId:id,pathKey:path,
   teachingContextKey:id+':2026-10-20',mission:choice}),
  e=>e.httpStatus===409&&e.message==='DIARY_MISSION_RESULT_WRITER_MOVED_TO_INDEPENDENT_CORE');
 await assert.rejects(x.run('POST','learning/path-diaries/'+id+'/draft',
  {centerId:center,expectedVersion:2,outcomes:{[entry]:true}}),
  e=>e.httpStatus===409&&e.message==='DIARY_MISSION_RESULT_WRITER_MOVED_TO_INDEPENDENT_CORE');
 await assert.rejects(x.run('POST','learning/path-diaries/'+id+'/missions',
  {centerId:center,expectedVersion:2,mission:choice}),
  e=>e.httpStatus===409&&e.message==='DIARY_MISSION_RESULT_WRITER_MOVED_TO_INDEPENDENT_CORE');
 assert.equal(x.requests.length,1,'rejected commands must never reach Core child writer');
});
test('Close rejects unverified proof with HTTP 409; ignores caller photo count',async()=>{
 const x=harness();
 await assert.rejects(x.run('POST','learning/path-diaries/'+id+'/close',
  {centerId:center,expectedVersion:2,interest:3,notes:'Class ended',confirmedEvidenceCount:999}),
  e=>{assert.equal(e.httpStatus,409);assert.equal(e.message,'PRIVATE_EVIDENCE_REQUIRED');return true;});
 assert.equal(x.requests[0][4].confirmedEvidenceCount,undefined);
});
test('Invalid verb, missing field and invalid completion reject with 400/405',async()=>{
 const x=harness();
 await assert.rejects(x.run('DELETE','learning/path-diaries/'+id,{}),e=>e.httpStatus===405);
 await assert.rejects(x.run('POST','learning/path-diaries',{centerId:center}),e=>e.httpStatus===400);
 await assert.rejects(x.run('POST','learning/path-diaries/'+id+'/draft',
  {centerId:center,expectedVersion:1,outcomes:{[entry]:'yes'}}),e=>e.httpStatus===400);
});

test('TOS private evidence upload forwards only bounded input to authenticated writer, never client object keys',async()=>{
 const calls=[];const media={upload:async(...args)=>{calls.push(args);return {id:entry,diaryId:id,byteSize:12}}};
 const result=await dispatchTosPathDiaryTransport({},{
  actor:{actorType:'user',actorId:'staff'},requestId:'r1'}, {},{userId:'staff',staffMemberId:'member'},
  {method:'POST',path:'learning/path-diaries/'+id+'/evidence',idempotencyKey:'photo-1',
   body:{centerId:center,mimeType:'image/png',base64:'iVBORw0KGgo=',objectKey:'public/forged',
    confirmedEvidenceCount:999}},undefined,media);
 assert.equal(result.status,201);
 assert.equal(calls.length,1);
 assert.equal(calls[0][1],id);
 assert.equal(calls[0][3].mimeType,'image/png');
 assert.equal(calls[0][3].base64,'iVBORw0KGgo=');
 assert.equal(calls[0][3].objectKey,undefined);
 assert.equal(calls[0][3].confirmedEvidenceCount,undefined);
 const reader={list:async()=>[{id:entry,diaryId:id}],read:async()=>({id:entry,diaryId:id,base64:'iVBORw0KGgo='})};
 const list=await dispatchTosPathDiaryTransport({}, {actor:{actorType:'user',actorId:'staff'}}, {},{userId:'staff',staffMemberId:'member'},
  {method:'GET',path:'learning/path-diaries/'+id+'/evidence?centerId='+center},undefined,undefined,reader);
 assert.equal(list.body.data[0].id,entry);
 const one=await dispatchTosPathDiaryTransport({}, {actor:{actorType:'user',actorId:'staff'}}, {},{userId:'staff',staffMemberId:'member'},
  {method:'GET',path:'learning/path-diaries/'+id+'/evidence/'+entry+'?centerId='+center},undefined,undefined,reader);
 assert.equal(one.body.data.base64,'iVBORw0KGgo=');
});

test('missing private R2 binding is an infrastructure failure, never a successful upload',async()=>{
 const media={upload:async()=>{throw new PathDiaryError('DIARY_PRIVATE_MEDIA_UNAVAILABLE')}};
 await assert.rejects(dispatchTosPathDiaryTransport({},{actor:{actorType:'user',actorId:'staff'}},
  {},{userId:'staff',staffMemberId:'member'},
  {method:'POST',path:'learning/path-diaries/'+id+'/evidence',idempotencyKey:'photo-2',
   body:{centerId:center,mimeType:'image/png',base64:'iVBORw0KGgo='}},undefined,media),
  error=>error.httpStatus===503);
});

// PAP-1254 / PAP-727: the new source-owned link endpoint is distinct from legacy /missions.
test('PAP-1254 TOS mission-links POST and GET bind the verified Assignment to the authenticated Diary',async()=>{
 const calls=[];
 const link={id:entry,diaryId:id,missionId:mission,assignmentId:assignment};
 const links={
  link:async(...args)=>{calls.push(['link',...args]);return link;},
  list:async(...args)=>{calls.push(['list',...args]);return [link];},
 };
 const ctx={actor:{actorType:'user',actorId:'staff'},requestId:'req-pap1254'};
 const principal={userId:'staff',staffMemberId:'staff-member'};
 const request={method:'POST',path:'learning/path-diaries/'+id+'/mission-links',idempotencyKey:'link-12345',
  body:{centerId:center,missionId:mission,assignmentId:assignment}};
 const created=await dispatchTosPathDiaryTransport({},ctx,{},principal,request,
  undefined,undefined,undefined,links);
 assert.equal(created.status,201);
 assert.equal(created.body.data.missionId,mission);
 assert.equal(calls[0][0],'link');
 assert.equal(calls[0][2],id);
 assert.equal(calls[0][3],center);
 assert.equal(calls[0][4].missionId,mission);
 assert.equal(calls[0][4].assignmentId,assignment);
 assert.match(calls[0][4].idempotencyKeyHash,/^[0-9a-f]{64}$/);
 const read=await dispatchTosPathDiaryTransport({},ctx,{},principal,
  {method:'GET',path:'learning/path-diaries/'+id+'/mission-links?centerId='+center},
  undefined,undefined,undefined,links);
 assert.equal(read.status,200);
 assert.deepEqual(read.body.data,[link]);
 assert.equal(calls[1][0],'list');
 assert.equal(calls[1][3],center);
});
test('PAP-1254 missing Mission link choice rejects without entering source writer',async()=>{
 let called=0;
 const links={link:async()=>{called++;return {}},list:async()=>[]};
 const ctx={actor:{actorType:'user',actorId:'staff'},requestId:'req-pap1254'};
 const principal={userId:'staff',staffMemberId:'staff-member'};
 await assert.rejects(dispatchTosPathDiaryTransport({},ctx,{},principal,
  {method:'POST',path:'learning/path-diaries/'+id+'/mission-links',idempotencyKey:'link-22222',
   body:{centerId:center}},undefined,undefined,undefined,links),e=>e.httpStatus===400);
 await assert.rejects(dispatchTosPathDiaryTransport({},ctx,{},principal,
  {method:'POST',path:'learning/path-diaries/'+id+'/mission-links',idempotencyKey:'link-22223',
   body:{centerId:center,missionId:mission}},undefined,undefined,undefined,links),e=>e.httpStatus===400);
 assert.equal(called,0);
 await assert.rejects(dispatchTosPathDiaryTransport({},ctx,{},principal,
  {method:'POST',path:'learning/path-diaries/'+id+'/missions',idempotencyKey:'link-33333',
   body:{centerId:center,missionId:mission,expectedVersion:1}},undefined,undefined,undefined,links),
  e=>e.httpStatus===409&&e.message==='DIARY_MISSION_RESULT_WRITER_MOVED_TO_INDEPENDENT_CORE');
 assert.equal(called,0);
});

test('PAP-1254 invalid canonical MissionId rejects HTTP 400 before link service',async()=>{
 let called=0;
 const links={link:async()=>{called++;return {}},list:async()=>[]};
 await assert.rejects(dispatchTosPathDiaryTransport({},
  {actor:{actorType:'user',actorId:'staff'},requestId:'r'}, {},{userId:'staff',staffMemberId:'member'},
  {method:'POST',path:'learning/path-diaries/'+id+'/mission-links',idempotencyKey:'idempotent-zz',
   body:{centerId:center,missionId:'not-a-canonical-id'}},undefined,undefined,undefined,links),
  error=>error.httpStatus===400);
 assert.equal(called,0);
});

test('PAP-1359 POST receipt reconciliation uses exact original Register fingerprint and read-only service',async()=>{
 const x=harness();
 const body={centerId:center,studentId:student,runningClassId:id,pathKey:path,teachingContextKey:id+':2026-10-20'};
 const result=await x.run('POST','learning/path-diaries/register-receipt',body);
 assert.equal(result.status,200);assert.equal(result.body.data.id,id);
 assert.equal(x.requests.length,1);assert.equal(x.requests[0][0],'receipt');
 const input=x.requests[0][2];
 assert.equal(input.centerId,center);assert.equal(input.studentId,student);
 assert.equal(input.runningClassId,id);assert.equal(input.pathKey,path);
 assert.match(input.idempotencyKeyHash,/^[0-9a-f]{64}$/);
 assert.match(input.requestFingerprint,/^[0-9a-f]{64}$/);
});
test('PAP-1359 receipt lookup rejects unsupported methods and legacy Mission input',async()=>{
 const x=harness();
 await assert.rejects(x.run('GET','learning/path-diaries/register-receipt',{centerId:center,studentId:student,
  runningClassId:id,pathKey:path,teachingContextKey:id+':2026-10-20'}),e=>e.httpStatus===405);
 await assert.rejects(x.run('POST','learning/path-diaries/register-receipt',{centerId:center,studentId:student,
  runningClassId:id,pathKey:path,teachingContextKey:id+':2026-10-20',mission:choice}),
  e=>e.httpStatus===409);
 assert.equal(x.requests.length,0);
});

test('PAP-1928 list validates exact occurrence scope before reading',async()=>{
 const x=harness();
 const query='learning/path-diaries?centerId='+center+'&runningClassId='+id+'&pathKey='+path;
 await assert.rejects(x.run('GET',query),e=>e.httpStatus===400&&e.message==='Missing localDate');
 await assert.rejects(x.run('GET',query+'&localDate=2026-10-20',{runningClassId:student}),e=>e.httpStatus===400&&e.message==='Conflicting runningClassId');
 assert.equal(x.requests.length,0);
});
