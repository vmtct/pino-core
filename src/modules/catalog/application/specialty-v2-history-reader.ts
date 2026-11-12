/** PAP-1731 / PAP-1491 SPEC-UNLOCK S1L-A — bounded redacted Founder History.
 * Only immutable Specialty V2 event facts, NEVER payload_json, grants or identity.
 * Caller must pass the existing live GLOBAL Founder + catalog.learning.view guard.
 */
import {DomainError} from '../../../platform/errors/domain-error';
import {ErrorCode} from '../../../platform/errors/error-codes';
import {SpecialtyV2CatalogReader} from './specialty-v2-catalog-reader';

const labels:Readonly<Record<string,string>>=Object.freeze({
 DRAFT_CREATED:'Tạo chuyên đề',
 DRAFT_METADATA_UPDATED:'Cập nhật chuyên đề',
 SET_OVERVIEW:'Cập nhật tổng quan',
 LINK_MISSION:'Gắn nhiệm vụ',
 UNLINK_MISSION:'Gỡ nhiệm vụ',
 PUBLISHED:'Xuất bản',
 UNPUBLISHED:'Chuyển về bản nháp',
 ARCHIVED:'Lưu trữ',
 RESTORED:'Khôi phục',
});
interface Row{id:string;action:string;resulting_version:number;occurred_at:string}
export function parseSpecialtyHistoryQuery(q:URLSearchParams):{limit:number;beforeVersion:number|null}{
 for(const key of q.keys())if(!['limit','beforeVersion'].includes(key)||q.getAll(key).length!==1)
  throw new TypeError('SPECIALTY_HISTORY_QUERY_INVALID');
 const l=q.get('limit'),b=q.get('beforeVersion');
 const limit=l===null?20:Number(l);
 if(l!==null&&!/^[1-9][0-9]*$/.test(l))throw new TypeError('SPECIALTY_HISTORY_LIMIT_INVALID');
 if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw new TypeError('SPECIALTY_HISTORY_LIMIT_INVALID');
 if(b!==null&&(!/^[1-9][0-9]*$/.test(b)||!Number.isSafeInteger(Number(b))))
  throw new TypeError('SPECIALTY_HISTORY_CURSOR_INVALID');
 return {limit,beforeVersion:b===null?null:Number(b)};
}
export class SpecialtyV2HistoryReader {
 constructor(private readonly db:D1Database){}
 async page(id:string,query:{limit:number;beforeVersion:number|null}){
  const reader=new SpecialtyV2CatalogReader(this.db);
  const before=await reader.get(id);
  if(!before)throw new DomainError({code:ErrorCode.NotFound,message:'SPECIALTY_V2_NOT_FOUND',category:'not_found',httpStatus:404});
  const cutoff=query.beforeVersion??(before.version+1);
  if(cutoff>before.version+1)throw new TypeError('SPECIALTY_HISTORY_CURSOR_OUT_OF_RANGE');
  const response=await this.db.prepare(
   'SELECT id,action,resulting_version,occurred_at FROM learning_specialty_v2_events '+
   'WHERE specialty_id=? AND resulting_version<? ORDER BY resulting_version DESC,id DESC LIMIT ?'
  ).bind(id,cutoff,query.limit+1).all<Row>();
  const rows=response.results;
  const after=await reader.get(id);
  if(!after||after.version!==before.version)
   throw new DomainError({code:ErrorCode.Conflict,message:'SPECIALTY_HISTORY_RACE',category:'conflict',httpStatus:409});
  const limited=rows.slice(0,query.limit);
  const events=limited.map(row=>{
   const action=labels[row.action];
   if(!action||!Number.isSafeInteger(row.resulting_version)||row.resulting_version<1||
      !/^\d{4}-\d{2}-\d{2}T/.test(row.occurred_at)||!Number.isFinite(Date.parse(row.occurred_at)))
    throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:'SPECIALTY_HISTORY_EVENT_UNVERIFIED',
     category:'infrastructure',httpStatus:503});
   return {id:row.id,occurredAt:row.occurred_at,action,outcome:'succeeded' as const,
    actorId:null,actorLabel:null,before:null,after:null,description:null,redacted:true as const};
  });
  return {events,nextCursor:rows.length>query.limit?String(limited[limited.length-1]!.resulting_version):null};
 }
}
