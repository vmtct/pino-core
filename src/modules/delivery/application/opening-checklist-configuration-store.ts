/** PAP-2439 / PAP-761, Epic PAP-759. Internal Core configuration repository.
 * Transport/service must separately prove HO catalog or BO Center write permission.
 * A repository read failure is never a verified empty assignment.
 * Local rehearsal schema is not yet a deployed migration.
 */
import {isCanonicalId,createCanonicalId} from "../../../platform/ids/canonical-id";
import {canonicalInstant} from "../domain/occurrence";
import {nextChecklistRevision,replaceChecklistAssignment,resolveChecklistSnapshot,
  OpeningChecklistError,type ChecklistItemRevision,type ChecklistAssignment,type ChecklistOccurrence} from "../domain/opening-checklist-contract";

type CatalogRow={item_id:string;version:number;label:string;mode:ChecklistItemRevision["mode"];status:ChecklistItemRevision["status"];qa_center_id:string|null};
type AssignmentRow={running_class_id:string;center_id:string;version:number;item_ids_json:string};
type ClassRow={id:string;center_id:string;version:number};
type Actor=Readonly<{userId:string;changedAt:string}>;
const catalogHeadSql="SELECT i.item_id,i.version,i.label,i.mode,i.status,i.qa_center_id FROM delivery_checklist_catalog_revisions i WHERE i.version=(SELECT MAX(x.version) FROM delivery_checklist_catalog_revisions x WHERE x.item_id=i.item_id)";
const catalogSql=catalogHeadSql+" ORDER BY i.item_id";
const centerCatalogSql=catalogHeadSql+" AND (i.qa_center_id IS NULL OR i.qa_center_id=?) ORDER BY i.item_id";
const classSql="SELECT r.id,r.center_id,r.version FROM running_classes r JOIN centers c ON c.id=r.center_id AND c.status='active' WHERE r.id=? AND r.center_id=? AND r.status IN ('ACTIVE','INACTIVE')";
const assignmentSql="SELECT running_class_id,center_id,version,item_ids_json FROM delivery_running_class_checklist_revisions WHERE running_class_id=? ORDER BY version DESC LIMIT 1";
function requireValue(value:unknown,code:string):asserts value{if(!value)throw new OpeningChecklistError(code);}
function actor(a:Actor){requireValue(isCanonicalId(a.userId),"INVALID_CHECKLIST_ACTOR");canonicalInstant(a.changedAt,"changedAt");}
function item(row:CatalogRow):ChecklistItemRevision{return Object.freeze({itemId:row.item_id,version:row.version,label:row.label,mode:row.mode,status:row.status});}
function assignment(row:AssignmentRow|undefined,centerId:string,runningClassId:string):ChecklistAssignment{
  if(!row)return Object.freeze({centerId,runningClassId,version:0,itemIds:Object.freeze([])});
  requireValue(row.center_id===centerId&&row.running_class_id===runningClassId,"ASSIGNMENT_SCOPE_MISMATCH");
  const ids:unknown=JSON.parse(row.item_ids_json);
  requireValue(Array.isArray(ids)&&ids.every((v:unknown)=>typeof v==="string"&&isCanonicalId(v))&&new Set(ids).size===ids.length,"INVALID_ASSIGNMENT_ITEMS");
  return Object.freeze({centerId,runningClassId,version:row.version,itemIds:Object.freeze(ids as string[])});
}
export class OpeningChecklistConfigurationStore{
  constructor(private readonly db:D1Database){}
  async readCatalog():Promise<readonly ChecklistItemRevision[]>{
    const result=await this.db.prepare(catalogSql).all<CatalogRow>();requireValue(result.success,"CHECKLIST_CATALOG_READ_FAILED");
    return Object.freeze(result.results.map(item));
  }
  private async readClassConfiguration(centerId:string,runningClassId:string){
    requireValue(isCanonicalId(centerId)&&isCanonicalId(runningClassId),"INVALID_CLASS_SCOPE");
    const [c,a,rows]=await this.db.batch<ClassRow|AssignmentRow|CatalogRow>([
      this.db.prepare(classSql).bind(runningClassId,centerId),
      this.db.prepare(assignmentSql).bind(runningClassId),
      this.db.prepare(centerCatalogSql).bind(centerId)]);
    requireValue(c?.success&&a?.success&&rows?.success,"CHECKLIST_CONFIGURATION_READ_FAILED");
    requireValue(c.results.length===1&&a.results.length<=1,"CHECKLIST_CLASS_SCOPE_INVALID");
    const klass=c.results[0] as ClassRow;
    requireValue(klass.id===runningClassId&&klass.center_id===centerId,"CHECKLIST_CLASS_SCOPE_INVALID");
    return {klass,assignment:assignment(a.results[0] as AssignmentRow|undefined,centerId,runningClassId),
      catalog:Object.freeze((rows.results as CatalogRow[]).map(item))};
  }
  async readAssignmentConfiguration(centerId:string,runningClassId:string){
    const {assignment,catalog}=await this.readClassConfiguration(centerId,runningClassId);
    return Object.freeze({assignment,catalog:Object.freeze(catalog.filter(i=>i.status==="PUBLISHED"||assignment.itemIds.includes(i.itemId)))});
  }
  async readAssignment(centerId:string,runningClassId:string):Promise<ChecklistAssignment>{
    return (await this.readClassConfiguration(centerId,runningClassId)).assignment;
  }
  async readRequirements(occurrence:ChecklistOccurrence){
    const state=await this.readClassConfiguration(occurrence.centerId,occurrence.runningClassId);
    requireValue(state.klass.version===occurrence.runningClassVersion,"STALE_CLASS_VERSION");
    return resolveChecklistSnapshot(occurrence,state.assignment,state.catalog);
  }
  /** Canonical create receipt and first immutable revision commit together.
   * Replay returns the original revision, not a later edited catalog head. */
  async createItem(input:Omit<ChecklistItemRevision,"itemId"|"version">,attribution:Actor,evidence:Readonly<{idempotencyKeyHash:string;requestFingerprint:string}>,guard:D1PreparedStatement,qaCenterId?:string){
    actor(attribution);
    requireValue(/^[0-9a-f]{64}$/.test(evidence.idempotencyKeyHash)&&/^[0-9a-f]{64}$/.test(evidence.requestFingerprint),"INVALID_CHECKLIST_CREATE_RECEIPT");
    const scope="delivery.checklist.create",itemId=createCanonicalId(),next=nextChecklistRevision(null,{...input,itemId},0);
    const receiptId=createCanonicalId(),result=JSON.stringify({actorId:attribution.userId,item:next});
    type ReplayRow=CatalogRow&{request_fingerprint:string;subject_id:string;result_json:string;actor_user_id:string};
    const insert=qaCenterId
      ? this.db.prepare("INSERT INTO delivery_qa_checklist_item_revisions(item_id,version,label,mode,status,actor_user_id,changed_at,qa_center_id) SELECT ?,1,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?)").bind(itemId,next.label,next.mode,next.status,attribution.userId,attribution.changedAt,qaCenterId,scope,evidence.idempotencyKeyHash)
      : this.db.prepare("INSERT INTO delivery_checklist_item_revisions(item_id,version,label,mode,status,actor_user_id,changed_at) SELECT ?,1,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?)").bind(itemId,next.label,next.mode,next.status,attribution.userId,attribution.changedAt,scope,evidence.idempotencyKeyHash);
    const statements=[guard,insert,
      this.db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1").bind(receiptId,scope,evidence.idempotencyKeyHash,evidence.requestFingerprint,itemId,result,attribution.changedAt),
      this.db.prepare("SELECT c.request_fingerprint,c.subject_id,c.result_json,i.item_id,i.version,i.label,i.mode,i.status,i.actor_user_id,i.qa_center_id FROM command_receipts c JOIN delivery_checklist_catalog_revisions i ON i.item_id=c.subject_id AND i.version=1 WHERE c.command_scope=? AND c.idempotency_key_hash=?").bind(scope,evidence.idempotencyKeyHash)];
    const results=await this.db.batch<ReplayRow>(statements);
    const [,write,receipt,read]=results;
    requireValue(results.length===4&&results.every(r=>r.success)&&write&&receipt&&read&&[0,1].includes(write.meta.changes)&&receipt.meta.changes===write.meta.changes&&read.results.length===1,"CHECKLIST_CREATE_WRITE_UNCONFIRMED");
    const row=read.results[0]!;
    requireValue(row.request_fingerprint===evidence.requestFingerprint&&row.actor_user_id===attribution.userId&&row.qa_center_id===(qaCenterId??null),"CHECKLIST_CREATE_REPLAY_CONFLICT");
    const original=item(row),stored:unknown=JSON.parse(row.result_json);
    requireValue(row.subject_id===original.itemId&&original.version===1&&JSON.stringify(stored)===JSON.stringify({actorId:attribution.userId,item:{itemId:original.itemId,label:original.label,mode:original.mode,status:original.status,version:1}}),"CHECKLIST_CREATE_RECEIPT_INVALID");
    requireValue(original.label===next.label&&original.mode===next.mode&&original.status===next.status&&(!write.meta.changes||original.itemId===itemId),"CHECKLIST_CREATE_REPLAY_CONFLICT");
    return Object.freeze({outcome:write.meta.changes===1?"CREATED" as const:"REPLAYED" as const,item:original});
  }
  async saveItem(input:Omit<ChecklistItemRevision,"version">,expectedVersion:number,attribution:Actor,guards:readonly D1PreparedStatement[]=[]){
    actor(attribution);requireValue(isCanonicalId(input.itemId),"INVALID_ITEM");
    const prior=await this.db.prepare("SELECT item_id,version,label,mode,status,qa_center_id FROM delivery_checklist_catalog_revisions WHERE item_id=? ORDER BY version DESC LIMIT 1").bind(input.itemId).all<CatalogRow>();
    requireValue(prior.success&&prior.results.length<=1,"CHECKLIST_CATALOG_READ_FAILED");
    const current=prior.results[0];
    const next=nextChecklistRevision(current?item(current):null,input,expectedVersion);
    const qaCenterId=current?.qa_center_id??null;
    const values=[next.itemId,next.version,next.label,next.mode,next.status,attribution.userId,attribution.changedAt] as const;
    const insert=qaCenterId
      ? this.db.prepare("INSERT INTO delivery_qa_checklist_item_revisions(item_id,version,label,mode,status,actor_user_id,changed_at,qa_center_id) VALUES(?,?,?,?,?,?,?,?)").bind(...values,qaCenterId)
      : this.db.prepare("INSERT INTO delivery_checklist_item_revisions(item_id,version,label,mode,status,actor_user_id,changed_at) VALUES(?,?,?,?,?,?,?)").bind(...values);
    const results=await this.db.batch<CatalogRow>([...guards,insert,
      this.db.prepare("SELECT item_id,version,label,mode,status,qa_center_id FROM delivery_checklist_catalog_revisions WHERE item_id=? AND version=?").bind(next.itemId,next.version)]);
    const [write,read]=results.slice(guards.length);
    requireValue(results.every(r=>r.success)&&write?.success&&write.meta.changes===1&&read?.success&&read.results.length===1,"CHECKLIST_ITEM_WRITE_UNCONFIRMED");
    const persisted=read.results[0]!,row=item(persisted);
    requireValue(persisted.qa_center_id===qaCenterId&&row.itemId===next.itemId&&row.version===next.version&&row.label===next.label&&row.mode===next.mode&&row.status===next.status,"CHECKLIST_ITEM_READBACK_MISMATCH");
    return row;
  }
  async saveAssignment(centerId:string,runningClassId:string,itemIds:readonly string[],expectedVersion:number,attribution:Actor,guards:readonly D1PreparedStatement[]=[]){
    actor(attribution);const state=await this.readClassConfiguration(centerId,runningClassId);
    const next=replaceChecklistAssignment(state.assignment,expectedVersion,itemIds,state.catalog);
    const results=await this.db.batch<AssignmentRow>([...guards,
      this.db.prepare("INSERT INTO delivery_running_class_checklist_revisions(running_class_id,center_id,version,item_ids_json,actor_user_id,changed_at) VALUES(?,?,?,?,?,?)").bind(next.runningClassId,next.centerId,next.version,JSON.stringify(next.itemIds),attribution.userId,attribution.changedAt),
      this.db.prepare("SELECT running_class_id,center_id,version,item_ids_json FROM delivery_running_class_checklist_revisions WHERE running_class_id=? AND version=?").bind(runningClassId,next.version)]);
    const [write,read]=results.slice(guards.length);
    requireValue(results.every(r=>r.success)&&write?.success&&write.meta.changes===1&&read?.success&&read.results.length===1,"CHECKLIST_ASSIGNMENT_WRITE_UNCONFIRMED");
    const row=assignment(read.results[0],centerId,runningClassId);
    requireValue(row.version===next.version&&JSON.stringify(row.itemIds)===JSON.stringify(next.itemIds),"CHECKLIST_ASSIGNMENT_READBACK_MISMATCH");
    return row;
  }
}
