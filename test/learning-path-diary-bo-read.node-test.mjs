import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatchBoPathDiaryRead} from '../src/transport/bo/path-diary-read-transport.ts';
import {DomainError} from '../src/platform/errors/domain-error.ts';
import {ErrorCode} from '../src/platform/errors/error-codes.ts';
import {PathDiaryError} from '../src/modules/learning-mission/domain/path-diary.ts';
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
  {id:diary,subscription_id:null,center_id:center,path_key:path,student_id:'student-1',teaching_context_key:cls+':2026-10-20',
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
 const run=(method,route,injected)=>dispatchBoPathDiaryRead({DB:db},ctx,access,principal,{method,path:route},injected);
 const readMedia=(method,route,reader)=>dispatchBoPathDiaryRead({DB:db},ctx,access,principal,{method,path:route},
  {service:{get:async()=>null},list:async()=>[],reader});
 return {run,readMedia,resources,disable:()=>{enabled=false}};
}
test('BO list uses Core Diary truth and omits unauthorized Path',async()=>{
 const h=setup(),res=await h.run('GET','learning/path-diaries?centerId='+center+'&localDate=2026-10-20');
 assert.equal(res.status,200);assert.equal(res.body.data.diaries.length,1);
 assert.equal(res.body.data.diaries[0].id,diary);
 assert.equal(res.body.data.diaries[0].subscriptionLinked,false);
 assert.equal(Object.hasOwn(res.body.data.diaries[0],"subscription_id"),false);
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

test('BO evidence list/detail use same authorized private reader and reject write',async()=>{
 const h=setup(),calls=[];
 const reader={list:async(...args)=>{calls.push(['list',...args]);return [{id:other,diaryId:diary}]},
  read:async(...args)=>{calls.push(['read',...args]);return {id:other,diaryId:diary,base64:'PRIVATE'}}};
 const a=await h.readMedia('GET','learning/path-diaries/'+diary+'/evidence?centerId='+center,reader);
 assert.equal(a.status,200);assert.equal(a.body.data[0].id,other);
 const b=await h.readMedia('GET','learning/path-diaries/'+diary+'/evidence/'+other+'?centerId='+center,reader);
 assert.equal(b.body.data.base64,'PRIVATE');
 assert.equal(calls[0][2],diary);assert.equal(calls[1][4],other);
 await assert.rejects(h.readMedia('POST','learning/path-diaries/'+diary+'/evidence?centerId='+center,reader),
  e=>e.httpStatus===405);
});
test('BO translates private evidence absent/error instead of leaking internal errors',async()=>{
 const h=setup(),reader={list:async()=>{throw new PathDiaryError('DIARY_EVIDENCE_NOT_FOUND')},
  read:async()=>{throw new PathDiaryError('DIARY_EVIDENCE_UNAVAILABLE')}};
 await assert.rejects(h.readMedia('GET','learning/path-diaries/'+diary+'/evidence?centerId='+center,reader),
  e=>e.httpStatus===404);
 await assert.rejects(h.readMedia('GET','learning/path-diaries/'+diary+'/evidence/'+other+'?centerId='+center,reader),
  e=>e.httpStatus===409);
});

test('BO pages by visible Diary ACL, never reveals denied rows via hasMore',async()=>{
 const h=setup();
 const records=['denied-before','allowed-one','denied-middle','allowed-two','denied-after'];
 const injected={
  service:{get:async(_ctx,id)=>{
   if(id.startsWith('denied'))throw new DomainError({code:ErrorCode.AccessPermissionDenied,
    message:'Narrow Path denied',category:'forbidden',httpStatus:403});
   return {id};
  }},
  list:async(_center,_day,limit,offset)=>records.slice(offset,offset+limit).map(id=>({id})),
 };
 const url='learning/path-diaries?centerId='+center+'&localDate=2026-10-20&limit=1&offset=';
 const first=await h.run('GET',url+'0',injected);
 assert.deepEqual(first.body.data.diaries.map(x=>x.id),['allowed-one']);
 assert.equal(first.body.data.hasMore,true,'only the next authorized Diary is counted');
 const second=await h.run('GET',url+'1',injected);
 assert.deepEqual(second.body.data.diaries.map(x=>x.id),['allowed-two']);
 assert.equal(second.body.data.hasMore,false,'trailing denied Diary is not discoverable');
 const empty=await h.run('GET',url+'2',injected);
 assert.deepEqual(empty.body.data.diaries,[]);
 assert.equal(empty.body.data.hasMore,false);
 const restricted={...injected,list:async()=>[{id:'denied-only'}]};
 const denied=await h.run('GET',url+'0',restricted);
 assert.deepEqual(denied.body.data.diaries,[]);
 assert.equal(denied.body.data.hasMore,false);
});

test('BO observation detail/list never projects legacy Diary-owned Mission outcomes',async()=>{
 const h=setup();
 const oldMission={id:other,missionId:other,completed:true,outcomeSavedVersion:2};
 const injected={
  service:{get:async()=>({id:diary,studentId:'student-1',notes:'Teacher observation',
   version:2,status:'REGISTERED',missions:[oldMission]})},
  list:async()=>[{id:diary}],
 };
 const detail=await h.run('GET','learning/path-diaries/'+diary+'?centerId='+center,injected);
 assert.equal(detail.body.data.id,diary);
 assert.equal(detail.body.data.centerId,center);
 assert.equal(detail.body.data.notes,'Teacher observation');
 assert.equal(detail.body.data.studentDisplayName,null);
 assert.equal(detail.body.data.runningClassDisplayName,null);
 assert.equal(detail.body.data.centerDisplayName,null);
 assert.equal(detail.body.data.registeredByDisplayName,null);
 assert.equal(Object.hasOwn(detail.body.data,'missions'),false,'legacy Mission child is not StudentMissionResult');
 const list=await h.run('GET','learning/path-diaries?centerId='+center+'&localDate=2026-10-20',injected);
 assert.equal(list.body.data.diaries.length,1);
 assert.equal(list.body.data.diaries[0].id,diary);
 assert.equal(list.body.data.diaries[0].centerId,center);
 assert.equal(list.body.data.diaries[0].studentDisplayName,null);
 assert.equal(list.body.data.diaries[0].runningClassDisplayName,null);
 assert.equal(list.body.data.diaries[0].centerDisplayName,null);
 assert.equal(list.body.data.diaries[0].registeredByDisplayName,null);
 assert.equal(Object.hasOwn(list.body.data.diaries[0],'missions'),false);
});

test('PAP-1254 BO source Mission links are read-only',async()=>{
 const h=setup();
 const link={id:other,diaryId:diary,missionId:other};
 const injected={service:{get:async()=>null},list:async()=>[],linkReader:{list:async()=>[link]}};
 const url='learning/path-diaries/'+diary+'/mission-links?centerId='+center;
 const response=await h.run('GET',url,injected);
 assert.equal(response.status,200);
 assert.deepEqual(response.body.data,[link]);
 await assert.rejects(h.run('POST',url,injected),e=>e.httpStatus===405);
});

test('PAP-2222 · Core Diary read projections preserve IDs and return authorized labels on BO relation, list and detail',async()=>{
 const h=setup(),studentProfile='33333333-3333-7333-8333-333333333333';
 const value={id:diary,centerId:center,studentId:studentProfile,runningClassId:cls,
  registeredByUserId:actor,notes:'Teacher observation',version:3,status:'REGISTERED',
  missions:[{id:other,missionId:other,completed:true}]};
 const labels={studentDisplayName:'Test Student',runningClassDisplayName:'Piano · Độc tấu',
  centerDisplayName:'Cần Thơ',registeredByDisplayName:'Nguyễn Thị Trang'};
 const calls=[];
 const injected={
  service:{get:async()=>value},
  list:async()=>[{id:diary}],
  listStudent:async()=>[{id:diary}],
  linkReader:{list:async()=>[]},
  labelProjector:async(source,scopeCenterId)=>{calls.push({source,scopeCenterId});return labels;},
 };
 const detail=await h.run('GET','learning/path-diaries/'+diary+'?centerId='+center,injected);
 const list=await h.run('GET','learning/path-diaries?centerId='+center+'&localDate=2026-10-20',injected);
 const relation=await h.run('GET','learning/students/'+studentProfile+'/path-diaries?centerId='+center,injected);
 for(const item of [detail.body.data,list.body.data.diaries[0],relation.body.data.diaries[0]]){
  assert.equal(item.id,diary);assert.equal(item.studentId,studentProfile);
  assert.equal(item.studentDisplayName,'Test Student');
  assert.equal(item.runningClassDisplayName,'Piano · Độc tấu');
  assert.equal(item.centerDisplayName,'Cần Thơ');
  assert.equal(item.registeredByDisplayName,'Nguyễn Thị Trang');
  assert.equal(Object.hasOwn(item,'missions'),false);
 }
 assert.equal(calls.length,3);
 assert(calls.every(({scopeCenterId})=>scopeCenterId===center));
 assert.deepEqual(calls[0].source,{studentId:studentProfile,runningClassId:cls,registeredByUserId:actor});
});
