import test from 'node:test';
import assert from 'node:assert/strict';
import {editorTarget,readerTarget} from '../src/transport/mission-lesson-pilots.ts';

test('private editor isolates pilot roots, QA center and legacy mapping',()=>{
 const config={center:'01a2724a-8c36-7c8f-ad95-d9e3521fff6d',mission:'01a27008-94ea-760b-a781-02caee54fc9c',root:'original'};
 const path=id=>'/learning/missions/'+id+'/lesson-source';
 const fixed='01a29290-ac79-7b5c-8515-b03336b59b57';
 const elective='01a29290-aa48-7f99-8880-5fec047644df';
 assert.deepEqual(editorTarget(config,path(fixed)),{mission:fixed,root:'43b8156e-326f-8170-81e8-dc25b5541223'});
 assert.deepEqual(editorTarget(config,path(elective)),{mission:elective,root:'43b8156e-326f-8186-bf44-fbfef3f75f11'});
 assert.equal(editorTarget(config,path(config.mission)).root,config.root);
 assert.equal(editorTarget({...config,center:config.mission},path(fixed)),null);
 for(const invalid of [path(elective)+'/',path(fixed)+'\\n',path(fixed.slice(0,-1)+'0')])
  assert.equal(editorTarget(config,invalid),null);
});

test('only the dedicated historical occurrence selects a pilot root for document and media',()=>{
 const config={center:'01a2724a-8c36-7c8f-ad95-d9e3521fff6d',assignment:'01a27886-4c5d-7df2-9585-11cdfbc6d930',mission:'legacy',root:'legacy'};
 const cls='01a27766-520e-76e7-8652-a3bba4d3de07',date='2026-12-15';
 const query={centerId:config.center,studentId:'01a277a6-91f7-76ff-ba63-c6f6830a6a59',runningClassId:cls,localDate:date,teachingContextKey:cls+':'+date,missionId:'01a29290-aa48-7f99-8880-5fec047644df'};
 const url=new URL('https://local.invalid/learning/mission-assignments/01a27886-4c5d-7df2-9585-11cdfbc6d931/lesson-plan?'+new URLSearchParams(query));
 for(const suffix of ['','/media/4398156e-326f-818f-b5fd-ee8985581e43']){
  const u=new URL(url);u.pathname+=suffix;
  assert.equal(readerTarget(config,u).root,'43b8156e-326f-8186-bf44-fbfef3f75f11');
  for(const key of Object.keys(query)){
   const tampered=new URL(u);tampered.searchParams.set(key,'other');
   assert.equal(readerTarget(config,tampered),null);
  }
  u.searchParams.append('missionId',query.missionId);
  assert.equal(readerTarget(config,u),null);
 }
});
