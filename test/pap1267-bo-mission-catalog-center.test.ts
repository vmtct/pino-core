import {describe,it,expect} from 'vitest';
import {env as workerEnv} from 'cloudflare:test';
import {applyMissionCategoryRehearsal} from './helpers/pap2394-mission-category-rehearsal';
import {ensureFounderBootstrap} from '../src/modules/access-control/application/bootstrap';
import {createRequestContext} from '../src/app/request-context';
import {createCanonicalId} from '../src/platform/ids/canonical-id';
import {dispatchTosMissionRead} from '../src/transport/tos/learning-mission-transport';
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

 it('PAP-2394 filters Center assignment and legacy TOS catalog reads before pagination without expanding authority',async()=>{
  await applyMissionCategoryRehearsal(workerEnv.DB);
  const boot=await ensureFounderBootstrap(workerEnv.DB,createRequestContext('development'),'qa-mission-reader@pino.invalid');
  const at='2026-11-26T00:00:00.000Z',ids:string[]=[];
  for(const [i,category] of ['Staff Training',null,'MyTime','PINO Afterschool'].entries()){
   const id=createCanonicalId();ids.push(id);
   await workerEnv.DB.prepare("INSERT INTO learning_missions(id,code,name,level,status,reconciliation_status,created_at,updated_at,created_by_user_id,updated_by_user_id,category) VALUES(?,?,?,1,'ACTIVE','READY',?,?,?,?,?)").bind(id,'QA-READ-'+i,'QA Reader Mission '+i,at,at,boot.founderUserId,boot.founderUserId,category).run();
  }
  const scoped=access({catalog:()=>Promise.reject(denied())});
  const global=access({});
  const bo=(a:typeof scoped,route:string)=>dispatchLearningMissionTransport(workerEnv,context,a.impl as unknown as AccessService,principal,{method:'GET',path:route});
  const base='learning/missions',list=base+'?search=QA%20Reader%20Mission&limit=1&offset=1';
  expect(await bo(scoped,list)).toMatchObject({status:200,body:{data:[{id:ids[3]}]}});
  expect(await bo(global,list)).toMatchObject({status:200,body:{data:[{id:ids[1]}]}});
  expect(await bo(scoped,base+'?category=Staff%20Training')).toMatchObject({status:200,body:{data:[]}});
  expect(await bo(global,base+'?category=Staff%20Training')).toMatchObject({status:200,body:{data:[{id:ids[0]}]}});
  await expect(bo(scoped,base+'?category=MyTime&category=PINO%20Afterschool')).rejects.toMatchObject({httpStatus:400});
  for(const id of [ids[0],ids[2]])await expect(bo(scoped,base+'/'+id)).rejects.toMatchObject({httpStatus:404});
  expect(await bo(scoped,base+'/'+ids[1])).toMatchObject({status:200,body:{data:{id:ids[1]}}});
  expect(await bo(global,base+'/'+ids[0])).toMatchObject({status:200,body:{data:{id:ids[0]}}});
  const tosAccess={authorizeSurface:()=>Promise.resolve(),authorize:()=>Promise.resolve()} as unknown as AccessService;
  const tos=(route:string,p=principal)=>dispatchTosMissionRead(workerEnv,context,tosAccess,p,{method:'GET',path:route});
  expect(await tos(list)).toMatchObject({status:200,body:{data:[{id:ids[3]}]}});
  expect(await tos(base+'/'+ids[0])).toMatchObject({status:404,body:{data:null}});
  expect(await tos(base+'/'+ids[2])).toMatchObject({status:404,body:{data:null}});
  expect(await tos(base+'/'+ids[1])).toMatchObject({status:200,body:{data:{id:ids[1]}}});
  await expect(tos(base,{...principal,staffMemberId:createCanonicalId<'staff_member'>()})).rejects.toMatchObject({httpStatus:403});
 });
});
