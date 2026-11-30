/** PAP-2439 / PAP-761, Epic PAP-759. Internal Core configuration repository.
 * Transport/service must separately prove HO catalog or BO Center write permission.
 * A repository read failure is never a verified empty assignment.
 * Local rehearsal schema is not yet a deployed migration.
 */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {canonicalInstant} from "../domain/occurrence";
import {nextChecklistRevision,replaceChecklistAssignment,resolveChecklistSnapshot,
  OpeningChecklistError,type ChecklistItemRevision,type ChecklistAssignment,type ChecklistOccurrence} from "../domain/opening-checklist-contract";

type CatalogRow={item_id:string;version:number;label:string;mode:ChecklistItemRevision["mode"];status:ChecklistItemRevision["status"]};
type AssignmentRow={running_class_id:string;center_id:string;version:number;item_ids_json:string};
type ClassRow={id:string;center_id:string;version:number};
type Actor=Readonly<{userId:string;changedAt:string}>;
const catalogSql="SELECT i.item_id,i.version,i.label,i.mode,i.status FROM delivery_checklist_item_revisions i WHERE i.version=(SELECT MAX(x.version) FROM delivery_checklist_item_revisions x WHERE x.item_id=i.item_id) ORDER BY i.item_id";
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
      this.db.prepare(catalogSql)]);
    requireValue(c?.success&&a?.success&&rows?.success,"CHECKLIST_CONFIGURATION_READ_FAILED");
    requireValue(c.results.length===1&&a.results.length<=1,"CHECKLIST_CLASS_SCOPE_INVALID");
    const klass=c.results[0] as ClassRow;
    requireValue(klass.id===runningClassId&&klass.center_id===centerId,"CHECKLIST_CLASS_SCOPE_INVALID");
    return {klass,assignment:assignment(a.results[0] as AssignmentRow|undefined,centerId,runningClassId),
      catalog:Object.freeze((rows.results as CatalogRow[]).map(item))};
  }
  async readAssignment(centerId:string,runningClassId:string):Promise<ChecklistAssignment>{
    return (await this.readClassConfiguration(centerId,runningClassId)).assignment;
  }
  async readRequirements(occurrence:ChecklistOccurrence){
    const state=await this.readClassConfiguration(occurrence.centerId,occurrence.runningClassId);
    requireValue(state.klass.version===occurrence.runningClassVersion,"STALE_CLASS_VERSION");
    return resolveChecklistSnapshot(occurrence,state.assignment,state.catalog);
  }
  async saveItem(input:Omit<ChecklistItemRevision,"version">,expectedVersion:number,attribution:Actor){
    actor(attribution);requireValue(isCanonicalId(input.itemId),"INVALID_ITEM");
    const prior=await this.db.prepare("SELECT item_id,version,label,mode,status FROM delivery_checklist_item_revisions WHERE item_id=? ORDER BY version DESC LIMIT 1").bind(input.itemId).all<CatalogRow>();
    requireValue(prior.success&&prior.results.length<=1,"CHECKLIST_CATALOG_READ_FAILED");
    const current=prior.results[0];
    const next=nextChecklistRevision(current?item(current):null,input,expectedVersion);
    const [write,read]=await this.db.batch<CatalogRow>([
      this.db.prepare("INSERT INTO delivery_checklist_item_revisions(item_id,version,label,mode,status,actor_user_id,changed_at) VALUES(?,?,?,?,?,?,?)").bind(next.itemId,next.version,next.label,next.mode,next.status,attribution.userId,attribution.changedAt),
      this.db.prepare("SELECT item_id,version,label,mode,status FROM delivery_checklist_item_revisions WHERE item_id=? AND version=?").bind(next.itemId,next.version)]);
    requireValue(write?.success&&write.meta.changes===1&&read?.success&&read.results.length===1,"CHECKLIST_ITEM_WRITE_UNCONFIRMED");
    const row=item(read.results[0]!);requireValue(JSON.stringify(row)===JSON.stringify(item({item_id:next.itemId,version:next.version,label:next.label,mode:next.mode,status:next.status})),"CHECKLIST_ITEM_READBACK_MISMATCH");return row;
  }
  async saveAssignment(centerId:string,runningClassId:string,itemIds:readonly string[],expectedVersion:number,attribution:Actor){
    actor(attribution);const state=await this.readClassConfiguration(centerId,runningClassId);
    const next=replaceChecklistAssignment(state.assignment,expectedVersion,itemIds,state.catalog);
    const [write,read]=await this.db.batch<AssignmentRow>([
      this.db.prepare("INSERT INTO delivery_running_class_checklist_revisions(running_class_id,center_id,version,item_ids_json,actor_user_id,changed_at) VALUES(?,?,?,?,?,?)").bind(next.runningClassId,next.centerId,next.version,JSON.stringify(next.itemIds),attribution.userId,attribution.changedAt),
      this.db.prepare("SELECT running_class_id,center_id,version,item_ids_json FROM delivery_running_class_checklist_revisions WHERE running_class_id=? AND version=?").bind(runningClassId,next.version)]);
    requireValue(write?.success&&write.meta.changes===1&&read?.success&&read.results.length===1,"CHECKLIST_ASSIGNMENT_WRITE_UNCONFIRMED");
    const row=assignment(read.results[0],centerId,runningClassId);
    requireValue(row.version===next.version&&JSON.stringify(row.itemIds)===JSON.stringify(next.itemIds),"CHECKLIST_ASSIGNMENT_READBACK_MISMATCH");
    return row;
  }
}
