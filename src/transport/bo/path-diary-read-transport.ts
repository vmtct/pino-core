/** PAP-724 BO uses the same Core Path Diary ledger, not a second BO dataset.
 * Read-only center/date-scoped table and id detail. No BO direct mutation.
 */
import type {RequestContext} from '../../app/request-context';
import type {AccessService} from '../../modules/access-control/application/access-service';
import type {AccessPrincipal} from '../../modules/access-control/domain/types';
import {PathDiaryService,type DiaryAccess,type DiaryScope} from '../../modules/learning-mission/application/path-diary-service';
import {StudentProfileService} from '../../modules/identity/application/student-profile-service';
import {RunningClassService} from '../../modules/delivery/application/running-class-service';
import {CenterService} from '../../modules/center/application/center-service';
import {D1CenterRepository} from '../../modules/center/infrastructure/d1/center-repository';
import {verifiedDiaryTeacherLegalName} from '../../modules/learning-mission/application/verified-diary-teacher-name';
import {PathDiaryPrivateEvidenceReader} from '../../modules/learning-mission/application/path-diary-private-evidence-reader';
import {PathDiaryMissionLinkService} from '../../modules/learning-mission/application/path-diary-mission-link-service';
import {PathDiaryError} from '../../modules/learning-mission/domain/path-diary';
import {DomainError} from '../../platform/errors/domain-error';
import {ErrorCode} from '../../platform/errors/error-codes';
import {parseCanonicalId} from '../../platform/ids/canonical-id';
import type {BoAccessRequest} from './bo-transport';

