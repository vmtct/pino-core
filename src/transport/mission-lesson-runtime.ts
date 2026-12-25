/** PAP-2524: private Staging QA lesson runtime. Default off, exact fixture, separate ACL. */
import {editorTarget,readerTarget} from './mission-lesson-pilots';
import type {RequestContext} from '../app/request-context';
import type {AccessService} from '../modules/access-control/application/access-service';
import type {AccessPrincipal} from '../modules/access-control/domain/types';
import {WorkforceStaffMemberAccessProofProvider} from '../modules/workforce/application/staff-member-access-proof-provider';
import {parseCanonicalId} from '../platform/ids/canonical-id';
import {createBoundedNotionClient} from '../modules/learning-mission/application/mission-lesson-service';
import {parseNotionReference} from '../modules/learning-mission/application/notion-private-reader';
import {MissionLessonMappingRepository} from '../modules/learning-mission/application/mission-lesson-mapping-repository';
import {createPublishedLessonReader,createCoreMissionLessonReader,dispatchCoreMissionLessonRpcCandidate} from '../modules/learning-mission/application/lesson-reader-native';
import {dispatchBoMissionLessonMappingCandidate} from './bo/mission-lesson-mapping-candidate';
import {DomainError} from '../platform/errors/domain-error';
import {ErrorCode} from '../platform/errors/error-codes';
type RuntimeEnv={LESSON_CONTENT?:R2Bucket}&Pick<Env,'DB'|'APP_ENV'>&Partial<Record<'LESSON_M2_RUNTIME'|'LESSON_M2_NOTION_TOKEN'|'LESSON_M2_NOTION_VERSION'|'LESSON_M2_ROOT'|'LESSON_M2_MEDIA_HOSTS'|'LESSON_M2_QA_CENTER'|'LESSON_M2_QA_MISSION'|'LESSON_M2_QA_ASSIGNMENT'|'LESSON_M2_QA_STAFF'|'LESSON_M2_QA_MANAGER',string>>;
type Request={method:string;path:string;body?:unknown;idempotencyKey?:string};
const missing=(ctx:RequestContext)=>({status:404,body:{error:{code:'LESSON_UNAVAILABLE'}},requestId:ctx.requestId});
const deny=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'LESSON_FORBIDDEN',category:'forbidden',httpStatus:403});};
const validId=(v:unknown):v is string=>typeof v==='string'&&parseNotionReference(v)===v;
export function lessonRuntimeConfig(env:RuntimeEnv){
 if(env.APP_ENV!=='staging'||env.LESSON_M2_RUNTIME!=='qa-private')return null;
 const center=env.LESSON_M2_QA_CENTER,mission=env.LESSON_M2_QA_MISSION,assignment=env.LESSON_M2_QA_ASSIGNMENT,staff=env.LESSON_M2_QA_STAFF,manager=env.LESSON_M2_QA_MANAGER,root=env.LESSON_M2_ROOT;
 if(!validId(center)||!validId(mission)||!validId(assignment)||!validId(staff)||!validId(manager)||!validId(root)||staff===manager)return null;
 const version=env.LESSON_M2_NOTION_VERSION,token=env.LESSON_M2_NOTION_TOKEN;
 if(!token?.trim()||!version||!/^\d{4}-\d{2}-\d{2}$/.test(version))return null;
 const hosts=(env.LESSON_M2_MEDIA_HOSTS??'').split(',').map(x=>x.trim()).filter(Boolean);
 if(hosts.some(h=>!['prod-files-secure.s3.us-west-2.amazonaws.com','prod-files-secure.s3.amazonaws.com'].includes(h)))return null;
 return {center,mission,assignment,staff,manager,root,version,hosts};
}
function pathOf(request:Request){return new URL(request.path.replace(/^\/+/,''),'https://local.invalid/').pathname;}
export function isLessonNamespace(surface:'BO'|'TOS',request:Request){
 const path=pathOf(request);
 return surface==='BO'?/^\/learning\/missions\/[^/]+\/lesson-source(?:\/.*)?$/.test(path):/^\/learning\/mission-assignments\/[^/]+\/lesson-plan(?:\/.*)?$/.test(path);
}
export async function dispatchMissionLessonRuntime(surface:'BO'|'TOS',env:RuntimeEnv,ctx:RequestContext,access:AccessService,principal:AccessPrincipal,request:Request){
 if(!isLessonNamespace(surface,request))return null;
 if(surface==='TOS'&&env.APP_ENV==='staging'&&ctx.environment==='staging'){
  const url=new URL(request.path.replace(/^\/+/,''),'https://local.invalid/');
  const pin=publishedLessons.find(x=>url.searchParams.getAll('missionId').includes(x.missionId));
  if(pin){
   if(!env.LESSON_CONTENT||url.searchParams.getAll('missionId').length!==1)return missing(ctx);
   const reader=createPublishedLessonReader({
    db:env.DB,access,getProof:id=>new WorkforceStaffMemberAccessProofProvider(env.DB).getProof(id),
    authorizeLessonRead:async(p,scope)=>{
     await access.authorize(p,'learning.mission.lesson.read',{centerId:parseCanonicalId<'center'>(scope.centerId)});
    },
   },env.LESSON_CONTENT,pin);
   return await dispatchCoreMissionLessonRpcCandidate(reader,ctx,principal,request)??missing(ctx);
  }
 }
 const config=lessonRuntimeConfig(env);
 if(!config||ctx.environment!=='staging'||ctx.actor?.actorType!=='user'||ctx.actor.support||ctx.actor.actorId!==principal.userId||!principal.staffMemberId)return missing(ctx);
 const readerScope=surface==='TOS'?readerTarget(config,new URL(request.path.replace(/^\/+/,''),'https://local.invalid/')):null;
 const target=surface==='BO'?editorTarget(config,pathOf(request)):readerScope;
 if(!target)return missing(ctx);
 const repo=new MissionLessonMappingRepository({db:env.DB,allowedRoots:[target.root],authorizeMappingEdit:async(_ctx,p,center,mission)=>{
  if(p.userId!==config.manager||center!==config.center||mission!==target.mission)deny();
  const centerId=parseCanonicalId<'center'>(center);
  await access.authorizeSurface(p,'BO',{centerId});
  await access.authorize(p,'learning.mission.lesson_mapping.edit',{centerId});
 }});
 if(surface==='BO'){
  if(principal.userId!==config.manager)return missing(ctx);
  const response=await dispatchBoMissionLessonMappingCandidate(repo,ctx,access,principal,request);
  return response?{...response,requestId:ctx.requestId}:missing(ctx);
 }
 if(!readerScope||principal.userId!==config.staff||request.method.toUpperCase()!=='GET')return missing(ctx);
 const path=pathOf(request),base='/learning/mission-assignments/'+readerScope.assignment+'/lesson-plan';
 if(path!==base&&!path.startsWith(base+'/media/'))return missing(ctx);
 const reader=createCoreMissionLessonReader({db:env.DB,access,allowedRoots:[readerScope.root],allowedMediaHosts:config.hosts,ttlMs:0,
  client:createBoundedNotionClient({token:env.LESSON_M2_NOTION_TOKEN??'',version:config.version,onFailure:(operation,reason,status)=>console.warn('PAP2524_PRIVATE_PROVIDER_FAILURE',operation,reason,status??0)}),
  getProof:id=>new WorkforceStaffMemberAccessProofProvider(env.DB).getProof(id),
  authorizeLessonRead:async(p,scope,mission)=>{
   if(p.userId!==config.staff||scope.centerId!==config.center||mission!==readerScope.mission)deny();
   await access.authorize(p,'learning.mission.lesson.read',{centerId:parseCanonicalId<'center'>(scope.centerId)});
  },
  getEditorialMapping:id=>repo.getEditorialMapping(id)
 });
 return await dispatchCoreMissionLessonRpcCandidate(reader,ctx,principal,request)??missing(ctx);
}

