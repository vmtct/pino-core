/** PAP-1493 / SPEC-UNLOCK S1: read-only V2 Catalog projection.
 * Requires reserved MIG-0170 to have been legitimately applied first.
 * No commercial V1 writer, Mission Result writer, or hidden fixture fallback.
 */
import { authorizedTagPredicate, type AuthorizedTagQuery } from '../../global-tags/application/authorized-tag-query';

export interface SpecialtyV2Summary {
  id:string;pathProgramId:string;name:string;description:string|null;
  status:'DRAFT'|'ACTIVE'|'ARCHIVED';tags:string[];version:number;
  missionCountDistinct:number;
  /** PAP-1493 S3: DB-owned timestamps. Verified CCCD legal actor name not asserted here. */
  createdAt?:string;updatedAt?:string;
}
export interface SpecialtyV2Detail extends SpecialtyV2Summary {
  prerequisiteIds:string[];
  levels:Array<{id:string;order:number;name:string;missionIds:string[]}>;
}
interface SpecialtyRow {
  id:string;path_program_id:string;name:string;description:string|null;
  status:'DRAFT'|'ACTIVE'|'ARCHIVED';tags_json:string;version:number;
  mission_count_distinct:number;
  created_at:string;updated_at:string;
}
export interface SpecialtyV2ListFilter {
  search?:string;pathProgramId?:string;status?:'DRAFT'|'ACTIVE'|'ARCHIVED';
  limit?:number;offset?:number;tagQuery?:AuthorizedTagQuery;
}
function map(row:SpecialtyRow):SpecialtyV2Summary {
  const tags=JSON.parse(row.tags_json) as unknown;
  if(!Array.isArray(tags)||!tags.every(x=>typeof x==='string'))
    throw new TypeError('Corrupt V2 Specialty tag snapshot');
  return {id:row.id,pathProgramId:row.path_program_id,name:row.name,
    description:row.description,status:row.status,tags,
    version:row.version,missionCountDistinct:row.mission_count_distinct,
    createdAt:row.created_at,updatedAt:row.updated_at};
}
export class SpecialtyV2CatalogReader {
  constructor(private readonly db:D1Database){}
  async list(filter:SpecialtyV2ListFilter={}):Promise<SpecialtyV2Summary[]> {
    const limit=filter.limit??50,offset=filter.offset??0;
    if(!Number.isSafeInteger(limit)||limit<1||limit>100||
       !Number.isSafeInteger(offset)||offset<0)throw new TypeError('SPECIALTY_PAGE_INVALID');
    const conditions:string[]=[],params:unknown[]=[];
    if(filter.status!==undefined){
      if(!['DRAFT','ACTIVE','ARCHIVED'].includes(filter.status))
        throw new TypeError('SPECIALTY_STATUS_INVALID');
      conditions.push('s.status=?');params.push(filter.status);
    }
    if(filter.pathProgramId!==undefined){
      if(typeof filter.pathProgramId!=='string'||!filter.pathProgramId.trim())
        throw new TypeError('SPECIALTY_PATH_INVALID');
      conditions.push('s.path_program_id=?');params.push(filter.pathProgramId);
    }
    if(filter.search!==undefined){
      if(typeof filter.search!=='string'||filter.search.length>100)
        throw new TypeError('SPECIALTY_SEARCH_INVALID');
      const query=filter.search.trim();
      if(query){
        // Treat LIKE wildcards literally; a search cannot broaden a scoped query.
        const literal=query.replace(/[\\%_]/g,'\\$&');
        conditions.push("s.name LIKE ? ESCAPE '\\'");
        params.push('%'+literal+'%');
      }
    }
    if(filter.tagQuery){
      const tag=authorizedTagPredicate('learning_specialty_v2',filter.tagQuery,'s');
      conditions.push(tag.sql);params.push(...tag.params);
    }
    const where=conditions.length?' WHERE '+conditions.join(' AND '):'';
    const result=await this.db.prepare(
      'SELECT s.id,s.path_program_id,s.name,s.description,s.status,s.tags_json,s.version,'+
      's.created_at,s.updated_at,'+
      '(SELECT COUNT(*) FROM learning_specialty_v2_mission_links l WHERE l.specialty_id=s.id) mission_count_distinct '+
      'FROM learning_specialties_v2 s'+where+
      ' ORDER BY s.name COLLATE NOCASE,s.id LIMIT ? OFFSET ?'
    ).bind(...params,limit,offset).all<SpecialtyRow>();
    return result.results.map(map);
  }
  async get(id:string):Promise<SpecialtyV2Detail|null> {
    const row=await this.db.prepare(
      'SELECT s.id,s.path_program_id,s.name,s.description,s.status,s.tags_json,s.version,'+
      's.created_at,s.updated_at,'+
      '(SELECT COUNT(*) FROM learning_specialty_v2_mission_links l WHERE l.specialty_id=s.id) mission_count_distinct '+
      'FROM learning_specialties_v2 s WHERE s.id=?'
    ).bind(id).first<SpecialtyRow>();
    if(!row)return null;
    const levels=await this.db.prepare(
      'SELECT id,sort_order,name FROM learning_specialty_v2_levels WHERE specialty_id=? ORDER BY sort_order,id'
    ).bind(id).all<{id:string;sort_order:number;name:string}>();
    const links=await this.db.prepare(
      'SELECT level_id,mission_id FROM learning_specialty_v2_mission_links WHERE specialty_id=? ORDER BY level_id,mission_id'
    ).bind(id).all<{level_id:string;mission_id:string}>();
    const prereqs=await this.db.prepare(
      'SELECT prerequisite_specialty_id FROM learning_specialty_v2_prerequisites WHERE specialty_id=? ORDER BY prerequisite_specialty_id'
    ).bind(id).all<{prerequisite_specialty_id:string}>();
    const missionsByLevel=new Map<string,string[]>();
    for(const link of links.results){
      const ids=missionsByLevel.get(link.level_id)??[];
      ids.push(link.mission_id);missionsByLevel.set(link.level_id,ids);
    }
    return {...map(row),
      prerequisiteIds:prereqs.results.map(r=>r.prerequisite_specialty_id),
      levels:levels.results.map(level=>({id:level.id,order:level.sort_order,
        name:level.name,missionIds:missionsByLevel.get(level.id)??[]}))};
  }
}
