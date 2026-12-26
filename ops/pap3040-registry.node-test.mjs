import test from 'node:test';
import assert from 'node:assert/strict';
import {lessonRegistry,publishLesson,PublicationConflict,InvalidLesson} from '../src/modules/learning-mission/application/lesson-registry.ts';

const missionId='01900000-0000-7000-8000-000000000123';
const actor='01900000-0000-7000-8000-000000000456';
function request(revision=1){
 const sections=['Checklist nhiệm vụ','Mở rộng','Mục tiêu','Yêu cầu nhiệm vụ','Chuẩn bị','Hướng dẫn','Nghiệm thu','Nguồn học thuật và lưu ý triển khai']
  .map(heading=>({heading,markdown:'- [ ] Lesson',checklist:['Lesson']}));
 return {expectedRevision:revision-1,document:{schema:'pino.lesson/1',missionId,code:'AC-NEW',version:1,revision,sections}};
}
function store(){
 let counter=0;
 const rows=new Map();
 return {rows,get:async k=>rows.get(k)??null,put:async(k,v,options)=>{
  if(options.onlyIf.etagDoesNotMatch==='*'?rows.has(k):rows.get(k)?.etag!==options.onlyIf.etagMatches)return null;
  const obj={etag:String(++counter),size:v.length,text:async()=>v,json:async()=>JSON.parse(v)};
  rows.set(k,obj);return obj;
 }};
}
test('New mission, replay, conflict and revision update without a code allowlist',async()=>{
 const bucket=store(),send=req=>publishLesson(bucket,missionId,actor,req,async()=>true);
 const a=await send(request());
 assert.deepEqual(await send(request()),a);
 assert.equal(bucket.rows.size,2);
 const changed=request();changed.document.sections[1].markdown='Other';changed.document.sections[1].checklist=[];
 await assert.rejects(send(changed),PublicationConflict);
 await assert.rejects(send(request(3)),PublicationConflict);
 const b=await send(request(2));
 assert.notEqual(b.sha256,a.sha256);
 assert.equal((await lessonRegistry(bucket)).entries.get(missionId).revision,2);
 await assert.rejects(send(request()),PublicationConflict);
});
test('No activation on wrong mission, incomplete content, lost access or changed version',async()=>{
 const bucket=store();
 for(const patch of [{missionId:actor},{sections:[]},{code:'bad/path'}]){
  const req=request();Object.assign(req.document,patch);
  await assert.rejects(publishLesson(bucket,missionId,actor,req,async()=>true),InvalidLesson);
 }
 assert.equal(bucket.rows.size,0);
 let calls=0;
 await assert.rejects(publishLesson(bucket,missionId,actor,request(),async()=>++calls===1),PublicationConflict);
 assert.equal((await lessonRegistry(bucket)).entries.size,0);
});
test('Overlapping publications cannot replace the same registry version',async()=>{
 const bucket=store();
 const results=await Promise.allSettled([missionId,actor].map(id=>{
  const req=request();req.document.missionId=id;
  return publishLesson(bucket,id,actor,req,async()=>true);
 }));
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.equal((await lessonRegistry(bucket)).entries.size,1);
});
