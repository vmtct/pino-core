import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {dispatchFounderPathDiaryRead} from '../src/transport/founder/founder-path-diary-read.ts';
import {DomainError} from '../src/platform/errors/domain-error.ts';
import {ErrorCode} from '../src/platform/errors/error-codes.ts';

const centerA='018dfafb-8840-7a22-a95f-785cc68d4f02';
const centerB='018dfafb-8840-7a22-a95f-785cc68d4f04';
const diaryA='018dfafb-8840-7a22-a95f-785cc68d4f09';
const diaryB='018dfafb-8840-7a22-a95f-785cc68d4f10';
const evidenceId='018dfafb-8840-7a22-a95f-785cc68d4f11';
const principal={userId:'018dfafb-8840-7a22-a95f-785cc68d4f05',
 externalSubject:'founder-test',email:'founder@example.invalid',staffMemberId:null};
function fixture(){
 const s=new DatabaseSync(':memory:');
 s.exec(readFileSync(new URL('../migrations/0152_learning_path_diaries_v18b.sql',import.meta.url),'utf8'));
 const insert=s.prepare('INSERT INTO learning_path_diaries(id,center_id,student_id,teaching_context_key,path_key,registered_at,registered_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)');
 insert.run(diaryA,centerA,'studentA','class:2026-10-30','ART','2026-10-30T09:00:00Z',principal.userId,'2026-10-30T09:00:00Z','2026-10-30T09:00:00Z');
 insert.run(diaryB,centerB,'studentB','class:2026-10-29','MUSIC','2026-10-29T09:00:00Z',principal.userId,'2026-10-29T09:00:00Z','2026-10-29T09:00:00Z');
 const db={prepare(sql){const statement=s.prepare(sql);return{bind(...args){return{
  all:async()=>({results:statement.all(...args)}),
  first:async()=>statement.get(...args)??null,
 };}}}};
 let allow=true,valid=true;
 const called=[];
 const access={validatePrincipal:async()=>{if(!valid)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'Inactive',category:'forbidden',httpStatus:403});},
 authorize:async(_principal,key,scope)=>{called.push([key,scope]);if(!allow)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'No global permission',category:'forbidden',httpStatus:403});}};
 const env={DB:db,APP_ENV:'staging',MEMBER_MEDIA:null,MEMBER_MEDIA_BUCKET_IDENTITY:null};
 const run=(method,path,body={},injected)=>dispatchFounderPathDiaryRead(env,{method,path,body},principal,access,injected);
 return {run,called,disable:()=>allow=false,deactivate:()=>valid=false,close:()=>s.close()};
}
test('HO Global Diary returns same Core row IDs across Centers, with server Center/date filtering',async()=>{
 const h=fixture();
 try{
  const all=await h.run('GET','learning/path-diaries',{limit:1,offset:0});
  assert.equal(all.status,200);assert.equal(all.body.data.diaries[0].id,diaryA);
  assert.equal(all.body.data.hasMore,true);
  const next=await h.run('GET','learning/path-diaries',{limit:1,offset:1});
  assert.equal(next.body.data.diaries[0].id,diaryB);
  const filtered=await h.run('GET','learning/path-diaries',{centerId:centerB,localDate:'2026-10-29'});
  assert.deepEqual(filtered.body.data.diaries.map(d=>d.id),[diaryB]);
  const wrongDay=await h.run('GET','learning/path-diaries',{centerId:centerB,localDate:'2026-10-30'});
  assert.deepEqual(wrongDay.body.data.diaries,[]);
  const detail=await h.run('GET','learning/path-diaries/'+diaryB);
  assert.equal(detail.body.data.centerId,centerB);
  assert.equal(detail.body.data.studentId,'studentB');
  assert.equal(detail.body.data.studentDisplayName,null);
  assert.equal(detail.body.data.runningClassDisplayName,null);
  assert.equal(detail.body.data.centerDisplayName,null);
  assert.equal(detail.body.data.registeredByDisplayName,null);
  assert.equal(Object.hasOwn(detail.body.data,'missions'),false,'HO does not project legacy Mission child outcomes');
  assert(h.called.every(([key,scope])=>key==='learning.diary.global.view'&&Object.keys(scope).length===0));
 }finally{h.close();}
});
test('HO Diary rejects non-read actions, unauthorized global permission, inactive principal and malformed filters',async()=>{
 const h=fixture();
 try{
  await assert.rejects(h.run('POST','learning/path-diaries',{}),e=>e.httpStatus===405);
  await assert.rejects(h.run('GET','learning/path-diaries',{centerId:'not-id'}),e=>e.httpStatus===400);
  await assert.rejects(h.run('GET','learning/path-diaries',{localDate:'2026-02-30'}),e=>e.httpStatus===400);
  await assert.rejects(h.run('GET','learning/path-diaries',{limit:101}),e=>e.httpStatus===400);
  await assert.rejects(h.run('GET','learning/path-diaries',{random:'not allowed'}),e=>e.httpStatus===400);
  h.disable();
  await assert.rejects(h.run('GET','learning/path-diaries',{}),e=>e.httpStatus===403);
  h.deactivate();
  await assert.rejects(h.run('GET','learning/path-diaries/'+diaryA,{}),e=>e.httpStatus===403);
 }finally{h.close();}
});
test('HO Diary media remains reader-gated, does not expose R2 keys or admit write',async()=>{
 const h=fixture(),reads=[];
 const reader={list:async(...args)=>{reads.push(args);return [{id:evidenceId,diaryId:diaryB}]},
  read:async(...args)=>{reads.push(args);return {id:evidenceId,diaryId:diaryB,base64:'AUTHORIZED'}}};
 try{
  const list=await h.run('GET','learning/path-diaries/'+diaryB+'/evidence',{}, {reader});
  assert.equal(list.body.data[0].diaryId,diaryB);
  const item=await h.run('GET','learning/path-diaries/'+diaryB+'/evidence/'+evidenceId,{}, {reader});
  assert.equal(item.body.data.base64,'AUTHORIZED');
  assert.equal(reads[0][2],centerB);
  await assert.rejects(h.run('PATCH','learning/path-diaries/'+diaryB+'/evidence/'+evidenceId,{}, {reader}),e=>e.httpStatus===405);
  assert.equal(await h.run('GET','not-a-diary',{}),null);
 }finally{h.close();}
});

