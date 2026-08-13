import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createCanonicalId,type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";

export class PathProgramService{
  constructor(private readonly db:D1Database){}
  async create(context:RequestContext,input:{code:string;displayName:string},now=new Date()):Promise<CanonicalId<"path_program">>{const id=createCanonicalId<"path_program">();const at=now.toISOString();await new D1AtomicWriter(this.db).commit([this.db.prepare(`INSERT INTO path_programs(id,code,display_name,created_at,updated_at) VALUES(?,?,?,?,?)`).bind(id,input.code.trim().toLowerCase(),input.displayName.trim(),at,at),new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"catalog.path_program_created","path_program",id,{code:input.code.trim().toLowerCase()},undefined,at))]);return id;}
}
