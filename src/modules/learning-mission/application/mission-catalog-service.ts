import type {RequestContext} from '../../../app/request-context';
import { authorizedTagPredicate, type AuthorizedTagQuery } from '../../global-tags/application/authorized-tag-query';
import {tagRecordFilter} from '../../global-tags/application/tag-association-kernel';
import {createCanonicalId,type CanonicalId} from '../../../platform/ids/canonical-id';
import {AuditRepository} from '../../../platform/audit/audit-repository';
import {D1AtomicWriter} from '../../../platform/persistence/atomic-writer';
import {guardedMissionAudit} from './mission-guarded-audit';
import {participationAudit,receipt,replay,validateReplay} from '../../participation/application/participation-support';
import {assertMissionVersion,normalizeMissionDefinition,type MissionDefinitionInput,MissionDefinitionError} from '../domain/mission-definition';

import {decideMissionCategory,isMissionCategory,type MissionCategory} from '../domain/mission-category';
import {normalizeMissionSupplementalUrl} from '../domain/mission-supplemental-url';

export interface MissionAccess { authorize(permission:'READ'|'MANAGE',actorUserId:string):Promise<void> }
export interface MissionCommand { idempotencyKeyHash:string;requestFingerprint:string }
export interface MissionRecord extends ReturnType<typeof normalizeMissionDefinition> {
 category:MissionCategory|null;
 supplementalUrl:string|null;
 id:string;version:number;createdAt:string;updatedAt:string;
}
interface Row {
 category?:MissionCategory|null;
 supplemental_url?:string|null;
 id:string;code:string;name:string;level:number;status:'ACTIVE'|'INACTIVE';description:string|null;guideline:string|null;
 pls_value:number;paper_size:'B5'|'A4'|'A3'|null;path_program_id:string|null;path_key_snapshot:string|null;
 prerequisite_mission_id:string|null;prerequisite_code_snapshot:string|null;
 reconciliation_status:'READY'|'PENDING';reconciliation_diagnostics_json:string;version:number;created_at:string;updated_at:string;
}
function map(row:Row):MissionRecord{
 if(row.category!=null&&!isMissionCategory(row.category))throw new MissionDefinitionError('MISSION_CATEGORY_INVALID');
 return {id:row.id,code:row.code,name:row.name,level:row.level,status:row.status,category:row.category??null,
 description:row.description,guideline:row.guideline,supplementalUrl:row.supplemental_url??null,plsValue:row.pls_value,paperSize:row.paper_size,
 pathProgramId:row.path_program_id,pathKeySnapshot:row.path_key_snapshot,
 prerequisiteMissionId:row.prerequisite_mission_id,prerequisiteCodeSnapshot:row.prerequisite_code_snapshot,
 reconciliation:row.reconciliation_status,diagnostics:JSON.parse(row.reconciliation_diagnostics_json) as string[],
 version:row.version,createdAt:row.created_at,updatedAt:row.updated_at};
}
const fields='code=?,name=?,level=?,status=?,description=?,guideline=?,pls_value=?,paper_size=?,path_program_id=?,path_key_snapshot=?,prerequisite_mission_id=?,prerequisite_code_snapshot=?,reconciliation_status=?,reconciliation_diagnostics_json=?,category=?,supplemental_url=?';
type CategorizedDefinition=ReturnType<typeof normalizeMissionDefinition>&{category:MissionCategory|null;supplementalUrl:string|null};
function categorize(input:MissionDefinitionInput,operation:Parameters<typeof decideMissionCategory>[1],existingUrl:string|null=null):CategorizedDefinition {
 const category=decideMissionCategory(input.category,operation);
 if(!category.ok)throw new MissionDefinitionError(category.code);
 const url=normalizeMissionSupplementalUrl(input.supplementalUrl===undefined?existingUrl:input.supplementalUrl);
 if(!url.ok)throw new MissionDefinitionError('MISSION_SUPPLEMENTAL_URL_INVALID');
 return {...normalizeMissionDefinition(input),category:category.category,supplementalUrl:url.value};
}
function vals(data:CategorizedDefinition):unknown[]{
 return [data.code,data.name,data.level,data.status,data.description,data.guideline,data.plsValue,data.paperSize,
 data.pathProgramId,data.pathKeySnapshot,data.prerequisiteMissionId,data.prerequisiteCodeSnapshot,
 data.reconciliation,JSON.stringify(data.diagnostics),data.category,data.supplementalUrl];
}
/** PAP-1493 / SPEC-UNLOCK: Vietnamese code/name search parity with approved HO Mission picker. */
export function foldMissionSearch(value:string):string{
 return value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/gi,'d').toLocaleLowerCase('vi');
}

