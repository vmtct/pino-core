import {describe,it,expect} from 'vitest';
import type {RequestContext} from '../src/app/request-context';
import type {AccessService} from '../src/modules/access-control/application/access-service';
import type {AccessPrincipal} from '../src/modules/access-control/domain/types';
import {dispatchLearningMissionTransport} from '../src/transport/bo/learning-mission-transport';
import {DomainError} from '../src/platform/errors/domain-error';
import {ErrorCode} from '../src/platform/errors/error-codes';

const principal={
  userId:'01900000-0000-7000-8000-000000000011',
  staffMemberId:null,externalProvider:'local_password',externalSubject:'pap1267-synthetic',email:'qa@example.invalid',
} as AccessPrincipal;
const context={requestId:'01900000-0000-7000-8000-000000000012',
 environment:'staging',actor:{actorType:'user',actorId:principal.userId,subject:'pap1267'}} as RequestContext;
const denied=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,
 message:'Denied',category:'forbidden',httpStatus:403});
const env={
 DB:{prepare:()=>({bind:()=>({
   all:()=>Promise.resolve({results:[]}),first:()=>Promise.resolve(null),
 })})},
} as unknown as Env;
const query={method:'GET',path:'learning/missions?status=ACTIVE&limit=10'};
const run=(access:unknown,request=query)=>dispatchLearningMissionTransport(env,context,access as AccessService,principal,request);
const access=(config:{
 entry?:()=>Promise<void>;
 catalog?:()=>Promise<void>;
 center?:()=>Promise<{global:boolean;centerIds:string[]}>;
})=>{
 const calls:string[]=[];
 return {calls,impl:{
  authorizeSurfaceEntry:async()=>{calls.push('entry');await config.entry?.();},
  authorize:async(_p:unknown,key:string)=>{calls.push(key);await config.catalog?.();},
  getAuthorizedBoFeatureCenterScope:async(_p:unknown,key:string)=>{
   calls.push('center:'+key);
   return config.center?.()??{global:false,centerIds:['01900000-0000-7000-8000-000000000013']};
  },
 }};
};
describe('PAP-1267 / Epic PAP-1188 BO Mission lookup least privilege',()=>{
 it('accepts an existing BO GLOBAL catalog viewer without requesting Assignment grant',async()=>{
  const a=access({});
  expect((await run(a.impl))?.status).toBe(200);
  expect(a.calls).toEqual(['entry','catalog.learning.view']);
 });
 it('accepts an authorized BO Center Assignment viewer without broad curriculum/catalog privilege',async()=>{
  const a=access({catalog:()=>Promise.reject(denied())});
  const r=await run(a.impl);
  expect(r).toMatchObject({status:200,body:{data:[]}});
  expect(a.calls).toEqual(['entry','catalog.learning.view','center:student.mission_assignment.view']);
 });
 it('fails closed when Center scope has no BO/Assignment intersection or actor is not BO entitled',async()=>{
  const a=access({catalog:()=>Promise.reject(denied()),center:()=>Promise.reject(denied())});
  await expect(run(a.impl)).rejects.toMatchObject({httpStatus:403,code:ErrorCode.AccessPermissionDenied});
  expect(a.calls).toEqual(['entry','catalog.learning.view','center:student.mission_assignment.view']);
  const b=access({entry:()=>Promise.reject(denied())});
  await expect(run(b.impl)).rejects.toMatchObject({httpStatus:403});
  expect(b.calls).toEqual(['entry']);
 });
 it('never swallows unrelated auth system errors or admits BO catalog writes',async()=>{
  const a=access({catalog:()=>Promise.reject(Error('AUTH_BACKEND_UNAVAILABLE'))});
  await expect(run(a.impl)).rejects.toThrow('AUTH_BACKEND_UNAVAILABLE');
  expect(a.calls).toEqual(['entry','catalog.learning.view']);
  const b=access({});
  await expect(run(b.impl,{method:'POST',path:'learning/missions'}))
   .rejects.toMatchObject({httpStatus:403});
  expect(b.calls).toEqual([]);
 });
});