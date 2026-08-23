import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { normalizedCode, requiredText, type CatalogStatus, type PathProgram, type PathProgramId } from "../domain/catalog";
import { auditFor, conditionalAudit, mapCatalogError, notFound, stale } from "./catalog-support";

interface PathRow { id:string;code:string;display_name:string;status:CatalogStatus;version:number;created_at:string;updated_at:string }
export interface PathProgramInput { code:string;displayName:string;status?:CatalogStatus }

export class PathProgramService {
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
  async create(context:RequestContext,input:PathProgramInput):Promise<PathProgram>{const at=this.clock().toISOString();const id=createCanonicalId<"path_program">(this.clock().valueOf());const record={id,code:normalizedCode(input.code),displayName:requiredText(input.displayName,"displayName"),status:input.status??"ACTIVE",version:1,createdAt:at,updatedAt:at};try{await new D1AtomicWriter(this.db).commit([this.db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)`).bind(id,record.code,record.displayName,record.status,at,at),new AuditRepository(this.db).prepareAppend(auditFor(context,"catalog.path_program_created","path_program",id,{code:record.code,status:record.status},at))]);return record;}catch(error){mapCatalogError(error);}}
  async get(id:PathProgramId):Promise<PathProgram|null>{const row=await this.db.prepare(`SELECT * FROM path_programs WHERE id=?`).bind(id).first<PathRow>();return row?map(row):null;}
  async update(context:RequestContext,id:PathProgramId,input:PathProgramInput&{expectedVersion:number}):Promise<PathProgram>{const current=await this.get(id);if(!current)notFound("Path Program");if(current.version!==input.expectedVersion)stale("Path Program");const at=this.clock().toISOString();const code=normalizedCode(input.code),displayName=requiredText(input.displayName,"displayName"),status=input.status??current.status;const event=auditFor(context,"catalog.path_program_updated","path_program",id,{beforeVersion:current.version,status},at);try{await new D1AtomicWriter(this.db).commit([this.db.prepare(`UPDATE path_programs SET code=?,display_name=?,status=?,version=version+1,updated_at=? WHERE id=? AND version=?`).bind(code,displayName,status,at,id,input.expectedVersion),conditionalAudit(this.db,event,`EXISTS(SELECT 1 FROM path_programs WHERE id=? AND version=?)`,[id,input.expectedVersion+1])]);}catch(error){mapCatalogError(error);}const updated=await this.get(id);if(!updated||updated.version!==input.expectedVersion+1)stale("Path Program");return updated;}
}
function map(row:PathRow):PathProgram{return{id:parseCanonicalId<"path_program">(row.id),code:row.code,displayName:row.display_name,status:row.status,version:row.version,createdAt:row.created_at,updatedAt:row.updated_at};}
