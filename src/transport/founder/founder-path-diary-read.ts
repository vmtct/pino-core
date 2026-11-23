/** PAP-1219: HO Founder-only GLOBAL reads from the canonical Diary ledger.
 * This dispatcher is private to FounderControlPlane after active GLOBAL Founder verification.
 * No HO write route, shadow table, or implicit Mission Result.
 */
import type {AccessPrincipal} from '../../modules/access-control/domain/types';
import type {AccessService} from '../../modules/access-control/application/access-service';
import {createRequestContext} from '../../app/request-context';
import {PathDiaryService,type DiaryAccess} from '../../modules/learning-mission/application/path-diary-service';
import {PathDiaryPrivateEvidenceReader} from '../../modules/learning-mission/application/path-diary-private-evidence-reader';
import {PathDiaryMissionLinkService} from '../../modules/learning-mission/application/path-diary-mission-link-service';
import {PathDiaryError} from '../../modules/learning-mission/domain/path-diary';
import {DomainError} from '../../platform/errors/domain-error';
import {ErrorCode} from '../../platform/errors/error-codes';
import {parseCanonicalId} from '../../platform/ids/canonical-id';
import {createPathDiaryLabelProjector,type PathDiaryLabelProjector} from '../path-diary-label-projection';
import type {FounderRequest,FounderResponse} from './founder-transport';

