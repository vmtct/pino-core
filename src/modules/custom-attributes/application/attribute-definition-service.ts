/** PAP-1668 / Epic PAP-1665 PLT-ATTR — Founder Draft definitions via PAP-1702 D1 0174. */
import { parseAttributeDefinitionDraft, parseDefinitionMetadataPatch, AttributeContractError } from "../domain/attribute-definition-contract";
import { parseLifecycleCommand, assertLifecycleTransition, type LifecycleCommand } from "../domain/attribute-lifecycle-contract";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CommandReplayEvidence } from "../../../transport/command-replay-evidence";

interface DefinitionRow {
  id:string;display_name:string;attribute_key:string;entity_type:string;value_type:string;
  scope:string;center_id:string|null;status:string;required:number;
  visibility_json:string;options_json:string;version:number;
  created_at:string;updated_at:string;created_by_user_id:string;updated_by_user_id:string;
}
export interface DefinitionRead {
  id:string;displayName:string;attributeKey:string;entityType:string;valueType:string;
  scope:string;centerId:string|null;status:string;required:boolean;
  visibility:string[];options:string[];revision:number;
  createdAt:string;updatedAt:string;createdByUserId:string;updatedByUserId:string;
}
const projection="id,display_name,attribute_key,entity_type,value_type,scope,center_id,status,required,visibility_json,options_json,version,created_at,updated_at,created_by_user_id,updated_by_user_id";
/** PAP-1840 / Epic PAP-1665 PLT-ATTR FSG3: only these exact table columns can order SQL. */
export const DEFINITION_SORT_COLUMNS={
  createdAt:"created_at",updatedAt:"updated_at",displayName:"display_name",
  attributeKey:"attribute_key",entityType:"entity_type",valueType:"value_type",
  scope:"scope",center:"center_id",lifecycleState:"status",
  required:"required",revision:"version"
} as const;
export type DefinitionSortKey=keyof typeof DEFINITION_SORT_COLUMNS;
export interface DefinitionListQuery {
  search?:string;sort?:DefinitionSortKey;order?:"asc"|"desc";
  entityType?:string;status?:string;scope?:"GLOBAL"|"CENTER";centerId?:string;
}
function fail(code:string,status:400|403|404|409|422):never {
  const errorCode=status===404?ErrorCode.NotFound:status===403?ErrorCode.AccessPermissionDenied:
    status===409?ErrorCode.Conflict:ErrorCode.InvalidInput;
  throw new DomainError({code:errorCode,message:code,category:
    status===404?"not_found":status===403?"forbidden":"validation",httpStatus:status});
}
function read(row:DefinitionRow):DefinitionRead {
  return {id:row.id,displayName:row.display_name,attributeKey:row.attribute_key,
    entityType:row.entity_type,valueType:row.value_type,scope:row.scope,centerId:row.center_id,
    status:row.status,required:row.required===1,visibility:JSON.parse(row.visibility_json) as string[],
    options:JSON.parse(row.options_json) as string[],revision:row.version,
    createdAt:row.created_at,updatedAt:row.updated_at,
    createdByUserId:row.created_by_user_id,updatedByUserId:row.updated_by_user_id};
}
export class AttributeDefinitionService {
  constructor(private readonly db:D1Database) {}
  async get(id:string):Promise<DefinitionRead> {
    const row=await this.db.prepare("SELECT "+projection+" FROM attribute_definitions WHERE id=?")
      .bind(id).first<DefinitionRow>();
    if(!row)fail("ATTRIBUTE_DEFINITION_NOT_FOUND",404);
    return read(row);
  }
  /** PAP-1873 / PLT-ATTR FSG4: immutable Definition history only, never Value events.
   * No JSON payload, actor UUID, replay fingerprint, or unaudited legal name leaves Core.
   */
  async history(definitionId:string,limit=20,offset=0):Promise<{
    items:{action:string;revision:number;occurredAt:string;actorName:null}[];
    total:number;limit:number;offset:number;
  }> {
    if(!Number.isSafeInteger(limit)||limit<1||limit>50||
       !Number.isSafeInteger(offset)||offset<0||offset>10000)
      fail("ATTRIBUTE_HISTORY_PAGE_INVALID",400);
    await this.get(definitionId); // Definitively distinguish unknown Definition from empty history.
    const where="definition_id=? AND entity_value_id IS NULL AND action IN ('DEFINITION_CREATED','DEFINITION_UPDATED','DEFINITION_LIFECYCLE')";
    const counted=await this.db.prepare("SELECT COUNT(*) AS total FROM attribute_audit_events WHERE "+where)
      .bind(definitionId).first<{total:number}>();
    const rows=await this.db.prepare(
      "SELECT action,resulting_version,occurred_at FROM attribute_audit_events WHERE "+where+
      " ORDER BY resulting_version DESC,occurred_at DESC,id DESC LIMIT ? OFFSET ?"
    ).bind(definitionId,limit,offset)
      .all<{action:string;resulting_version:number;occurred_at:string}>();
    return {items:rows.results.map(row=>({
      action:row.action,revision:row.resulting_version,occurredAt:row.occurred_at,
      // No verified legal-name source in this contract: an honest null is rendered '—'.
      actorName:null
    })),total:counted?.total??0,limit,offset};
  }
  /** PAP-1840: Founder-only FSG3 bounded server query. No arbitrary SQL from query strings. */
  async list(limit=50,offset=0,query:DefinitionListQuery={}):Promise<{
    items:DefinitionRead[];limit:number;offset:number;total:number;
  }> {
    if(!Number.isSafeInteger(limit)||limit<1||limit>50||!Number.isSafeInteger(offset)||offset<0||offset>10000)
      fail("ATTRIBUTE_PAGE_INVALID",400);
    const sort=DEFINITION_SORT_COLUMNS[query.sort??"createdAt"];
    if(!sort||(query.order!==undefined&&query.order!=="asc"&&query.order!=="desc"))
      fail("ATTRIBUTE_SORT_INVALID",400);
    const clauses:string[]=[];
    const bindings:string[]=[];
    if(query.search!==undefined) {
      if(typeof query.search!=="string"||query.search!==query.search.trim()||
         query.search.length<1||query.search.length>120||[...query.search].some(char=>{const code=char.codePointAt(0)??0;return code<32||code===127;}))
        fail("ATTRIBUTE_SEARCH_INVALID",400);
      // instr() treats %, _, backslash and quotes literally; bound values cannot change SQL.
      clauses.push("(instr(lower(display_name),lower(?))>0 OR instr(lower(attribute_key),lower(?))>0)");
      bindings.push(query.search,query.search);
    }
    if(query.entityType!==undefined){
      if(!["Student","Parent","Center","Staff","Subscription","Mission"].includes(query.entityType))
        fail("ATTRIBUTE_ENTITY_TYPE_INVALID",400);
      clauses.push("entity_type=?");bindings.push(query.entityType);
    }
    if(query.status!==undefined){
      if(!["DRAFT","PILOT","ACTIVE","DEPRECATED","ARCHIVED"].includes(query.status))
        fail("ATTRIBUTE_STATUS_INVALID",400);
      clauses.push("status=?");bindings.push(query.status);
    }
    if(query.scope!==undefined){
      if(query.scope!=="GLOBAL"&&query.scope!=="CENTER")fail("ATTRIBUTE_SCOPE_INVALID",400);
      clauses.push("scope=?");bindings.push(query.scope);
    }
    if(query.centerId!==undefined){
      // A Center picker includes GLOBAL definitions plus definitions owned by that Center.
      const center=await this.db.prepare("SELECT id FROM centers WHERE id=? AND status='active'")
        .bind(query.centerId).first<{id:string}>();
      if(!center)fail("ATTRIBUTE_CENTER_NOT_FOUND_OR_INACTIVE",404);
      clauses.push("(scope='GLOBAL' OR center_id=?)");bindings.push(query.centerId);
    }
    const where=clauses.length?" WHERE "+clauses.join(" AND "):"";
    const counted=await this.db.prepare("SELECT COUNT(*) AS total FROM attribute_definitions"+where)
      .bind(...bindings).first<{total:number}>();
    const direction=(query.order??"desc")==="asc"?"ASC":"DESC";
    const rows=await this.db.prepare("SELECT "+projection+" FROM attribute_definitions"+where+
      " ORDER BY "+sort+" "+direction+",id "+direction+" LIMIT ? OFFSET ?")
      .bind(...bindings,limit,offset).all<DefinitionRow>();
    return {items:rows.results.map(read),limit,offset,total:counted?.total??0};
  }
  private async replay(actorId:string,proof:CommandReplayEvidence):Promise<DefinitionRead|null> {
    const row=await this.db.prepare(
      "SELECT d."+projection.split(",").join(",d.")+
      ",json_extract(a.payload_json,'$.requestFingerprint') AS request_fingerprint "+
      "FROM attribute_audit_events a JOIN attribute_definitions d ON d.id=a.definition_id "+
      "WHERE a.action='DEFINITION_CREATED' AND a.actor_user_id=? "+
      "AND json_extract(a.payload_json,'$.idempotencyKeyHash')=? LIMIT 1"
    ).bind(actorId,proof.idempotencyKeyHash).first<DefinitionRow & {request_fingerprint:string}>();
    if(!row)return null;
    if(row.request_fingerprint!==proof.requestFingerprint)
      fail("ATTRIBUTE_IDEMPOTENCY_PAYLOAD_CONFLICT",409);
    return read(row);
  }
  async create(body:unknown,actorId:string,proof:CommandReplayEvidence):Promise<{definition:DefinitionRead;replayed:boolean}> {
    let draft:ReturnType<typeof parseAttributeDefinitionDraft>;
    try { draft=parseAttributeDefinitionDraft(body); }
    catch(error) {
      if(error instanceof AttributeContractError)fail(error.code,error.status);
      throw error;
    }
    const prior=await this.replay(actorId,proof);
    if(prior)return {definition:prior,replayed:true};
    if(draft.scope==="CENTER") {
      const center=await this.db.prepare("SELECT id FROM centers WHERE id=? AND status='active'")
        .bind(draft.centerId).first<{id:string}>();
      if(!center)fail("ATTRIBUTE_CENTER_NOT_FOUND_OR_INACTIVE",404);
    }
    const id=createCanonicalId<"attribute_definition">(),eventId=createCanonicalId<"attribute_audit_event">();
    const at=new Date().toISOString();
    const insert=this.db.prepare(
      "INSERT INTO attribute_definitions (id,display_name,attribute_key,entity_type,value_type,scope,center_id,status,required,visibility_json,options_json,version,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES (?,?,?,?,?,?,?,'DRAFT',?,?,?,1,?,?,?,?)"
    ).bind(id,draft.displayName,draft.attributeKey,draft.entityType,draft.valueType,
      draft.scope,draft.centerId,draft.required?1:0,JSON.stringify(draft.visibility),
      JSON.stringify(draft.options),at,at,actorId,actorId);
    const audit=this.db.prepare(
      "INSERT INTO attribute_audit_events (id,definition_id,action,resulting_version,actor_user_id,center_id,payload_json,occurred_at) VALUES (?,?,'DEFINITION_CREATED',1,?,?,?,?)"
    ).bind(eventId,id,actorId,draft.centerId,JSON.stringify({
      idempotencyKeyHash:proof.idempotencyKeyHash,requestFingerprint:proof.requestFingerprint
    }),at);
    try {
      // D1 batch is atomic: audit failure rolls back the definition insert.
      await new D1AtomicWriter(this.db).commit([insert,audit]);
    } catch(error) {
      const raced=await this.replay(actorId,proof);
      if(raced)return {definition:raced,replayed:true};
      if(/UNIQUE|ATTRIBUTE_SCOPE_KEY_CONFLICT|constraint/i.test(String(error)))
        fail("ATTRIBUTE_KEY_CONFLICT_OR_INVALID",409);
      throw error;
    }
    return {definition:await this.get(id),replayed:false};
  }
  /** PAP-1906 GLOBAL scope correction: null is canonical; legacy active Center input
   * remains accepted for the Core-first rollout, never changes GLOBAL identity/audit. */
  private async assertOperationScope(current:DefinitionRead,selected:string|null):Promise<void> {
    if(current.scope==="CENTER"&&selected===null)fail("ATTRIBUTE_CENTER_SCOPE_DENIED",403);
    if(selected!==null) {
      const active=await this.db.prepare("SELECT id FROM centers WHERE id=? AND status='active'").bind(selected).first<{id:string}>();
      if(!active)fail("ATTRIBUTE_SELECTED_CENTER_INACTIVE",404);
    }
    if(current.scope==="CENTER"&&current.centerId!==selected)fail("ATTRIBUTE_CENTER_SCOPE_DENIED",403);
  }
  /** PAP-1904 / PAP-1665 PLT-ATTR FSG5-A: only DRAFT metadata, no lifecycle or Value CRUD. */
  async updateMetadata(id:string,body:unknown,actorId:string):Promise<DefinitionRead> {
    let patch:ReturnType<typeof parseDefinitionMetadataPatch>;
    try { patch=parseDefinitionMetadataPatch(body); }
    catch(error){
      if(error instanceof AttributeContractError)fail(error.code,error.status);
      throw error;
    }
    const current=await this.get(id);
    await this.assertOperationScope(current,patch.selectedCenterId);
    if(current.revision!==patch.expectedRevision)fail("ATTRIBUTE_REVISION_CONFLICT",409);
    // A distinct Founder lifecycle gate must authorize any non-DRAFT metadata changes.
    if(current.status!=="DRAFT")fail("ATTRIBUTE_METADATA_DRAFT_ONLY",409);
    let validated:ReturnType<typeof parseAttributeDefinitionDraft>;
    try {
      validated=parseAttributeDefinitionDraft({
        displayName:current.displayName,attributeKey:current.attributeKey,
        entityType:current.entityType,valueType:current.valueType,
        scope:current.scope,centerId:current.centerId,
        required:current.required,visibility:current.visibility,options:current.options,
        [patch.field]:patch.value
      });
    }catch(error){
      if(error instanceof AttributeContractError)fail(error.code,error.status);
      throw error;
    }
    const at=new Date().toISOString();
    const eventId=createCanonicalId<"attribute_audit_event">();
    const change=this.db.prepare(
      "UPDATE attribute_definitions SET display_name=?,required=?,visibility_json=?,options_json=?,updated_at=?,updated_by_user_id=?,version=version+1 "+
      "WHERE id=? AND version=? AND status='DRAFT' AND scope=? "+
      "AND ((scope='GLOBAL' AND center_id IS NULL) OR (scope='CENTER' AND center_id=? AND EXISTS(SELECT 1 FROM centers WHERE id=? AND status='active'))) "+
      "AND EXISTS(SELECT 1 FROM access_users u JOIN access_role_assignments a ON a.user_id=u.id "+
      "JOIN access_roles r ON r.id=a.role_id WHERE u.id=? AND u.status='active' AND a.status='active' "+
      "AND r.status='active' AND r.role_key='founder' AND r.role_type='system' AND a.scope_type='GLOBAL' "+
      "AND a.scope_id IS NULL AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?))"
    ).bind(validated.displayName,validated.required?1:0,JSON.stringify(validated.visibility),
      JSON.stringify(validated.options),at,actorId,id,patch.expectedRevision,current.scope,current.centerId,current.centerId,actorId,at,at);
    // D1.batch uses one SQLite connection/transaction. changes() is the immediately
    // previous guarded UPDATE's affected-row count: a lost-CAS update writes no audit.
    const audit=this.db.prepare(
      "INSERT INTO attribute_audit_events (id,definition_id,action,resulting_version,actor_user_id,center_id,payload_json,occurred_at) "+
      "SELECT ?,id,'DEFINITION_UPDATED',version,?,?,?,? FROM attribute_definitions "+
      "WHERE id=? AND version=? AND updated_by_user_id=? AND updated_at=? AND changes()=1"
    ).bind(eventId,actorId,current.centerId,JSON.stringify({
      changedField:patch.field,previousRevision:patch.expectedRevision,scope:current.scope
    }),at,id,patch.expectedRevision+1,actorId,at);
    const results=await new D1AtomicWriter(this.db).commit([change,audit]);
    const changed=Number(results[0]?.meta?.changes??(results[0] as unknown as {changes?:number})?.changes??0);
    const audited=Number(results[1]?.meta?.changes??(results[1] as unknown as {changes?:number})?.changes??0);
    if(changed!==1)fail("ATTRIBUTE_REVISION_CONFLICT",409);
    if(audited!==1)fail("ATTRIBUTE_AUDIT_COMMIT_INCOMPLETE",409);
    return this.get(id);
  }
  /** PAP-1906: status and immutable audit only; live Founder/Center rechecked inside CAS. */
  async transitionLifecycle(id:string,body:unknown,actorId:string):Promise<DefinitionRead> {
    let command:LifecycleCommand;
    try {command=parseLifecycleCommand(body);}
    catch(error){if(error instanceof AttributeContractError)fail(error.code,error.status);throw error;}
    const current=await this.get(id);
    await this.assertOperationScope(current,command.selectedCenterId);
    if(current.revision!==command.expectedRevision)fail("ATTRIBUTE_REVISION_CONFLICT",409);
    try {assertLifecycleTransition(current.scope,current.status,command);}
    catch(error){if(error instanceof AttributeContractError)fail(error.code,error.status);throw error;}
    const at=new Date().toISOString();
    const eventId=createCanonicalId<"attribute_audit_event">();
    const change=this.db.prepare(
      "UPDATE attribute_definitions SET status=?,updated_at=?,updated_by_user_id=?,version=version+1 "+
      "WHERE id=? AND version=? AND status=? AND scope=? "+
      "AND ((scope='GLOBAL' AND center_id IS NULL) OR (scope='CENTER' AND center_id=? AND EXISTS(SELECT 1 FROM centers WHERE id=? AND status='active'))) "+
      "AND EXISTS(SELECT 1 FROM access_users u JOIN access_role_assignments a ON a.user_id=u.id "+
      "JOIN access_roles r ON r.id=a.role_id WHERE u.id=? AND u.status='active' AND a.status='active' "+
      "AND r.status='active' AND r.role_key='founder' AND r.role_type='system' AND a.scope_type='GLOBAL' "+
      "AND a.scope_id IS NULL AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?))"
    ).bind(command.targetStatus,at,actorId,id,command.expectedRevision,current.status,current.scope,
      current.centerId,current.centerId,actorId,at,at);
    const audit=this.db.prepare(
      "INSERT INTO attribute_audit_events (id,definition_id,action,resulting_version,actor_user_id,center_id,payload_json,occurred_at) "+
      "SELECT ?,id,'DEFINITION_LIFECYCLE',version,?,?,?,? FROM attribute_definitions "+
      "WHERE id=? AND version=? AND status=? AND updated_by_user_id=? AND updated_at=? AND changes()=1"
    ).bind(eventId,actorId,current.centerId,JSON.stringify({previousStatus:current.status,
      targetStatus:command.targetStatus,previousRevision:command.expectedRevision,scope:current.scope,
      ...(command.confirmGlobalActivation?{globalActivationConfirmed:true}:{})}),at,
      id,command.expectedRevision+1,command.targetStatus,actorId,at);
    const results=await new D1AtomicWriter(this.db).commit([change,audit]);
    const changed=Number(results[0]?.meta?.changes??(results[0] as unknown as {changes?:number})?.changes??0);
    const audited=Number(results[1]?.meta?.changes??(results[1] as unknown as {changes?:number})?.changes??0);
    if(changed!==1)fail("ATTRIBUTE_LIFECYCLE_CONFLICT",409);
    if(audited!==1)fail("ATTRIBUTE_AUDIT_COMMIT_INCOMPLETE",409);
    return this.get(id);
  }
}
