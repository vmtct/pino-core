import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatchBoPathDiaryRead} from '../src/transport/bo/path-diary-read-transport.ts';
import {DomainError} from '../src/platform/errors/domain-error.ts';
import {ErrorCode} from '../src/platform/errors/error-codes.ts';
const center='018dfafb-8840-7a22-a95f-785cc68d4f02';
const path='018dfafb-8840-7a22-a95f-785cc68d4f03';
const otherPath='018dfafb-8840-7a22-a95f-785cc68d4f08';
const cls='018dfafb-8840-7a22-a95f-785cc68d4f01';
const diary='018dfafb-8840-7a22-a95f-785cc68d4f09';
const other='018dfafb-8840-7a22-a95f-785cc68d4f10';
const actor='018dfafb-8840-7a22-a95f-785cc68d4f05';
function setup(){
 let enabled=true;
 const parents=[
  {id:diary,center_id:center,path_key:path,student_id:'student-1',teaching_context_key:cls+':2026-10-20',
   running_class_id:cls,status:'REGISTERED',interest:null,notes:null,difficulty:null,draft_saved_at:null,version:2},
  {id:other,center_id:center,path_key:otherPath,student_id:'student-2',teaching_context_key:cls+':2026-10-20',
   running_class_id:cls,status:'REGISTERED',interest:null,notes:null,difficulty:null,draft_saved_at:null,version:1},
 ];
 const db={prepare:sql=>({bind(...args){return {
  first:async()=>{
   if(sql.includes('SELECT * FROM learning_path_diaries WHERE id=?'))return parents.find(x=>x.id===args[0]&&x.center_id===args[1])??null;
   throw new Error('UNKNOWN QUERY '+sql);
  },
  all:async()=>{
   if(sql.includes('SELECT id FROM learning_path_diaries'))return {results:parents.filter(x=>x.center_id===args[0]&&x.teaching_context_key.endsWith(args[1])).map(x=>({id:x.id}))};
   if(sql.includes('SELECT * FROM learning_path_diary_missions'))return {results:[]};
   throw new Error('UNKNOWN QUERY '+sql);
  },
 };}})};
 const resources=[];
 const access={
  authorizeSurfaceEntry:async()=>{if(!enabled)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'BO not permitted',category:'forbidden',httpStatus:403});},
  authorize:async(_principal,perm,res)=>{resources.push({perm,res});if(res.pathId===otherPath)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'Path denied',category:'forbidden',httpStatus:403});}
 };
 const ctx={actor:{actorType:'user',actorId:actor},requestId:'bo-r1'};
 const principal={userId:actor,staffMemberId:null};
 const run=(method,route)=>dispatchBoPathDiaryRead({DB:db},ctx,access,principal,{method,path:route});
 return {run,resources,disable:()=>{enabled=false}};
}
test('BO list uses Core Diary truth and omits unauthorized Path',async()=>{
 const h=setup(),res=await h.run('GET','learning/path-diaries?centerId='+center+'&localDate=2026-10-20');
 assert.equal(res.status,200);assert.equal(res.body.data.diaries.length,1);
 assert.equal(res.body.data.diaries[0].id,diary);
 assert.equal(h.resources[0].res.centerId,center);assert.equal(h.resources[0].res.pathId,path);
 assert.equal(h.resources[0].perm,'session.roster.view');
});
test('BO detail reuses same Core Diary parent and disallows unauthorized rows',async()=>{
 const h=setup(),res=await h.run('GET','learning/path-diaries/'+diary+'?centerId='+center);
 assert.equal(res.status,200);assert.equal(res.body.data.version,2);
 await assert.rejects(h.run('GET','learning/path-diaries/'+other+'?centerId='+center),e=>e.httpStatus===403);
 assert.equal(await h.run('GET','learning/missions'),null);
});
test('BO never accepts mutation and refuses missing center, invalid date or pagination',async()=>{
 const h=setup();
 await assert.rejects(h.run('POST','learning/path-diaries?centerId='+center),e=>e.httpStatus===405);
 await assert.rejects(h.run('GET','learning/path-diaries?localDate=2026-10-20'),e=>e.httpStatus===400);
 await assert.rejects(h.run('GET','learning/path-diaries?centerId='+center+'&localDate=2026-02-30'),e=>e.httpStatus===400);
 await assert.rejects(h.run('GET','learning/path-diaries?centerId='+center+'&localDate=2026-10-20&limit=1000'),e=>e.httpStatus===400);
 h.disable();
 await assert.rejects(h.run('GET','learning/path-diaries?centerId='+center+'&localDate=2026-10-20'),e=>e.httpStatus===403);
});
