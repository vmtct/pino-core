/** PAP-886 — D1-backed shared BO Saved Views. No user-private views. */
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { validViewConfig, validViewId, validViewName, validVersion,
  publicViewModulePolicy, type PublicViewConfig } from "../domain/public-view-policy";

interface Row {
  id:string; module_key:string; name:string; ordinal:number; is_default:number;
  config_json:string; version:number; created_at:string; updated_at:string;
}
export interface PublicViewRecord {
  id:string; moduleKey:string; name:string; position:number; isDefault:boolean;
  version:number; config:PublicViewConfig; updatedAt:string;
}
function problem(message:string,status:400|404|409=400):never {
  throw new DomainError({code: status===409?ErrorCode.Conflict:status===404?ErrorCode.NotFound:ErrorCode.InvalidInput,
    message, category:status===409?"conflict":status===404?"not_found":"validation",httpStatus:status});
}
function parseRow(row:Row):PublicViewRecord {
  const config=validViewConfig(JSON.parse(row.config_json),row.module_key);
  return {id:row.id,moduleKey:row.module_key,name:row.name,position:row.ordinal,
    isDefault:row.is_default===1,version:row.version,config,updatedAt:row.updated_at};
}
function now():string {return new Date().toISOString()}
function viewAudit(db:D1Database, input:{viewId:string;moduleKey:string;operation:string;actorId:string;
  beforeVersion:number|null;afterVersion:number|null;details:unknown;at:string;
  where?:{viewId:string;version:number}}):D1PreparedStatement {
  const base=`INSERT INTO bo_shared_public_view_audit
    (id,view_id,module_key,operation,actor_user_id,before_version,after_version,event_json,occurred_at)`;
  const args=[crypto.randomUUID(),input.viewId,input.moduleKey,input.operation,input.actorId,
    input.beforeVersion,input.afterVersion,JSON.stringify(input.details),input.at];
  const query=input.where?
    `${base} SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS
     (SELECT 1 FROM bo_shared_public_views WHERE organization_key='PINO' AND id=? AND version=?)`:
    `${base} VALUES(?,?,?,?,?,?,?,?,?)`;
  return db.prepare(query).bind(...args,...(input.where?[input.where.viewId,input.where.version]:[]));
}
export class PublicBoViewsService {
  constructor(private readonly db:D1Database) {}
  async list(moduleKey:string):Promise<PublicViewRecord[]> {
    publicViewModulePolicy(moduleKey);
    const result=await this.db.prepare(`SELECT id,module_key,name,ordinal,is_default,config_json,version,created_at,updated_at
       FROM bo_shared_public_views WHERE organization_key='PINO' AND module_key=? ORDER BY ordinal,id`).bind(moduleKey).all<Row>();
    return result.results.map(parseRow);
  }
  private async read(moduleKey:string,id:string):Promise<PublicViewRecord> {
    publicViewModulePolicy(moduleKey);validViewId(id);
    const row=await this.db.prepare(`SELECT id,module_key,name,ordinal,is_default,config_json,version,created_at,updated_at
       FROM bo_shared_public_views WHERE organization_key='PINO' AND module_key=? AND id=?`).bind(moduleKey,id).first<Row>();
    if(!row)problem("Shared view not found",404);
    return parseRow(row);
  }
  async create(moduleKey:string,actorId:string,input:{name:unknown;config:unknown}):Promise<PublicViewRecord> {
    publicViewModulePolicy(moduleKey);
    const name=validViewName(input.name),config=validViewConfig(input.config,moduleKey);
    const id=crypto.randomUUID(),at=now();
    const statements=[
      this.db.prepare(`INSERT INTO bo_shared_public_views
       (id,organization_key,module_key,name,ordinal,is_default,config_json,version,created_by_user_id,
       updated_by_user_id,created_at,updated_at) VALUES(?,'PINO',?, ?,
       (SELECT COALESCE(MAX(ordinal)+1,0) FROM bo_shared_public_views WHERE organization_key='PINO' AND module_key=?),
       0,?,1,?,?,?,?)`)
        .bind(id,moduleKey,name,moduleKey,JSON.stringify(config),actorId,actorId,at,at),
      viewAudit(this.db,{viewId:id,moduleKey,operation:"create",actorId,beforeVersion:null,afterVersion:1,
        details:{name},at,where:{viewId:id,version:1}}),
    ];
    try{await this.db.batch(statements)}catch{problem("Could not create shared view",409)}
    return this.read(moduleKey,id);
  }
  async update(moduleKey:string,id:string,actorId:string,input:{expectedVersion:unknown;config:unknown}):Promise<PublicViewRecord> {
    const current=await this.read(moduleKey,id);
    const expected=validVersion(input.expectedVersion);
    // PAP-1107: older BO clients omit Freeze when editing unrelated view settings.
    // Preserve only this optional key on UPDATE, never perform a general partial merge.
    const incoming=input.config;
    const candidate=incoming && typeof incoming==='object' && !Array.isArray(incoming)
      ? incoming as Record<string,unknown> : null;
    const incomingColumns=candidate?.columns && typeof candidate.columns==='object' && !Array.isArray(candidate.columns)
      ? candidate.columns as Record<string,unknown> : null;
    const oldColumns=current.config.columns;
    const preserveFreeze=incomingColumns && !Object.prototype.hasOwnProperty.call(incomingColumns,'frozenThrough') &&
      Object.prototype.hasOwnProperty.call(oldColumns,'frozenThrough');
    const proposed=preserveFreeze
      ? {...candidate!,columns:{...incomingColumns!,frozenThrough:oldColumns.frozenThrough}}
      : incoming;
    // The existing validator rejects a retained boundary if a legacy client hides/reorders its field.
    const config=validViewConfig(proposed,moduleKey),at=now();
    if(expected!==current.version)problem("Shared view version conflict",409);
    const results=await this.db.batch([
      this.db.prepare(`UPDATE bo_shared_public_views SET config_json=?,updated_by_user_id=?,updated_at=?,version=version+1
        WHERE organization_key='PINO' AND module_key=? AND id=? AND version=?`)
        .bind(JSON.stringify(config),actorId,at,moduleKey,id,expected),
      viewAudit(this.db,{viewId:id,moduleKey,operation:"update",actorId,beforeVersion:expected,
        afterVersion:expected+1,details:{changed:["config"]},at,where:{viewId:id,version:expected+1}}),
    ]);
    if(Number(results[0]?.meta?.changes??0)!==1)problem("Shared view version conflict",409);
    return {...current,config,version:expected+1,updatedAt:at};
  }
  async rename(moduleKey:string,id:string,actorId:string,input:{expectedVersion:unknown;name:unknown}):Promise<PublicViewRecord>{
    const current=await this.read(moduleKey,id);
    const expected=validVersion(input.expectedVersion),name=validViewName(input.name),at=now();
    if(expected!==current.version)problem("Shared view version conflict",409);
    const result=await this.db.batch([
      this.db.prepare(`UPDATE bo_shared_public_views SET name=?,updated_by_user_id=?,updated_at=?,version=version+1
         WHERE organization_key='PINO' AND module_key=? AND id=? AND version=?`).bind(name,actorId,at,moduleKey,id,expected),
      viewAudit(this.db,{viewId:id,moduleKey,operation:"rename",actorId,beforeVersion:expected,
        afterVersion:expected+1,details:{from:current.name,to:name},at,where:{viewId:id,version:expected+1}}),
    ]);
    if(Number(result[0]?.meta?.changes??0)!==1)problem("Shared view version conflict",409);
    return {...current,name,version:expected+1,updatedAt:at};
  }
  async remove(moduleKey:string,id:string,actorId:string,expectedVersion:unknown):Promise<void>{
    const current=await this.read(moduleKey,id),expected=validVersion(expectedVersion),at=now();
    if(current.version!==expected)problem("Shared view version conflict",409);
    const results=await this.db.batch([
      viewAudit(this.db,{viewId:id,moduleKey,operation:"delete",actorId,beforeVersion:expected,
        afterVersion:null,details:{name:current.name},at,where:{viewId:id,version:expected}}),
      this.db.prepare(`DELETE FROM bo_shared_public_views WHERE organization_key='PINO' AND module_key=? AND id=? AND version=?`)
        .bind(moduleKey,id,expected),
    ]);
    if(Number(results[1]?.meta?.changes??0)!==1)problem("Shared view version conflict",409);
  }
  async reorder(moduleKey:string,actorId:string,positions:unknown):Promise<PublicViewRecord[]>{
    publicViewModulePolicy(moduleKey);
    if(!Array.isArray(positions)||positions.length>120)problem("Invalid view order");
    const current=await this.list(moduleKey);
    if(positions.length!==current.length)problem("Incomplete shared view order",409);
    const incoming=positions.map((x:unknown)=>{
      if(!x||typeof x!=="object"||Array.isArray(x))problem("Invalid view order");
      const v=x as Record<string,unknown>;
      return {id:validViewId(v.id),expectedVersion:validVersion(v.expectedVersion),position:v.position};
    });
    if(new Set(incoming.map(x=>x.id)).size!==incoming.length ||
       new Set(incoming.map(x=>x.position)).size!==incoming.length ||
       incoming.some(x=>typeof x.position!=="number"||!Number.isSafeInteger(x.position)||x.position<0||x.position>=incoming.length))
      problem("Invalid view permutation");
    if(incoming.some(x=>!current.some(c=>c.id===x.id&&c.version===x.expectedVersion)))problem("Shared view version conflict",409);
    if(!incoming.length)return [];
    // One atomic UPDATE with a full-version-set guard; no partial reorder on stale versions.
    const match=incoming.map(()=>"id=? AND version=?").join(" OR ");
    const byId=incoming.map(()=>"WHEN ? THEN ?").join(" ");
    const at=now();
    const bindCase=incoming.flatMap(x=>[x.id,x.position]);
    const bindGuard=incoming.flatMap(x=>[x.id,x.expectedVersion]);
    const statement=this.db.prepare(`UPDATE bo_shared_public_views
       SET ordinal=CASE id ${byId} ELSE ordinal END,version=version+1,updated_by_user_id=?,updated_at=?
       WHERE organization_key='PINO' AND module_key=? AND id IN (${incoming.map(()=>'?').join(',')}) AND
       (SELECT COUNT(*) FROM bo_shared_public_views WHERE organization_key='PINO' AND module_key=?)=? AND
       (SELECT COUNT(*) FROM bo_shared_public_views WHERE organization_key='PINO' AND module_key=?
         AND (${match}))=?`).bind(...bindCase,actorId,at,moduleKey,...incoming.map(x=>x.id),moduleKey,incoming.length,moduleKey,...bindGuard,incoming.length);
    const audit=this.db.prepare(`INSERT INTO bo_shared_public_view_audit
      (id,view_id,module_key,operation,actor_user_id,before_version,after_version,event_json,occurred_at)
      SELECT ?,?,?,'reorder',?,NULL,NULL,?,?
      WHERE (SELECT COUNT(*) FROM bo_shared_public_views
        WHERE organization_key='PINO' AND module_key=?
        AND (${incoming.map(()=>"id=? AND version=?").join(" OR ")}))=?`)
      .bind(crypto.randomUUID(),moduleKey,moduleKey,actorId,JSON.stringify({positions:incoming}),at,
        moduleKey,...incoming.flatMap(x=>[x.id,x.expectedVersion+1]),incoming.length);
    const result=await this.db.batch([statement,audit]);
    if(Number(result[0]?.meta?.changes??0)!==incoming.length)problem("Shared view version conflict",409);
    return this.list(moduleKey);
  }
}
