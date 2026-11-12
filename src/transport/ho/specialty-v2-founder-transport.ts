import type {FounderActorContext,RequestContext} from '../../app/request-context';
import type {FounderRequest} from '../founder/founder-transport';
import {AccessService} from '../../modules/access-control/application/access-service';
import type {AccessPrincipal} from '../../modules/access-control/domain/types';
import {SpecialtyV2CatalogReader} from '../../modules/catalog/application/specialty-v2-catalog-reader';
import {SpecialtyV2HistoryReader,parseSpecialtyHistoryQuery} from '../../modules/catalog/application/specialty-v2-history-reader';
import {readSpecialtyV2CanonicalPathOptions} from '../../modules/catalog/application/specialty-v2-canonical-paths';
import {SpecialtyV2DraftWriter} from '../../modules/catalog/application/specialty-v2-draft-writer';
import {SpecialtyV2DraftEditor} from '../../modules/catalog/application/specialty-v2-draft-editor';
import {SpecialtyV2DraftGraph} from '../../modules/catalog/application/specialty-v2-draft-graph';
import {SpecialtyV2Publisher} from '../../modules/catalog/application/specialty-v2-publisher';
import {SpecialtyV2Unpublisher} from '../../modules/catalog/application/specialty-v2-unpublisher';
import {SpecialtyV2Archiver} from '../../modules/catalog/application/specialty-v2-archiver';
import {commandReplayEvidence} from '../command-replay-evidence';
import {DomainError} from '../../platform/errors/domain-error';
import {ErrorCode} from '../../platform/errors/error-codes';
import {isCanonicalId,parseCanonicalId} from '../../platform/ids/canonical-id';