class BoDiaryReadAuthority implements DiaryAccess {
 constructor(private readonly access:AccessService,private readonly principal:AccessPrincipal){}
 async authorize(ctx:RequestContext,verb:'READ'|'WRITE',scope:DiaryScope):Promise<void>{
  if(ctx.actor?.actorType!=='user'||ctx.actor.actorId!==this.principal.userId)
   throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'Diary reader identity invalid',category:'forbidden',httpStatus:403});
  if(verb!=='READ')throw new DomainError({code:ErrorCode.MethodNotAllowed,message:'BO Diary writer disabled',category:'forbidden',httpStatus:405});
  const centerId=parseCanonicalId<'center'>(scope.centerId),
   pathId=parseCanonicalId<'path_program'>(scope.pathKey);
  const runningClassId=scope.runningClassId?parseCanonicalId<'running_class'>(scope.runningClassId):undefined;
  await this.access.authorizeSurfaceEntry(this.principal,'BO');
  await this.access.authorize(this.principal,'session.roster.view',{
   centerId,pathId,...(runningClassId?{runningClassId}:{})});
 }
 countConfirmedEvidence():Promise<number>{return Promise.resolve(0);}
 resolveMission():Promise<never>{return Promise.reject(new PathDiaryError('DIARY_BO_READ_ONLY'));}
}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400});}
function required(v:string|null,name:string):string {
 if(!v||!v.trim())return invalid(name+' required');
 return v.trim();
}
function localDate(value:string):string{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||
  new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)return invalid('localDate invalid');
 return value;
}
type Result={status:number;body:{data:unknown}};
type DiaryValue=NonNullable<Awaited<ReturnType<PathDiaryService['get']>>>;
function createDiaryLabelProjector(db:D1Database){
 const students=new Map<string,Promise<{displayName:string}|null>>();
 const classes=new Map<string,Promise<{operationalName:string}|null>>();
 const centers=new Map<string,Promise<{displayName:string}|null>>();
 const staff=new Map<string,Promise<string|null>>();
 return async (value:DiaryValue,centerId:string)=>{
  // Resolve labels only after Path/RunningClass authorization in PathDiaryService.get.
  // Each label uses its owning module service; no cross-module table joins.
  const studentId=String(value.studentId),runningClassId=value.runningClassId?String(value.runningClassId):'';
  const load=<T,>(cache:Map<string,Promise<T|null>>,key:string,read:()=>Promise<T|null>):Promise<T|null>=>{
   if(!cache.has(key))cache.set(key,read().catch(()=>null));
   return cache.get(key)!;
  };
  const [student,runningClass,center,teacher]=await Promise.all([
   load(students,studentId,()=>new StudentProfileService(db).get(parseCanonicalId<'student_profile'>(studentId))),
   runningClassId?load(classes,runningClassId,()=>new RunningClassService(db).get(parseCanonicalId<'running_class'>(runningClassId))):Promise.resolve(null),
   load(centers,centerId,()=>new CenterService(new D1CenterRepository(db)).getCenter(parseCanonicalId<'center'>(centerId))),
   load(staff,String(value.registeredByUserId),()=>verifiedDiaryTeacherLegalName(db,String(value.registeredByUserId))),
  ]);
  // Keep legacy Diary-owned Mission children out of BO's Diary contract.
  const {missions,...observation}=value; void missions;
  return {...observation,centerId,studentDisplayName:student?.displayName??'Học viên không còn khả dụng',
   runningClassDisplayName:runningClass?.operationalName??'Buổi học',centerDisplayName:center?.displayName??'Center',
   registeredByDisplayName:teacher??'Nhân viên'};
 };
}
export async function dispatchBoPathDiaryRead(
 env:Env,ctx:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest,
 injected?:{service:Pick<PathDiaryService,'get'>;list:(centerId:string,day:string,limit:number,offset:number)=>Promise<Array<{id:string}>>;
  listStudent?:(centerId:string,studentId:string,limit:number,offset:number)=>Promise<Array<{id:string}>>;
  reader?:Pick<PathDiaryPrivateEvidenceReader,'list'|'read'>;
  linkReader?:Pick<PathDiaryMissionLinkService,'list'>},
):Promise<Result|null>{
 const url=new URL(request.path.replace(/^\/+/,''),'https://local.invalid/');
 const path=url.pathname.replace(/^\/+|\/+$/g,'');
 const detail=/^learning\/path-diaries\/([0-9a-f-]{36})$/.exec(path);
 const evidence=/^learning\/path-diaries\/([0-9a-f-]{36})\/evidence(?:\/([0-9a-f-]{36}))?$/.exec(path);
 const links=/^learning\/path-diaries\/([0-9a-f-]{36})\/mission-links$/.exec(path);
 const studentList=/^learning\/students\/([0-9a-f-]{36})\/path-diaries$/i.exec(path);
 if(path!=='learning/path-diaries'&&!detail&&!evidence&&!links&&!studentList)return null;
 if(request.method.toUpperCase()!=='GET')
  throw new DomainError({code:ErrorCode.MethodNotAllowed,message:'BO Path Diary is read only',category:'validation',httpStatus:405});
 const centerId=parseCanonicalId<'center'>(required(url.searchParams.get('centerId'),'centerId'));
 const auth=new BoDiaryReadAuthority(access,principal);
 const service=injected?.service??new PathDiaryService(env.DB,auth);
 const projectDiary=createDiaryLabelProjector(env.DB);
 if(links){
  const diaryId=parseCanonicalId<'learning_path_diary'>(links[1]!);
  const reader=injected?.linkReader??new PathDiaryMissionLinkService(env.DB,auth);
  try{return {status:200,body:{data:await reader.list(ctx,diaryId,centerId)}};}
  catch(error){
   if(error instanceof PathDiaryError&&error.code==='DIARY_NOT_FOUND')
    throw new DomainError({code:ErrorCode.NotFound,message:'Diary not found',category:'not_found',httpStatus:404,cause:error});
   throw error;
  }
 }
 if(evidence){
  const diaryId=parseCanonicalId<'learning_path_diary'>(evidence[1]!);
  const reader=injected?.reader??new PathDiaryPrivateEvidenceReader(env.DB,auth,
   env.MEMBER_MEDIA??null,env.MEMBER_MEDIA_BUCKET_IDENTITY??null);
  try {
   const data=evidence[2]?await reader.read(ctx,diaryId,centerId,parseCanonicalId<'learning_path_diary_evidence'>(evidence[2])):
    await reader.list(ctx,diaryId,centerId);
   return {status:200,body:{data}};
  }catch(error){
   if(!(error instanceof PathDiaryError))throw error;
   const denied=error.code.includes('ACTOR_REQUIRED');
   const absent=error.code.includes('NOT_FOUND');
   const unavailable=error.code==='DIARY_PRIVATE_MEDIA_UNAVAILABLE';
   throw new DomainError({code:denied?ErrorCode.AccessPermissionDenied:absent?ErrorCode.NotFound:
    unavailable?ErrorCode.Internal:ErrorCode.Conflict,message:error.code,
    category:denied?'forbidden':absent?'not_found':unavailable?'infrastructure':'conflict',
    httpStatus:denied?403:absent?404:unavailable?503:409,cause:error});
  }
 }
 if(detail){
  const diaryId=parseCanonicalId<'learning_path_diary'>(detail[1]!);
  const value=await service.get(ctx,diaryId,centerId);
  if(!value)throw new DomainError({code:ErrorCode.NotFound,message:'Path Diary not found',category:'not_found',httpStatus:404});
  return {status:200,body:{data:await projectDiary(value,centerId)}};
 }
 if(studentList){
  const studentId=parseCanonicalId<'student_profile'>(studentList[1]!);
  for(const key of url.searchParams.keys())
   if(!['centerId','limit','offset'].includes(key)||url.searchParams.getAll(key).length!==1)
    return invalid('Invalid student Diary query');
  const requestedLimit=url.searchParams.get('limit')??'50',requestedOffset=url.searchParams.get('offset')??'0';
  const limit=Number(requestedLimit),offset=Number(requestedOffset);
  if(!/^[1-9][0-9]*$/.test(requestedLimit)||!Number.isSafeInteger(limit)||limit<1||limit>100||
   !/^(0|[1-9][0-9]*)$/.test(requestedOffset)||!Number.isSafeInteger(offset)||offset<0||offset>10000)
   return invalid('Invalid student Diary pagination');
  await access.authorizeSurfaceEntry(principal,'BO');
  const linkReader=injected?.linkReader??new PathDiaryMissionLinkService(env.DB,auth);
  const BATCH_SIZE=100,MAX_SCAN=20000;
  const visible:unknown[]=[];
  let rawOffset=0,skipAuthorized=offset,exhausted=false;
  while(rawOffset<MAX_SCAN&&visible.length<=limit){
   const fetchSize=Math.min(BATCH_SIZE,MAX_SCAN-rawOffset);
   const rows=injected?.listStudent?await injected.listStudent(centerId,String(studentId),fetchSize,rawOffset):
    (await env.DB.prepare('SELECT id FROM learning_path_diaries WHERE center_id=? AND student_id=? ORDER BY registered_at DESC,id DESC LIMIT ? OFFSET ?')
     .bind(centerId,String(studentId),fetchSize,rawOffset).all<{id:string}>()).results;
   rawOffset+=rows.length;
   for(const row of rows){
    try{
     const data=await service.get(ctx,row.id,centerId);
     if(!data||String(data.studentId)!==String(studentId))continue;
     if(skipAuthorized>0){skipAuthorized--;continue;}
     const diaryId=parseCanonicalId<'learning_path_diary'>(row.id);
     const [projected,missionLinks]=await Promise.all([
      projectDiary(data,centerId),linkReader.list(ctx,diaryId,centerId),
     ]);
     visible.push({...projected,missionLinks});
     if(visible.length>limit)break;
    }catch(error){
     if(error instanceof DomainError&&error.httpStatus===403)continue;
     throw error;
    }
   }
   if(rows.length<fetchSize){exhausted=true;break;}
  }
  if(!exhausted&&visible.length<=limit)
   throw new DomainError({code:ErrorCode.Conflict,message:'Student Diary pagination scan limit reached; narrow the query',
    category:'conflict',httpStatus:409});
  return {status:200,body:{data:{centerId,studentProfileId:String(studentId),diaries:visible.slice(0,limit),limit,offset,
   hasMore:visible.length>limit}}};
 }
 const day=localDate(required(url.searchParams.get('localDate'),'localDate'));
 const requestedLimit=url.searchParams.get('limit')??'50',requestedOffset=url.searchParams.get('offset')??'0';
 const limit=Number(requestedLimit),offset=Number(requestedOffset);
 if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0||offset>10000)
  return invalid('Invalid Diary pagination');
 await access.authorizeSurfaceEntry(principal,'BO');
 // No global Center permission assumption: individual Diary rows are authorized using
 // canonical Center/Path/RunningClass resources on the same read authority.
 // Page over *authorized* records, not raw rows. Paging first and then hiding
 // denied rows creates short pages, misses permitted later records, and leaks
 // denied-row existence through hasMore. This offset counts visible records.
 const BATCH_SIZE=100,MAX_SCAN=20000;
 const visible:unknown[]=[]
 let rawOffset=0,skipAuthorized=offset,exhausted=false;
 while(rawOffset<MAX_SCAN&&visible.length<=limit){
  const fetchSize=Math.min(BATCH_SIZE,MAX_SCAN-rawOffset);
  const rows=injected?await injected.list(centerId,day,fetchSize,rawOffset):
   (await env.DB.prepare(
    "SELECT id FROM learning_path_diaries WHERE center_id=? AND substr(teaching_context_key,-10)=? "+
    "ORDER BY registered_at DESC,id DESC LIMIT ? OFFSET ?")
    .bind(centerId,day,fetchSize,rawOffset).all<{id:string}>()).results;
  rawOffset+=rows.length;
  for(const row of rows){
   try {
    const data=await service.get(ctx,row.id,centerId);
    if(!data)continue;
    if(skipAuthorized>0){skipAuthorized--;continue;}
    visible.push(await projectDiary(data,centerId));
    if(visible.length>limit)break;
   }catch(error){
    // Path/RunningClass-denied Diary rows are never returned or counted.
    if(error instanceof DomainError&&error.httpStatus===403)continue;
    throw error;
   }
  }
  if(rows.length<fetchSize){exhausted=true;break;}
 }
 if(!exhausted&&visible.length<=limit)
  throw new DomainError({code:ErrorCode.Conflict,message:'Diary pagination scan limit reached; narrow the query',
   category:'conflict',httpStatus:409});
 return {status:200,body:{data:{centerId,localDate:day,diaries:visible.slice(0,limit),
  limit,offset,hasMore:visible.length>limit}}};
}
