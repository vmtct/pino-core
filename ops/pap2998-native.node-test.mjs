import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {stageLesson,readNativeLesson} from '../src/modules/learning-mission/application/native-lesson-content.ts';
const sha=raw=>createHash('sha256').update(raw).digest('hex');
const body={schema:'pino.lesson/1',missionId:'01a29290-ac79-7b5c-8515-b03336b59b57',code:'AC-FIX-VER-CHR-M1-01',version:2,revision:1,
  sections:Array.from({length:8},(_,i)=>({heading:String(i),markdown:'- [ ] A',checklist:['A']}))};
const raw=JSON.stringify(body);
const grant={...body,sha256:sha(raw),assignmentId:'a',assignmentVersion:1,admitted:true,title:'A'};
test('Immutable write, retry, pinned read and late revocation',async()=>{
  let data;
  const bucket={put:async(k,v,o)=>{assert.equal(o.onlyIf.etagDoesNotMatch,'*');if(data)return null;data=v;return {};},
    get:async()=>({size:data.length,text:async()=>data})};
  assert.equal((await stageLesson(bucket,grant,raw)).created,true);
  assert.equal((await stageLesson(bucket,grant,raw)).created,false);
  const lesson=await readNativeLesson(bucket,async()=>grant);
  assert.equal(lesson.blocks.filter(b=>b.type==='todo').length,8);
  for(const changed of [null,{...grant,assignmentVersion:2},{...grant,revision:2}]){
    let calls=0;
    await assert.rejects(readNativeLesson(bucket,async()=>calls++?changed:grant),/LESSON_UNAVAILABLE/);
  }
  data+=' ';
  await assert.rejects(readNativeLesson(bucket,async()=>grant),/LESSON_UNAVAILABLE/);
});
test('Denied before storage and wrong version before write',async()=>{
  await assert.rejects(readNativeLesson({},async()=>null),/LESSON_UNAVAILABLE/);
  await assert.rejects(stageLesson({},{...grant,version:3},raw),/LESSON_UNAVAILABLE/);
});