/** PAP-1493 / SPEC-UNLOCK: GLOBAL Founder read only; add writers only after proven BE contract. */
export async function dispatchFounderSpecialtyV2(
 env:Env,request:FounderRequest,actor:FounderActorContext,context:RequestContext,
):Promise<{status:number;body:{data:unknown}}|null>{
 const url=new URL(request.path.replace(/^\/+/,''),'https://local.invalid/');
 const path=url.pathname.replace(/^\/+|\/+$/g,'');
 if(path!=='learning/specialties'&&path!=='learning/specialties/path-options'&&
    !/^learning\/specialties\/[0-9a-f-]{36}(?:\/history)?$/.test(path)&&
    !/^learning\/specialties\/[0-9a-f-]{36}\/commands$/.test(path))return null;
 if(actor.actorType!=='founder'||!isCanonicalId(actor.subject)||
    context.actor?.actorType!=='founder'||context.actor.subject!==actor.subject)
   deny();
 // No BO Access route or client-supplied "Founder" flag is accepted.
 const now=new Date().toISOString();
 const live=await env.DB.prepare(`SELECT u.staff_member_id FROM access_users u
  JOIN access_role_assignments a ON a.user_id=u.id JOIN access_roles r ON r.id=a.role_id
  WHERE u.id=? AND u.status='active' AND a.status='active' AND r.status='active'
    AND r.role_key='founder' AND r.role_type='system'
    AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
    AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?) LIMIT 1`)
    .bind(actor.subject,now,now).first<{staff_member_id:string|null}>();
 if(!live)deny();
 const principal:AccessPrincipal={
   userId:parseCanonicalId<'access_user'>(actor.subject),
   staffMemberId:live.staff_member_id?parseCanonicalId<'staff_member'>(live.staff_member_id):null,
   externalProvider:'support',externalSubject:actor.subject,email:actor.email??'',
 };
 const method=request.method.toUpperCase();
 const write=(method==='POST'&&path==='learning/specialties')||
  (method==='PUT'&&path.startsWith('learning/specialties/'))||
  (method==='POST'&&/^learning\/specialties\/[0-9a-f-]{36}\/commands$/.test(path));
 const permission=write?'catalog.learning.manage':'catalog.learning.view';
 await new AccessService(env.DB).authorize(principal,permission,{});
 if(method==='POST'&&path==='learning/specialties'){
  if(!request.body||typeof request.body!=='object'||Array.isArray(request.body))
   throw new DomainError({code:ErrorCode.InvalidInput,
    message:'SPECIALTY_V2_DRAFT_BODY_INVALID',category:'validation',httpStatus:400});
  const body=request.body as Record<string,unknown>;
  const key=request.idempotencyKey?.trim();
  const proof=await commandReplayEvidence({method,path,
   idempotencyKey:key?actor.subject+':'+key:undefined,body});
  const auditContext:RequestContext={...context,actor:{actorType:'user',
   actorId:parseCanonicalId<'access_user'>(actor.subject),subject:actor.subject,
   ...(actor.email?{email:actor.email}:{})}};
  const dto=await new SpecialtyV2DraftWriter(env.DB).createDraft(auditContext,actor.subject,body,proof);
  return {status:201,body:{data:dto}};
 }
 if(method==='PUT'&&path.startsWith('learning/specialties/')){
  if(!request.body||typeof request.body!=='object'||Array.isArray(request.body))
   throw new DomainError({code:ErrorCode.InvalidInput,
    message:'SPECIALTY_V2_DRAFT_BODY_INVALID',category:'validation',httpStatus:400});
  const id=path.slice('learning/specialties/'.length);
  if(!isCanonicalId(id))throw new DomainError({code:ErrorCode.InvalidInput,
   message:'SPECIALTY_V2_ID_INVALID',category:'validation',httpStatus:400});
  const body=request.body as Record<string,unknown>,key=request.idempotencyKey?.trim();
  const proof=await commandReplayEvidence({method,path,
   idempotencyKey:key?actor.subject+':'+key:undefined,body});
  const auditContext:RequestContext={...context,actor:{actorType:'user',
   actorId:parseCanonicalId<'access_user'>(actor.subject),subject:actor.subject,
   ...(actor.email?{email:actor.email}:{})}};
  const dto=await new SpecialtyV2DraftEditor(env.DB).updateDraft(auditContext,actor.subject,id,body,proof);
  return {status:200,body:{data:dto}};
 }
 if(method==='POST'&&/^learning\/specialties\/[0-9a-f-]{36}\/commands$/.test(path)){
  if(!request.body||typeof request.body!=='object'||Array.isArray(request.body))
   throw new DomainError({code:ErrorCode.InvalidInput,message:'SPECIALTY_V2_GRAPH_BODY_INVALID',category:'validation',httpStatus:400});
  const id=path.slice('learning/specialties/'.length,-'/commands'.length);
  if(!isCanonicalId(id))throw new DomainError({code:ErrorCode.InvalidInput,
   message:'SPECIALTY_V2_ID_INVALID',category:'validation',httpStatus:400});
  const body=request.body as Record<string,unknown>,key=request.idempotencyKey?.trim();
  const proof=await commandReplayEvidence({method,path,
   idempotencyKey:key?actor.subject+':'+key:undefined,body});
  const auditContext:RequestContext={...context,actor:{actorType:'user',
   actorId:parseCanonicalId<'access_user'>(actor.subject),subject:actor.subject,
   ...(actor.email?{email:actor.email}:{})}};
  const dto=body.type==='PUBLISH'
   ? await new SpecialtyV2Publisher(env.DB).publish(auditContext,actor.subject,id,body,proof)
   : body.type==='UNPUBLISH'
   ? await new SpecialtyV2Unpublisher(env.DB).unpublish(auditContext,actor.subject,id,body,proof)
   : body.type==='ARCHIVE'||body.type==='RESTORE'
   ? await new SpecialtyV2Archiver(env.DB).transition(auditContext,actor.subject,id,body,proof)
   : await new SpecialtyV2DraftGraph(env.DB).execute(auditContext,actor.subject,id,body,proof);
  return {status:200,body:{data:dto}};
 }
 if(method!=='GET')throw new DomainError({code:ErrorCode.MethodNotAllowed,
   message:'SPECIALTY_V2_WRITER_NOT_READY',category:'validation',httpStatus:405});
 const reader=new SpecialtyV2CatalogReader(env.DB);
 try {
  if(path==='learning/specialties/path-options'){
   if(url.search)throw new TypeError('SPECIALTY_V2_PATH_OPTIONS_QUERY_INVALID');
   return {status:200,body:{data:await readSpecialtyV2CanonicalPathOptions(env.DB)}};
  }
  // PAP-1731 / S1L-A — Founder-authorized immutable redacted History, read-only.
  if(/^learning\/specialties\/[0-9a-f-]{36}\/history$/.test(path)){
   const id=path.slice('learning/specialties/'.length,-'/history'.length);
   if(!isCanonicalId(id))throw new TypeError('SPECIALTY_V2_HISTORY_ID_INVALID');
   const query=parseSpecialtyHistoryQuery(url.searchParams);
   return {status:200,body:{data:await new SpecialtyV2HistoryReader(env.DB).page(id,query)}};
  }
  if(path==='learning/specialties'){
   const q=url.searchParams;
   const number=(key:string,fallback:number)=>{
    if(!q.has(key))return fallback;
    const raw=q.get(key);
    if(!raw||!/^\d+$/.test(raw))throw new TypeError('SPECIALTY_PAGE_INVALID');
    return Number(raw);
   };
   const filter={
    ...(q.has('search')?{search:q.get('search')??''}:{}),
    ...(q.has('status')?{status:q.get('status') as 'DRAFT'|'ACTIVE'|'ARCHIVED'}:{}),
    ...(q.has('pathProgramId')?{pathProgramId:q.get('pathProgramId')??''}:{}),
    limit:number('limit',50),offset:number('offset',0),
   };
   if(filter.pathProgramId&&!isCanonicalId(filter.pathProgramId))
    throw new TypeError('SPECIALTY_PATH_INVALID');
   return {status:200,body:{data:await reader.list(filter)}};
  }
  const id=path.slice('learning/specialties/'.length);
  if(!isCanonicalId(id))throw new TypeError('SPECIALTY_ID_INVALID');
  const detail=await reader.get(id);
  if(!detail)throw new DomainError({code:ErrorCode.NotFound,
    message:'SPECIALTY_V2_NOT_FOUND',category:'not_found',httpStatus:404});
  return {status:200,body:{data:detail}};
 }catch(error){
  if(!(error instanceof TypeError))throw error;
  throw new DomainError({code:ErrorCode.InvalidInput,
    message:error.message,category:'validation',httpStatus:400,cause:error});
 }
}
function deny():never {
 throw new DomainError({code:ErrorCode.AccessPermissionDenied,
   message:'V2 Specialty requires an active GLOBAL Founder',
   category:'forbidden',httpStatus:403});
}
