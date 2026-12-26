import test from 'node:test';
import assert from 'node:assert/strict';
import {lessonRuntimeConfig,dispatchMissionLessonRuntime,isLessonNamespace} from '../src/transport/mission-lesson-runtime.ts';
const id=n=>'12345678-1234-4234-8234-'+String(n).padStart(12,'0');
const env={APP_ENV:'staging',DB:new Proxy({}, {get(){throw new Error('DB must not be touched')}}),LESSON_M2_RUNTIME:'qa-private',LESSON_M2_QA_CENTER:id(1),LESSON_M2_QA_MISSION:id(2),LESSON_M2_QA_ASSIGNMENT:id(3),LESSON_M2_QA_STAFF:id(4),LESSON_M2_QA_MANAGER:id(5),LESSON_M2_ROOT:id(6),LESSON_M2_NOTION_VERSION:'2022-06-28',LESSON_M2_NOTION_TOKEN:'synthetic-test-only',LESSON_M2_MEDIA_HOSTS:'prod-files-secure.s3.us-west-2.amazonaws.com'};
const ctx={environment:'staging',requestId:'test',actor:{actorType:'user',actorId:id(4)}};
const staff={userId:id(4),staffMemberId:id(7)};
const access=new Proxy({}, {get(){throw new Error('ACL must not be touched')}});
const base='learning/mission-assignments/'+id(3)+'/lesson-plan';
test('disabled, production, missing or malformed config fails closed; config never exposes token',()=>{
 assert.equal(lessonRuntimeConfig({...env,LESSON_M2_RUNTIME:undefined}),null);
 for(const patch of [{APP_ENV:'production'},{LESSON_M2_ROOT:'https://notion.so/'+id(6)},{LESSON_M2_NOTION_TOKEN:''},{LESSON_M2_MEDIA_HOSTS:'attacker.example'},{LESSON_M2_QA_MANAGER:id(4)}])assert.equal(lessonRuntimeConfig({...env,...patch}),null);
 const c=lessonRuntimeConfig(env);assert.equal(c.root,id(6));assert(!JSON.stringify(c).includes(env.LESSON_M2_NOTION_TOKEN));
});
test('only the private namespace is intercepted; malformed path descendants cannot fall through',async()=>{
 assert(isLessonNamespace('TOS',{path:base+'/unexpected',method:'GET'}));
 assert(isLessonNamespace('BO',{path:'learning/missions/'+id(2)+'/lesson-source/foo',method:'GET'}));
 assert.equal(await dispatchMissionLessonRuntime('TOS',env,ctx,access,staff,{path:'learning/mission-assignments',method:'GET'}),null);
});
test('default-off, unsupported actor, alternate assignment and POST do not reach provider, DB or ACL',async()=>{
 for(const [e,c,p,r] of [
  [{...env,LESSON_M2_RUNTIME:undefined},ctx,staff,{path:base,method:'GET'}],
  [env,{...ctx,actor:{...ctx.actor,support:{}}},staff,{path:base,method:'GET'}],
  [env,ctx,{...staff,userId:id(88)},{path:base,method:'GET'}],
  [env,ctx,staff,{path:'learning/mission-assignments/'+id(99)+'/lesson-plan',method:'GET'}],
  [env,ctx,staff,{path:base,method:'POST'}]]) {
  const result=await dispatchMissionLessonRuntime('TOS',e,c,access,p,r);assert.equal(result.status,404);
 }
 const result=await dispatchMissionLessonRuntime('BO',env,ctx,access,staff,{path:'learning/missions/'+id(2)+'/lesson-source',method:'PATCH'});assert.equal(result.status,404);
});

test('Published Staging missions require private storage even with legacy provider configured',async()=>{
 for(const missionId of ["01a2aff3-3b2c-774c-b13d-e7ac99c50e93","01a2aff3-3ddf-75f6-908c-776e957cc02d","01a2aff3-4075-780a-b822-2dc2d1b93ba6","01a2aff3-4323-79d9-b879-2d1f71b443d9","01a2aff3-459d-7d1f-bd1d-bf68dd1206ff","01a2aff3-47fb-7f3d-93cc-b7446d77c353","01a2aff3-4aa1-70fc-911e-46ec9af7d616","01a2aff3-4d13-7387-b57e-1662d81f0b36","01a2aff3-4fa5-7847-89c8-b37da957fc00","01a2aff3-5236-79a1-9ac2-246e5b74a16c","01a2ab8a-9145-731b-983c-e6f983ef2538","01a2ab8a-976e-726a-acba-1f702d233ebb",'01a29290-ac79-7b5c-8515-b03336b59b57','01a29290-aa48-7f99-8880-5fec047644df']){
  const request={method:'GET',path:base+'?missionId='+missionId};
  assert.equal((await dispatchMissionLessonRuntime('TOS',env,ctx,access,staff,request)).status,404);
  const support={...ctx,actor:{...ctx.actor,support:{}}};
  await assert.rejects(dispatchMissionLessonRuntime('TOS',{...env,LESSON_CONTENT:{}},support,access,staff,
   {method:'GET',path:base+'?'+new URLSearchParams({missionId,centerId:id(1),studentId:id(8),runningClassId:id(9),localDate:'2026-12-24',teachingContextKey:id(9)+':2026-12-24'})}));
 }
});