test('PAP-1254 HO GLOBAL Mission links route verifies live Founder permission and read only',async()=>{
 const h=fixture();
 const link={id:evidenceId,diaryId:diaryB,missionId:evidenceId};
 const read={list:async()=>[link]};
 try {
  const path='learning/path-diaries/'+diaryB+'/mission-links';
  const result=await h.run('GET',path,{}, {linkReader:read});
  assert.equal(result.status,200);
  assert.deepEqual(result.body.data,[link]);
  h.disable();
  await assert.rejects(h.run('GET',path,{}, {linkReader:read}),e=>e.httpStatus===403);
  await assert.rejects(h.run('PATCH',path,{}, {linkReader:read}),e=>e.httpStatus===405);
 }finally {h.close()}
});

test('HO GLOBAL Diary list and detail project related labels while preserving canonical IDs',async()=>{
 const h=fixture(),calls=[];
 const labelProjector=async(source,centerId)=>{
  calls.push({source,centerId});
  return {
   studentDisplayName:source.studentId==='studentB'?'Test Student B':'Test Student A',
   runningClassDisplayName:source.runningClassId?'Piano · Độc tấu':null,
   centerDisplayName:centerId===centerB?'Cần Thơ':'Center A',
   registeredByDisplayName:'Nguyễn Thị Trang',
  };
 };
 try{
  const list=await h.run('GET','learning/path-diaries',{limit:2},{labelProjector});
  const [a,b]=list.body.data.diaries;
  assert.equal(a.id,diaryA);assert.equal(a.studentId,'studentA');
  assert.equal(a.studentDisplayName,'Test Student A');assert.equal(a.centerDisplayName,'Center A');
  assert.equal(a.runningClassDisplayName,null);assert.equal(a.registeredByDisplayName,'Nguyễn Thị Trang');
  assert.equal(b.id,diaryB);assert.equal(b.studentId,'studentB');
  assert.equal(b.studentDisplayName,'Test Student B');assert.equal(b.centerDisplayName,'Cần Thơ');
  const detail=await h.run('GET','learning/path-diaries/'+diaryB,{}, {labelProjector});
  assert.equal(detail.body.data.id,diaryB);assert.equal(detail.body.data.studentId,'studentB');
  assert.equal(detail.body.data.studentDisplayName,'Test Student B');
  assert.equal(detail.body.data.centerDisplayName,'Cần Thơ');
  assert.equal(calls.length,3);
  assert(calls.every(({centerId})=>centerId===centerA||centerId===centerB));
  assert(h.called.every(([key,scope])=>key==='learning.diary.global.view'&&Object.keys(scope).length===0));
 }finally{h.close();}
});