const permission='learning.diary.global.view';
const invalid=(message:string):never=>{throw new DomainError({code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400});};
const denied=(message:string):never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message,category:'forbidden',httpStatus:403});};
function canonical(value:unknown,label:string):string {
 if(typeof value!=='string')return invalid(label+' required');
 try{return parseCanonicalId(value);}catch{return invalid(label+' invalid');}
}
function day(value:unknown):string|undefined{
 if(value===undefined||value===null||value==='')return undefined;
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||
  new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)return invalid('localDate invalid');
 return value;
}
function integer(value:unknown,fallback:number,max:number):number{
 if(value===undefined)return fallback;
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0||value>max)return invalid('pagination invalid');
 return value;
}
interface ParentRow{ id:string;center_id:string;student_id:string;teaching_context_key:string;path_key:string;
 running_class_id:string|null;status:string;interest:number|null;notes:string|null;difficulty:string|null;
 registered_at:string;registered_by_user_id:string;closed_at:string|null;closed_by_user_id:string|null;version:number;updated_at:string;
}
type Reader=Pick<PathDiaryPrivateEvidenceReader,'list'|'read'>;
export async function dispatchFounderPathDiaryRead(
 env:Env,request:FounderRequest,principal:AccessPrincipal,access:Pick<AccessService,'authorize'|'validatePrincipal'>,
 injected?:{reader?:Reader;linkReader?:Pick<PathDiaryMissionLinkService,'list'>;labelProjector?:PathDiaryLabelProjector},
):Promise<FounderResponse|null>{
 const path=request.path.replace(/^\/+|\/+$/g,'');
 const detail=/^learning\/path-diaries\/([0-9a-f-]{36})$/.exec(path);
 const evidence=/^learning\/path-diaries\/([0-9a-f-]{36})\/evidence(?:\/([0-9a-f-]{36}))?$/.exec(path);
 const links=/^learning\/path-diaries\/([0-9a-f-]{36})\/mission-links$/.exec(path);
 if(path!=='learning/path-diaries'&&!detail&&!evidence&&!links)return null;
 if(request.method.toUpperCase()!=='GET')
  throw new DomainError({code:ErrorCode.MethodNotAllowed,message:'HO Diary read only',category:'validation',httpStatus:405});
 await access.validatePrincipal(principal);
 await access.authorize(principal,permission,{});
 const ctx=createRequestContext(env.APP_ENV);
 ctx.actor={actorType:'user',actorId:principal.userId,subject:principal.externalSubject,email:principal.email};
 const auth:DiaryAccess={
  async authorize(_ctx,verb: 'READ'|'WRITE'){
   if(verb!=='READ')denied('HO Diary writer disabled');
   await access.authorize(principal,permission,{});
  },
  countConfirmedEvidence(){return Promise.resolve(0);},
  resolveMission(){return Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:'HO Diary writer disabled',category:'forbidden',httpStatus:403}));},
 };
 const service=new PathDiaryService(env.DB,auth);
 const labelProjector=injected?.labelProjector??createPathDiaryLabelProjector(env.DB);
 const body=request.body===undefined?{}:request.body;
 if(typeof body!=='object'||body===null||Array.isArray(body))return invalid('Read filters invalid');
 const query=body as Record<string,unknown>;
 const allowed=path==='learning/path-diaries'?['centerId','localDate','limit','offset']:[];
 if(Object.keys(query).some(key=>!allowed.includes(key)))return invalid('Unsupported Diary read filter');
 let data:unknown;
 if(path==='learning/path-diaries'){
  const center=query.centerId===undefined?undefined:canonical(query.centerId,'centerId');
  const localDate=day(query.localDate);
  const limit=integer(query.limit,50,100),offset=integer(query.offset,0,10000);
  if(limit<1)return invalid('limit must be positive');
  const predicates:string[]=[],args:unknown[]=[];
  if(center){predicates.push('center_id=?');args.push(center);}
  if(localDate){predicates.push('substr(teaching_context_key,-10)=?');args.push(localDate);}
  const where=predicates.length?' WHERE '+predicates.join(' AND '):'';
  const rows=await env.DB.prepare('SELECT * FROM learning_path_diaries'+where+' ORDER BY registered_at DESC,id DESC LIMIT ? OFFSET ?')
   .bind(...args,limit+1,offset).all<ParentRow>();
  data={diaries:await Promise.all(rows.results.slice(0,limit).map(row=>project(row,labelProjector))),centerId:center??null,localDate:localDate??null,
   limit,offset,hasMore:rows.results.length>limit};
 }else{
  const diaryId=canonical((detail??evidence??links)![1],'diaryId');
  const row=await env.DB.prepare('SELECT * FROM learning_path_diaries WHERE id=?').bind(diaryId).first<ParentRow>();
  if(!row)throw new DomainError({code:ErrorCode.NotFound,message:'Diary not found',category:'not_found',httpStatus:404});
  if(links){
   const reader=injected?.linkReader??new PathDiaryMissionLinkService(env.DB,auth);
   data=await reader.list(ctx,diaryId,row.center_id);
  }else if(evidence){
   const reader=injected?.reader??new PathDiaryPrivateEvidenceReader(env.DB,auth,
    env.MEMBER_MEDIA??null,env.MEMBER_MEDIA_BUCKET_IDENTITY??null);
   try{
    data=evidence[2]?await reader.read(ctx,diaryId,row.center_id,canonical(evidence[2],'evidenceId')):
     await reader.list(ctx,diaryId,row.center_id);
   }catch(error){
    if(!(error instanceof PathDiaryError))throw error;
    const absent=error.code.includes('NOT_FOUND');
    const unavailable=error.code==='DIARY_PRIVATE_MEDIA_UNAVAILABLE';
    throw new DomainError({code:absent?ErrorCode.NotFound:unavailable?ErrorCode.Internal:ErrorCode.Conflict,
     message:error.code,category:absent?'not_found':unavailable?'infrastructure':'conflict',
     httpStatus:absent?404:unavailable?503:409,cause:error});
   }
  }else{
   // Same Core parent/ID, no legacy child Mission outcome projection.
   const value=await service.get(ctx,diaryId,row.center_id);
   data=value?{...await project(row,labelProjector),draftSavedVersion:value.draftSavedVersion}:null;
  }
 }
 return {status:200,body:{data},requestId:ctx.requestId};
}
async function project(row:ParentRow,labelProjector:PathDiaryLabelProjector){
 const labels=await labelProjector({
  studentId:row.student_id,
  runningClassId:row.running_class_id,
  registeredByUserId:row.registered_by_user_id,
 },row.center_id);
 return {id:row.id,centerId:row.center_id,studentId:row.student_id,
  teachingContextKey:row.teaching_context_key,pathKey:row.path_key,runningClassId:row.running_class_id,
  status:row.status,interest:row.interest,notes:row.notes,difficulty:row.difficulty,
  registeredAt:row.registered_at,registeredByUserId:row.registered_by_user_id,
  closedAt:row.closed_at,closedByUserId:row.closed_by_user_id,version:row.version,updatedAt:row.updated_at,
  ...labels};
}