// PMS serial 3. Only verified revisions, no private content or learner identity in source.
const publishedLessons=[
  {
    "missionId": "01a2ab8a-9145-731b-983c-e6f983ef2538",
    "code": "AC-FIX-VER-CHR-M1-02",
    "version": 1,
    "revision": 1,
    "sha256": "3e06695203d132543793ba41df4e9709e4a74338ed3bb0100c659c545ab40131"
  },
  {
    "missionId": "01a2ab8a-976e-726a-acba-1f702d233ebb",
    "code": "AC-FIX-VER-CHR-M1-03",
    "version": 1,
    "revision": 1,
    "sha256": "6f6532661afe3d4a42a917b60e1f0d30885f5ead4c25cb91fba3d1774bdae3c7"
  },
  {
    "missionId": "01a29290-ac79-7b5c-8515-b03336b59b57",
    "code": "AC-FIX-VER-CHR-M1-01",
    "version": 2,
    "revision": 1,
    "sha256": "8fba5cdf0f9d91f37ef4690ffbdc400342fb2c595a50c9f8f845734e5499f781"
  },
  {
    "missionId": "01a29290-aa48-7f99-8880-5fec047644df",
    "code": "AC-EL-VER-E01",
    "version": 2,
    "revision": 1,
    "sha256": "b25d3d65ee5021a6bb8350d28a7d4485c1b58a6252ef33fb36cd6d07b4529c04"
  }
];