export class MissionCatalogService {
 constructor(private readonly db:D1Database,private readonly access:MissionAccess,private readonly clock:()=>Date=()=>new Date()){}
 private async require(context:RequestContext,permission:'READ'|'MANAGE'):Promise<string>{
  if(context.actor?.actorType!=='user')throw new MissionDefinitionError('MISSION_ACTOR_REQUIRED');
  await this.access.authorize(permission,context.actor.actorId);return context.actor.actorId;
 }
 private async raw(id:string){return this.db.prepare('SELECT * FROM learning_missions WHERE id=?').bind(id).first<Row>();}
 /**
  * PAP-1206: resolve only an exact, active canonical Path at authoring time.
  * A snapshot alone cannot bind a Mission to a Path. Keep soft diagnostics
  * on missing, inactive, mismatched or temporarily unreadable references;
  * never infer prerequisite readiness or change the supplied identity.
  */
 private async reconcilePath(data:CategorizedDefinition):Promise<CategorizedDefinition>{
  if(!data.pathProgramId||!data.diagnostics.includes('PATH_UNRESOLVED'))return data;
  let path:{id:string;code:string}|null;
  try{
   path=await this.db.prepare("SELECT id,code FROM path_programs WHERE id=? AND status='ACTIVE'").bind(data.pathProgramId).first<{id:string;code:string}>();
  }catch{
   return data;
  }
  if(!path||path.id!==data.pathProgramId||(data.pathKeySnapshot!==null&&data.pathKeySnapshot!==path.code))return data;
  const diagnostics=data.diagnostics.filter(d=>d!=='PATH_UNRESOLVED');
  return {...data,diagnostics,reconciliation:diagnostics.length?'PENDING':'READY'};
 }
 async get(context:RequestContext,id:CanonicalId<'learning_mission'>,consumerCategory?:MissionCategory):Promise<MissionRecord|null>{
  await this.require(context,'READ');
  if(consumerCategory!==undefined&&!isMissionCategory(consumerCategory))throw new MissionDefinitionError('MISSION_CATEGORY_INVALID');
  const row=consumerCategory===undefined?await this.raw(id):await this.db.prepare('SELECT * FROM learning_missions WHERE id=? AND (category IS NULL OR category=?)').bind(id,consumerCategory).first<Row>();
  return row?map(row):null;
 }
 async list(context:RequestContext,limit=50,offset=0,filters:{search?:string;status?:'ACTIVE'|'INACTIVE';level?:number;pathProgramId?:string;category?:string;consumerCategory?:MissionCategory;tagIds?:readonly string[];tagQuery?:AuthorizedTagQuery}={}):Promise<MissionRecord[]>{
  await this.require(context,'READ');
  if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0)throw new MissionDefinitionError('MISSION_PAGE_INVALID');
  const where:string[]=[],args:unknown[]=[];
  const rawSearch=filters.search?.trim()??'';
  if(rawSearch.length>100)throw new MissionDefinitionError('MISSION_SEARCH_INVALID');
  const search=foldMissionSearch(rawSearch);
  if(rawSearch&&!search)throw new MissionDefinitionError('MISSION_SEARCH_INVALID');
  if(filters.status){if(!['ACTIVE','INACTIVE'].includes(filters.status))throw new MissionDefinitionError('MISSION_STATUS_INVALID');where.push('status=?');args.push(filters.status);}
  if(filters.level!==undefined){if(!Number.isInteger(filters.level)||filters.level<1||filters.level>5)throw new MissionDefinitionError('MISSION_LEVEL_INVALID');where.push('level=?');args.push(filters.level);}
  if(filters.pathProgramId){where.push('path_program_id=?');args.push(filters.pathProgramId);}
  if(filters.category!==undefined){if(!isMissionCategory(filters.category))throw new MissionDefinitionError('MISSION_CATEGORY_INVALID');where.push('category=?');args.push(filters.category);}
  if(filters.consumerCategory!==undefined){if(!isMissionCategory(filters.consumerCategory))throw new MissionDefinitionError('MISSION_CATEGORY_INVALID');where.push('(category IS NULL OR category=?)');args.push(filters.consumerCategory);}
  for(const id of filters.tagIds??[]){
   const filter=tagRecordFilter('learning_mission',id);
   where.push(filter.sql);args.push(...filter.params);
  }
  if(filters.tagQuery){
   const filter=authorizedTagPredicate('learning_mission',filters.tagQuery);
   where.push(filter.sql);args.push(...filter.params);
  }
  const prefix='SELECT tag_record.* FROM learning_missions AS tag_record'+(where.length?' WHERE '+where.join(' AND '):'');
  if(!search){
   const r=await this.db.prepare(prefix+' ORDER BY code,id LIMIT ? OFFSET ?').bind(...args,limit,offset).all<Row>();
   return r.results.map(map);
  }
  // SQLite LIKE is ASCII-oriented and does not match "ve" to "Vẽ".
  // Read ordered, filtered catalog pages then normalize both code/name and term.
  // Apply offset AFTER search so callers get stable full-result pagination.
  const matched:MissionRecord[]=[];
  let skipped=0,cursor:{code:string;id:string}|null=null;
  const batchSize=100;
  for(;;){
   const predicates=[...where],values=[...args];
   if(cursor){predicates.push('(code > ? OR (code = ? AND id > ?))');values.push(cursor.code,cursor.code,cursor.id);}
   const sql='SELECT tag_record.* FROM learning_missions AS tag_record'+(predicates.length?' WHERE '+predicates.join(' AND '):'')+' ORDER BY code,id LIMIT ?';
   const r=await this.db.prepare(sql).bind(...values,batchSize).all<Row>();
   for(const row of r.results){
    if(!foldMissionSearch(row.code).includes(search)&&!foldMissionSearch(row.name).includes(search))continue;
    if(skipped<offset){skipped++;continue;}
    matched.push(map(row));
    if(matched.length===limit)return matched;
   }
   if(r.results.length<batchSize)return matched;
   const last=r.results[r.results.length-1]!;
   cursor={code:last.code,id:last.id};
  }
 }
 async create(context:RequestContext,input:MissionDefinitionInput&MissionCommand):Promise<MissionRecord>{
  const actor=await this.require(context,'MANAGE');validateReplay(input);
  const scope='learning.mission.create',prior=await replay<{id:string}>(this.db,scope,input);
  if(prior){const r=await this.raw(prior.id);if(!r)throw new MissionDefinitionError('MISSION_REPLAY_MISSING');return map(r);}
  const data=await this.reconcilePath(categorize(input,{kind:'create'})),id=createCanonicalId<'learning_mission'>(),at=this.clock().toISOString();
  const sql='INSERT INTO learning_missions(id,code,name,level,status,description,guideline,pls_value,paper_size,path_program_id,path_key_snapshot,prerequisite_mission_id,prerequisite_code_snapshot,reconciliation_status,reconciliation_diagnostics_json,category,supplemental_url,created_at,updated_at,created_by_user_id,updated_by_user_id,version) VALUES('+Array(21).fill('?').join(',')+',1)';
  const statements=[
   this.db.prepare(sql).bind(id,...vals(data),at,at,actor,actor),
   new AuditRepository(this.db).prepareAppend(participationAudit(context,'learning.mission_created','learning_mission',id,{after:data},at)),
   receipt(this.db,scope,input,id,{id},at)
  ];
  try{await new D1AtomicWriter(this.db).commit(statements);}
  catch(error){const earlier=await replay<{id:string}>(this.db,scope,input);if(earlier){const r=await this.raw(earlier.id);if(r)return map(r);}if(String(error).includes('UNIQUE constraint failed'))throw new MissionDefinitionError('MISSION_CODE_DUPLICATE');throw error;}
  const r=await this.raw(id);if(!r)throw new MissionDefinitionError('MISSION_COMMIT_UNVERIFIED');return map(r);
 }
 async update(context:RequestContext,id:CanonicalId<'learning_mission'>,input:MissionDefinitionInput&MissionCommand&{expectedVersion:number}):Promise<MissionRecord>{
  const actor=await this.require(context,'MANAGE');validateReplay(input);
  const scope='learning.mission.update',prior=await replay<{id:string}>(this.db,scope,input);
  if(prior){const r=await this.raw(prior.id);if(!r)throw new MissionDefinitionError('MISSION_REPLAY_MISSING');return map(r);}
  const existing=await this.raw(id);if(!existing)throw new MissionDefinitionError('MISSION_NOT_FOUND');
  assertMissionVersion(input.expectedVersion,existing.version);
  const data=await this.reconcilePath(categorize(input,{kind:'update',existing:map(existing).category},existing.supplemental_url??null)),at=this.clock().toISOString();
  const statements=[
   this.db.prepare('UPDATE learning_missions SET '+fields+',updated_at=?,updated_by_user_id=?,version=version+1 WHERE id=? AND version=?').bind(...vals(data),at,actor,id,existing.version),
   guardedMissionAudit(this.db,participationAudit(context,'learning.mission_updated','learning_mission',id,{before:map(existing),after:data},at),id,existing.version+1,at),
   receipt(this.db,scope,input,id,{id},at)
  ];
  try{await new D1AtomicWriter(this.db).commit(statements);}
  catch(error){const earlier=await replay<{id:string}>(this.db,scope,input);if(earlier){const r=await this.raw(earlier.id);if(r)return map(r);}if(String(error).includes('UNIQUE constraint failed'))throw new MissionDefinitionError('MISSION_CODE_DUPLICATE');if(String(error).includes('malformed JSON'))throw new MissionDefinitionError('MISSION_VERSION_CONFLICT');throw error;}
  const r=await this.raw(id);if(!r||r.version!==existing.version+1)throw new MissionDefinitionError('MISSION_COMMIT_UNVERIFIED');return map(r);
 }
}
