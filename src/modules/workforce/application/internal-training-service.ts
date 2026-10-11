import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { AccessPrincipal, AccessResourceContext } from "../../access-control/domain/types";
import type {
  StaffQualification, TrainingAssignment, TrainingAssignmentDetail, TrainingAssignmentId,
  TrainingLesson, TrainingModule, TrainingModuleId, TrainingModuleVersion,
  TrainingModuleVersionId, TrainingReplayEvidence,
} from "../domain/internal-training";

export interface InternalTrainingAuthorizer {
  authorize(principal: AccessPrincipal, permissionKey: string, resource: AccessResourceContext): Promise<void>;
}

export interface TrainingDraftInput {
  title: string;
  summary?: string | null;
  track?: string | null;
  lessons: TrainingLesson[];
  assessmentThreshold?: number | null;
  requiresSignoff?: boolean;
  qualificationCode?: string | null;
  policyReference?: string | null;
}

export type TrainingAssignmentBrowseSort = "staff" | "training" | "status" | "assignedAt" | "updatedAt";
export interface TrainingAssignmentBrowseItem {
  assignment: TrainingAssignment;
  staffDisplayLabel: string;
  moduleKey: string;
  version: { id: TrainingModuleVersionId; versionNumber: number; title: string; requiresSignoff: boolean; assessmentThreshold: number | null };
  latestAssessment: { score: number; passed: boolean; attemptedAt: string } | null;
  signOff: { signedOffByUserId: CanonicalId<"access_user">; note: string | null; signedOffAt: string } | null;
}
export interface TrainingAssignmentBrowsePage {
  items: TrainingAssignmentBrowseItem[];
  page: { limit: number; offset: number; total: number; page: number; pageCount: number; hasPrevious: boolean; hasNext: boolean };
}

interface ModuleRow { id:string; module_key:string; status:"DRAFT"|"PUBLISHED"|"RETIRED"; created_at:string; updated_at:string }
interface VersionRow {
  id:string; module_id:string; version_number:number; status:"DRAFT"|"PUBLISHED";
  title:string; summary:string|null; track:string|null; lessons_json:string;
  assessment_threshold:number|null; requires_signoff:number; qualification_code:string|null;
  policy_reference:string|null; revision:number; published_at:string|null;
  created_at:string; updated_at:string;
}
interface AssignmentRow {
  id:string; staff_member_id:string; module_version_id:string;
  status:"ASSIGNED"|"IN_PROGRESS"|"COMPLETION_PENDING"|"COMPLETED";
  due_date:string|null; assignment_reason:string; assigned_at:string;
  completed_at:string|null; updated_at:string;
}
interface AssignmentBrowseRow extends AssignmentRow {
  staff_display_label:string; module_key:string; version_number:number; version_title:string; requires_signoff:number; assessment_threshold:number|null;
  assessment_score:number|null; assessment_passed:number|null; assessment_attempted_at:string|null;
  signed_off_by_user_id:string|null; signoff_note:string|null; signed_off_at:string|null;
}
interface QualificationRow {
  id:string; staff_member_id:string; qualification_code:string; source_assignment_id:string;
  status:"ACTIVE"|"EXPIRED"|"REVOKED"; granted_at:string; expires_at:string|null;
}

const CREATE_SCOPE="workforce.training.module.create";
const SAVE_SCOPE="workforce.training.module.save";
const PUBLISH_SCOPE="workforce.training.module.publish";
const ASSIGN_SCOPE="workforce.training.assignment.assign";
const LESSON_SCOPE="workforce.training.lesson.complete";
const ASSESS_SCOPE="workforce.training.assessment.submit";
const SIGNOFF_SCOPE="workforce.training.assignment.signoff";
const NEXT_DRAFT_SCOPE="workforce.training.module.next_draft";
const RETIRE_SCOPE="workforce.training.module.retire";
const REVOKE_SCOPE="workforce.training.qualification.revoke";

export class WorkforceInternalTrainingService {
  constructor(private readonly db:D1Database,private readonly authorizer:InternalTrainingAuthorizer,private readonly clock:()=>Date=()=>new Date()){}

  async listCatalog(principal:AccessPrincipal):Promise<TrainingModule[]> {
    await this.authorizer.authorize(principal,"workforce.training.view",{});
    const modules=await this.db.prepare(`SELECT id,module_key,status,created_at,updated_at FROM workforce_training_modules ORDER BY updated_at DESC,id`).all<ModuleRow>();
    const output:TrainingModule[]=[];
    for(const row of modules.results) output.push(await this.moduleWithVersions(row));
    return output;
  }

  async listAssignments(principal:AccessPrincipal,input:{limit?:number;offset?:number;query?:string|null;status?:TrainingAssignment["status"]|null;staffMemberId?:CanonicalId<"staff_member">|null;sort?:TrainingAssignmentBrowseSort;direction?:"asc"|"desc"}={}):Promise<TrainingAssignmentBrowsePage>{
    await this.authorizer.authorize(principal,"workforce.training.view",{});
    const limit=boundedInt(input.limit??25,1,100,"limit");
    const offset=boundedInt(input.offset??0,0,1_000_000,"offset");
    const query=optionalText(input.query,"query",160)?.toLocaleLowerCase("en-US")??null;
    const status=input.status??null;
    if(status&&!(["ASSIGNED","IN_PROGRESS","COMPLETION_PENDING","COMPLETED"] as const).includes(status))invalid("status is invalid");
    const sort=input.sort??"updatedAt";
    const orderColumns:Record<TrainingAssignmentBrowseSort,string>={staff:"s.display_label COLLATE NOCASE",training:"v.title COLLATE NOCASE",status:"a.status",assignedAt:"a.assigned_at",updatedAt:"a.updated_at"};
    if(!(sort in orderColumns))invalid("sort is invalid");
    const direction=input.direction??"desc"; if(direction!=="asc"&&direction!=="desc")invalid("direction is invalid");
    const where:string[]=[]; const params:unknown[]=[];
    if(status){where.push("a.status=?");params.push(status);}
    if(input.staffMemberId){where.push("a.staff_member_id=?");params.push(input.staffMemberId);}
    if(query){const like=`%${query}%`;where.push("(LOWER(s.display_label) LIKE ? OR LOWER(v.title) LIKE ? OR LOWER(m.module_key) LIKE ? OR LOWER(a.id) LIKE ?)");params.push(like,like,like,like);}
    const clause=where.length?`WHERE ${where.join(" AND ")}`:"";
    const base=`FROM workforce_training_assignments a JOIN workforce_staff_members s ON s.id=a.staff_member_id JOIN workforce_training_module_versions v ON v.id=a.module_version_id JOIN workforce_training_modules m ON m.id=v.module_id`;
    const count=await this.db.prepare(`SELECT COUNT(*) count ${base} ${clause}`).bind(...params).first<{count:number}>();
    const total=Number(count?.count??0);
    const rows=await this.db.prepare(`SELECT a.id,a.staff_member_id,a.module_version_id,a.status,a.due_date,a.assignment_reason,a.assigned_at,a.completed_at,a.updated_at,s.display_label staff_display_label,m.module_key,v.version_number,v.title version_title,v.requires_signoff,v.assessment_threshold,ar.score assessment_score,ar.passed assessment_passed,ar.attempted_at assessment_attempted_at,so.signed_off_by_user_id,so.note signoff_note,so.signed_off_at ${base} LEFT JOIN workforce_training_assessment_results ar ON ar.id=(SELECT x.id FROM workforce_training_assessment_results x WHERE x.assignment_id=a.id ORDER BY x.attempted_at DESC,x.id DESC LIMIT 1) LEFT JOIN workforce_training_signoffs so ON so.id=(SELECT x.id FROM workforce_training_signoffs x WHERE x.assignment_id=a.id ORDER BY x.signed_off_at DESC,x.id DESC LIMIT 1) ${clause} ORDER BY ${orderColumns[sort]} ${direction.toUpperCase()},a.id ${direction.toUpperCase()} LIMIT ? OFFSET ?`).bind(...params,limit,offset).all<AssignmentBrowseRow>();
    const items=rows.results.map((row):TrainingAssignmentBrowseItem=>({
      assignment:mapAssignment(row),staffDisplayLabel:row.staff_display_label,moduleKey:row.module_key,
      version:{id:parseCanonicalId<"workforce_training_module_version">(row.module_version_id),versionNumber:row.version_number,title:row.version_title,requiresSignoff:row.requires_signoff===1,assessmentThreshold:row.assessment_threshold},
      latestAssessment:row.assessment_attempted_at!==null?{score:Number(row.assessment_score),passed:row.assessment_passed===1,attemptedAt:row.assessment_attempted_at}:null,
      signOff:row.signed_off_at!==null&&row.signed_off_by_user_id?{signedOffByUserId:parseCanonicalId<"access_user">(row.signed_off_by_user_id),note:row.signoff_note,signedOffAt:row.signed_off_at}:null,
    }));
    const pageCount=total?Math.ceil(total/limit):0; const page=Math.floor(offset/limit)+1;
    return {items,page:{limit,offset,total,page,pageCount,hasPrevious:offset>0,hasNext:offset+items.length<total}};
  }

  async createDraft(context:RequestContext,principal:AccessPrincipal,input:{moduleKey:string;draft:TrainingDraftInput;replay:TrainingReplayEvidence}):Promise<TrainingModule>{
    await this.authorizer.authorize(principal,"workforce.training.manage",{}); validateReplay(input.replay);
    const replay=await this.replay<{moduleId:string}>(CREATE_SCOPE,input.replay); if(replay)return this.requiredModule(parseCanonicalId<"workforce_training_module">(replay.moduleId));
    const moduleId=createCanonicalId<"workforce_training_module">();
    const versionId=createCanonicalId<"workforce_training_module_version">();
    const at=this.now(); const draft=normalizeDraft(input.draft); const moduleKey=slug(input.moduleKey);
    const result={moduleId,versionId};
    const event=createAuditEvent(context,"WORKFORCE_TRAINING_MODULE_CREATED","workforce_training_module",moduleId,{moduleKey,versionId},{type:"user",id:principal.userId},at);
    const statements=[
      this.db.prepare(`INSERT INTO workforce_training_modules(id,module_key,status,created_by_user_id,created_at,updated_at) VALUES(?,?,'DRAFT',?,?,?)`).bind(moduleId,moduleKey,principal.userId,at,at),
      insertVersion(this.db,versionId,moduleId,1,draft,at),
      audit(this.db,event),
      receipt(this.db,CREATE_SCOPE,input.replay,moduleId,result,at),
    ];
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(cause){mapWrite(cause);}
    return this.requiredModule(moduleId);
  }

  async saveDraft(context:RequestContext,principal:AccessPrincipal,versionId:TrainingModuleVersionId,input:{expectedRevision:number;draft:TrainingDraftInput;replay:TrainingReplayEvidence}):Promise<TrainingModuleVersion>{
    await this.authorizer.authorize(principal,"workforce.training.manage",{}); validateReplay(input.replay);
    const prior=await this.replay<{versionId:string}>(SAVE_SCOPE,input.replay); if(prior)return this.requiredVersion(parseCanonicalId<"workforce_training_module_version">(prior.versionId));
    const current=await this.requiredVersion(versionId); if(current.status!=="DRAFT")immutable();
    const module=await this.requiredModule(current.moduleId); if(module.status==="RETIRED")invalidState("Retired TrainingModule drafts are immutable");
    if(current.revision!==positiveInt(input.expectedRevision,"expectedRevision"))stale();
    const draft=normalizeDraft(input.draft); const at=this.now(); const nextRevision=current.revision+1;
    const event=createAuditEvent(context,"WORKFORCE_TRAINING_DRAFT_SAVED","workforce_training_module_version",versionId,{moduleId:current.moduleId,revision:nextRevision},{type:"user",id:principal.userId},at);
    const result={versionId};
    const mutation=this.db.prepare(`UPDATE workforce_training_module_versions SET title=?,summary=?,track=?,lessons_json=?,assessment_threshold=?,requires_signoff=?,qualification_code=?,policy_reference=?,revision=?,updated_at=? WHERE id=? AND status='DRAFT' AND revision=?`).bind(draft.title,draft.summary,draft.track,JSON.stringify(draft.lessons),draft.assessmentThreshold,draft.requiresSignoff?1:0,draft.qualificationCode,draft.policyReference,nextRevision,at,versionId,current.revision);
    const guard=`EXISTS(SELECT 1 FROM workforce_training_module_versions WHERE id=? AND status='DRAFT' AND revision=? AND updated_at=?)`;
    const results=await new D1AtomicWriter(this.db).commit([mutation,conditionalAudit(this.db,event,guard,[versionId,nextRevision,at]),conditionalReceipt(this.db,SAVE_SCOPE,input.replay,versionId,result,at,guard,[versionId,nextRevision,at])]);
    if(Number(results[0]?.meta.changes??0)!==1)stale();
    return this.requiredVersion(versionId);
  }

  async publish(context:RequestContext,principal:AccessPrincipal,versionId:TrainingModuleVersionId,input:{expectedRevision:number;replay:TrainingReplayEvidence}):Promise<TrainingModuleVersion>{
    await this.authorizer.authorize(principal,"workforce.training.manage",{}); validateReplay(input.replay);
    const prior=await this.replay<{versionId:string}>(PUBLISH_SCOPE,input.replay); if(prior)return this.requiredVersion(parseCanonicalId<"workforce_training_module_version">(prior.versionId));
    const current=await this.requiredVersion(versionId); if(current.status!=="DRAFT")immutable();
    const module=await this.requiredModule(current.moduleId); if(module.status==="RETIRED")invalidState("Retired TrainingModule cannot publish a draft");
    if(current.revision!==positiveInt(input.expectedRevision,"expectedRevision"))stale(); validatePublishable(current);
    const at=this.now(); const event=createAuditEvent(context,"WORKFORCE_TRAINING_VERSION_PUBLISHED","workforce_training_module_version",versionId,{moduleId:current.moduleId,versionNumber:current.versionNumber},{type:"user",id:principal.userId},at);
    const publish=this.db.prepare(`UPDATE workforce_training_module_versions SET status='PUBLISHED',published_at=?,published_by_user_id=?,updated_at=? WHERE id=? AND status='DRAFT' AND revision=?`).bind(at,principal.userId,at,versionId,current.revision);
    const modulePublish=this.db.prepare(`UPDATE workforce_training_modules SET status='PUBLISHED',updated_at=? WHERE id=?`).bind(at,current.moduleId);
    const guard=`EXISTS(SELECT 1 FROM workforce_training_module_versions WHERE id=? AND status='PUBLISHED' AND published_at=?)`;
    const results=await new D1AtomicWriter(this.db).commit([
      publish,modulePublish,
      conditionalAudit(this.db,event,guard,[versionId,at]),
      conditionalReceipt(this.db,PUBLISH_SCOPE,input.replay,versionId,{versionId},at,guard,[versionId,at]),
    ]);
    if(Number(results[0]?.meta.changes??0)!==1)stale();
    return this.requiredVersion(versionId);
  }

  async createNextDraft(context:RequestContext,principal:AccessPrincipal,moduleId:TrainingModuleId,input:{replay:TrainingReplayEvidence}):Promise<TrainingModuleVersion>{
    await this.authorizer.authorize(principal,"workforce.training.manage",{}); validateReplay(input.replay);
    const prior=await this.replay<{versionId:string}>(NEXT_DRAFT_SCOPE,input.replay); if(prior)return this.requiredVersion(parseCanonicalId<"workforce_training_module_version">(prior.versionId));
    const module=await this.requiredModule(moduleId); if(module.status==="RETIRED")invalidState("Retired TrainingModule cannot open a new draft");
    if(module.versions.some((version)=>version.status==="DRAFT"))conflict("TrainingModule already has an active draft");
    const base=module.versions.find((version)=>version.status==="PUBLISHED"); if(!base)invalidState("A published TrainingModuleVersion is required before opening the next draft");
    const id=createCanonicalId<"workforce_training_module_version">(); const at=this.now(); const versionNumber=Math.max(...module.versions.map((version)=>version.versionNumber))+1;
    const draft=normalizeDraft({title:base.title,summary:base.summary,track:base.track,lessons:base.lessons,assessmentThreshold:base.assessmentThreshold,requiresSignoff:base.requiresSignoff,qualificationCode:base.qualificationCode,policyReference:base.policyReference});
    const event=createAuditEvent(context,"WORKFORCE_TRAINING_NEXT_DRAFT_CREATED","workforce_training_module_version",id,{moduleId,versionNumber,sourceVersionId:base.id},{type:"user",id:principal.userId},at);
    try{await new D1AtomicWriter(this.db).commit([insertVersion(this.db,id,moduleId,versionNumber,draft,at),this.db.prepare(`UPDATE workforce_training_modules SET updated_at=? WHERE id=? AND status!='RETIRED'`).bind(at,moduleId),audit(this.db,event),receipt(this.db,NEXT_DRAFT_SCOPE,input.replay,id,{versionId:id},at)]);}catch(cause){mapWrite(cause);}
    return this.requiredVersion(id);
  }

  async retireModule(context:RequestContext,principal:AccessPrincipal,moduleId:TrainingModuleId,input:{reason:string;replay:TrainingReplayEvidence}):Promise<TrainingModule>{
    await this.authorizer.authorize(principal,"workforce.training.manage",{}); validateReplay(input.replay);
    const prior=await this.replay<{moduleId:string}>(RETIRE_SCOPE,input.replay); if(prior)return this.requiredModule(parseCanonicalId<"workforce_training_module">(prior.moduleId));
    const module=await this.requiredModule(moduleId); if(module.status==="RETIRED")invalidState("TrainingModule is already retired");
    const reason=text(input.reason,"reason",500); const at=this.now();
    const event=createAuditEvent(context,"WORKFORCE_TRAINING_MODULE_RETIRED","workforce_training_module",moduleId,{reason},{type:"user",id:principal.userId},at);
    const mutation=this.db.prepare(`UPDATE workforce_training_modules SET status='RETIRED',updated_at=? WHERE id=? AND status!='RETIRED'`).bind(at,moduleId);
    const guard=`EXISTS(SELECT 1 FROM workforce_training_modules WHERE id=? AND status='RETIRED' AND updated_at=?)`;
    const results=await new D1AtomicWriter(this.db).commit([mutation,conditionalAudit(this.db,event,guard,[moduleId,at]),conditionalReceipt(this.db,RETIRE_SCOPE,input.replay,moduleId,{moduleId},at,guard,[moduleId,at])]);
    if(Number(results[0]?.meta.changes??0)!==1)stale(); return this.requiredModule(moduleId);
  }

  async revokeQualification(context:RequestContext,principal:AccessPrincipal,qualificationId:CanonicalId<"workforce_staff_qualification">,input:{reason:string;replay:TrainingReplayEvidence}):Promise<StaffQualification>{
    await this.authorizer.authorize(principal,"workforce.training.manage",{}); validateReplay(input.replay);
    const prior=await this.replay<{qualificationId:string}>(REVOKE_SCOPE,input.replay); if(prior)return this.requiredQualification(parseCanonicalId<"workforce_staff_qualification">(prior.qualificationId));
    const current=await this.requiredQualification(qualificationId); if(current.status!=="ACTIVE")invalidState("Only ACTIVE qualification can be revoked");
    const reason=text(input.reason,"reason",500); const at=this.now();
    const event=createAuditEvent(context,"WORKFORCE_TRAINING_QUALIFICATION_REVOKED","workforce_staff_qualification",qualificationId,{staffMemberId:current.staffMemberId,qualificationCode:current.qualificationCode,sourceAssignmentId:current.sourceAssignmentId,reason},{type:"user",id:principal.userId},at);
    const mutation=this.db.prepare(`UPDATE workforce_staff_qualifications SET status='REVOKED',revoked_at=?,revoked_by_user_id=?,revocation_reason=? WHERE id=? AND status='ACTIVE'`).bind(at,principal.userId,reason,qualificationId);
    const guard=`EXISTS(SELECT 1 FROM workforce_staff_qualifications WHERE id=? AND status='REVOKED' AND revoked_at=?)`;
    const results=await new D1AtomicWriter(this.db).commit([mutation,conditionalAudit(this.db,event,guard,[qualificationId,at]),conditionalReceipt(this.db,REVOKE_SCOPE,input.replay,qualificationId,{qualificationId},at,guard,[qualificationId,at])]);
    if(Number(results[0]?.meta.changes??0)!==1)stale(); return this.requiredQualification(qualificationId);
  }

  async assign(context:RequestContext,principal:AccessPrincipal,input:{staffMemberId:CanonicalId<"staff_member">;moduleVersionId:TrainingModuleVersionId;dueDate?:string|null;reason:string;replay:TrainingReplayEvidence}):Promise<TrainingAssignmentDetail>{
    await this.authorizer.authorize(principal,"workforce.training.manage",{}); validateReplay(input.replay);
    const prior=await this.replay<{assignmentId:string}>(ASSIGN_SCOPE,input.replay); if(prior)return this.assignmentDetail(parseCanonicalId<"workforce_training_assignment">(prior.assignmentId));
    await this.requireActiveStaff(input.staffMemberId); const version=await this.requiredVersion(input.moduleVersionId); if(version.status!=="PUBLISHED")notPublished();
    const module=await this.requiredModule(version.moduleId); if(module.status==="RETIRED")invalidState("Retired TrainingModule cannot receive new assignments");
    const id=createCanonicalId<"workforce_training_assignment">(); const at=this.now();
    const due=input.dueDate===undefined||input.dueDate===null?null:isoDate(input.dueDate,"dueDate"); const reason=text(input.reason,"reason",500);
    const event=createAuditEvent(context,"WORKFORCE_TRAINING_ASSIGNED","workforce_training_assignment",id,{staffMemberId:input.staffMemberId,moduleVersionId:input.moduleVersionId,dueDate:due,reason},{type:"user",id:principal.userId},at);
    try{await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`INSERT INTO workforce_training_assignments(id,staff_member_id,module_version_id,status,due_date,assignment_reason,assigned_by_user_id,assigned_at,updated_at) VALUES(?,?,?,'ASSIGNED',?,?,?,?,?)`).bind(id,input.staffMemberId,input.moduleVersionId,due,reason,principal.userId,at,at),
      audit(this.db,event),receipt(this.db,ASSIGN_SCOPE,input.replay,id,{assignmentId:id},at),
    ]);}catch(cause){mapWrite(cause);}
    return this.assignmentDetail(id);
  }

  async listStaffAssignments(principal:AccessPrincipal,staffMemberId:CanonicalId<"staff_member">):Promise<TrainingAssignmentDetail[]>{
    await this.authorizer.authorize(principal,"workforce.training.view",{targetStaffMemberId:staffMemberId});
    return this.assignmentDetailsForStaff(staffMemberId);
  }

  async listSelf(principal:AccessPrincipal):Promise<{assignments:TrainingAssignmentDetail[];qualifications:StaffQualification[]}>{
    const staffMemberId=requireStaff(principal);
    await this.authorizer.authorize(principal,"workforce.training.view_self",{targetStaffMemberId:staffMemberId});
    return {assignments:await this.assignmentDetailsForStaff(staffMemberId),qualifications:await this.qualificationsForStaff(staffMemberId)};
  }

  async completeLesson(context:RequestContext,principal:AccessPrincipal,assignmentId:TrainingAssignmentId,input:{lessonKey:string;replay:TrainingReplayEvidence}):Promise<TrainingAssignmentDetail>{
    const staffMemberId=requireStaff(principal); await this.authorizer.authorize(principal,"workforce.training.progress_self",{targetStaffMemberId:staffMemberId}); validateReplay(input.replay);
    const prior=await this.replay<{assignmentId:string}>(LESSON_SCOPE,input.replay); if(prior){const replayedId=parseCanonicalId<"workforce_training_assignment">(prior.assignmentId),replayed=await this.assignmentDetail(replayedId);requireOwn(replayed.assignment,staffMemberId);await this.reconcileCompletion(context,principal,replayedId);return this.assignmentDetail(replayedId);}
    const detail=await this.assignmentDetail(assignmentId); requireOwn(detail.assignment,staffMemberId); if(detail.assignment.status==="COMPLETED")immutableAssignment();
    const lessonKey=text(input.lessonKey,"lessonKey",120); if(!detail.version.lessons.some((lesson)=>lesson.key===lessonKey))invalid("lessonKey is not part of the assigned ModuleVersion");
    const at=this.now(); const event=createAuditEvent(context,"WORKFORCE_TRAINING_LESSON_COMPLETED","workforce_training_assignment",assignmentId,{lessonKey,moduleVersionId:detail.version.id},{type:"user",id:principal.userId},at);
    const insert=this.db.prepare(`INSERT OR IGNORE INTO workforce_training_lesson_completions(assignment_id,lesson_key,completed_by_user_id,completed_at) VALUES(?,?,?,?)`).bind(assignmentId,lessonKey,principal.userId,at);
    const guard=`EXISTS(SELECT 1 FROM workforce_training_lesson_completions WHERE assignment_id=? AND lesson_key=? AND completed_at=?)`;
    try{await new D1AtomicWriter(this.db).commit([
      insert,
      this.db.prepare(`UPDATE workforce_training_assignments SET status=CASE WHEN status='ASSIGNED' THEN 'IN_PROGRESS' ELSE status END,updated_at=? WHERE id=? AND status!='COMPLETED'`).bind(at,assignmentId),
      conditionalAudit(this.db,event,guard,[assignmentId,lessonKey,at]),
      receipt(this.db,LESSON_SCOPE,input.replay,assignmentId,{assignmentId},at),
    ]);}catch(cause){const won=await this.replay<{assignmentId:string}>(LESSON_SCOPE,input.replay);if(!won)mapWrite(cause);const wonId=parseCanonicalId<"workforce_training_assignment">(won.assignmentId),wonDetail=await this.assignmentDetail(wonId);requireOwn(wonDetail.assignment,staffMemberId);await this.reconcileCompletion(context,principal,wonId);return this.assignmentDetail(wonId);}
    await this.reconcileCompletion(context,principal,assignmentId);
    return this.assignmentDetail(assignmentId);
  }

  async submitAssessment(context:RequestContext,principal:AccessPrincipal,assignmentId:TrainingAssignmentId,input:{score:number;replay:TrainingReplayEvidence}):Promise<TrainingAssignmentDetail>{
    const staffMemberId=requireStaff(principal); await this.authorizer.authorize(principal,"workforce.training.progress_self",{targetStaffMemberId:staffMemberId}); validateReplay(input.replay);
    const prior=await this.replay<{assignmentId:string}>(ASSESS_SCOPE,input.replay); if(prior){const replayedId=parseCanonicalId<"workforce_training_assignment">(prior.assignmentId),replayed=await this.assignmentDetail(replayedId);requireOwn(replayed.assignment,staffMemberId);await this.reconcileCompletion(context,principal,replayedId);return this.assignmentDetail(replayedId);}
    const detail=await this.assignmentDetail(assignmentId); requireOwn(detail.assignment,staffMemberId); if(detail.assignment.status==="COMPLETED")immutableAssignment();
    const threshold=detail.version.assessmentThreshold; if(threshold===null)invalid("This ModuleVersion has no scored assessment");
    const score=boundedInt(input.score,0,100,"score"); const passed=score>=threshold; const id=createCanonicalId<"workforce_training_assessment_result">(); const at=this.now();
    const event=createAuditEvent(context,"WORKFORCE_TRAINING_ASSESSMENT_SUBMITTED","workforce_training_assessment_result",id,{assignmentId,score,passed,threshold},{type:"user",id:principal.userId},at);
    try{await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`INSERT INTO workforce_training_assessment_results(id,assignment_id,score,passed,attempted_by_user_id,attempted_at) VALUES(?,?,?,?,?,?)`).bind(id,assignmentId,score,passed?1:0,principal.userId,at),
      this.db.prepare(`UPDATE workforce_training_assignments SET status=CASE WHEN status='ASSIGNED' THEN 'IN_PROGRESS' ELSE status END,updated_at=? WHERE id=? AND status!='COMPLETED'`).bind(at,assignmentId),
      audit(this.db,event),receipt(this.db,ASSESS_SCOPE,input.replay,assignmentId,{assignmentId,assessmentResultId:id},at),
    ]);}catch(cause){const won=await this.replay<{assignmentId:string}>(ASSESS_SCOPE,input.replay);if(!won)mapWrite(cause);const wonId=parseCanonicalId<"workforce_training_assignment">(won.assignmentId),wonDetail=await this.assignmentDetail(wonId);requireOwn(wonDetail.assignment,staffMemberId);await this.reconcileCompletion(context,principal,wonId);return this.assignmentDetail(wonId);}
    await this.reconcileCompletion(context,principal,assignmentId);
    return this.assignmentDetail(assignmentId);
  }

  async signOff(context:RequestContext,principal:AccessPrincipal,assignmentId:TrainingAssignmentId,input:{note?:string|null;replay:TrainingReplayEvidence}):Promise<TrainingAssignmentDetail>{
    await this.authorizer.authorize(principal,"workforce.training.signoff",{}); validateReplay(input.replay);
    const prior=await this.replay<{assignmentId:string}>(SIGNOFF_SCOPE,input.replay); if(prior)return this.assignmentDetail(parseCanonicalId<"workforce_training_assignment">(prior.assignmentId));
    await this.reconcileCompletion(context,principal,assignmentId); const detail=await this.assignmentDetail(assignmentId);
    if(!detail.version.requiresSignoff)invalid("This ModuleVersion does not require supervisory sign-off");
    if(principal.staffMemberId===detail.assignment.staffMemberId)forbidden("Staff cannot sign off their own training assignment");
    if(detail.assignment.status!=="COMPLETION_PENDING")invalidState("Assignment is not ready for sign-off");
    const id=createCanonicalId<"workforce_training_signoff">(); const at=this.now(); const note=optionalText(input.note,"note",1000);
    const event=createAuditEvent(context,"WORKFORCE_TRAINING_SIGNED_OFF","workforce_training_assignment",assignmentId,{signOffId:id,staffMemberId:detail.assignment.staffMemberId,moduleVersionId:detail.version.id,qualificationCode:detail.version.qualificationCode},{type:"user",id:principal.userId},at);
    const result={assignmentId,signOffId:id};
    const statements:D1PreparedStatement[]=[
      this.db.prepare(`INSERT INTO workforce_training_signoffs(id,assignment_id,signed_off_by_user_id,note,signed_off_at) VALUES(?,?,?,?,?)`).bind(id,assignmentId,principal.userId,note,at),
      this.db.prepare(`UPDATE workforce_training_assignments SET status='COMPLETED',completed_at=?,updated_at=? WHERE id=? AND status='COMPLETION_PENDING'`).bind(at,at,assignmentId),
    ];
    if(detail.version.qualificationCode) statements.push(qualificationInsert(this.db,detail.assignment.staffMemberId,detail.version.qualificationCode,assignmentId,principal.userId,at));
    statements.push(audit(this.db,event),receipt(this.db,SIGNOFF_SCOPE,input.replay,assignmentId,result,at));
    try{const results=await new D1AtomicWriter(this.db).commit(statements); if(Number(results[1]?.meta.changes??0)!==1)stale();}catch(cause){mapWrite(cause);}
    return this.assignmentDetail(assignmentId);
  }

  private async reconcileCompletion(context:RequestContext,principal:AccessPrincipal,assignmentId:TrainingAssignmentId):Promise<void>{
    const detail=await this.assignmentDetail(assignmentId); if(detail.assignment.status==="COMPLETED")return;
    const lessonsReady=detail.completedLessonKeys.length===detail.version.lessons.length;
    const assessmentReady=detail.version.assessmentThreshold===null||detail.latestAssessment?.passed===true;
    if(!lessonsReady||!assessmentReady)return;
    const target=detail.version.requiresSignoff?"COMPLETION_PENDING":"COMPLETED"; if(detail.assignment.status===target)return;
    const at=this.now(); const event=createAuditEvent(context,target==="COMPLETED"?"WORKFORCE_TRAINING_COMPLETED":"WORKFORCE_TRAINING_COMPLETION_PENDING","workforce_training_assignment",assignmentId,{staffMemberId:detail.assignment.staffMemberId,moduleVersionId:detail.version.id,qualificationCode:detail.version.qualificationCode},{type:"user",id:principal.userId},at);
    const priorStatus=detail.assignment.status;
    const mutation=this.db.prepare(`UPDATE workforce_training_assignments SET status=?,completed_at=CASE WHEN ?='COMPLETED' THEN ? ELSE completed_at END,updated_at=? WHERE id=? AND status=?`).bind(target,target,at,at,assignmentId,priorStatus);
    const guard=`EXISTS(SELECT 1 FROM workforce_training_assignments WHERE id=? AND status=? AND updated_at=?)`;
    const statements:D1PreparedStatement[]=[mutation];
    if(target==="COMPLETED"&&detail.version.qualificationCode)statements.push(conditionalQualificationInsert(this.db,detail.assignment.staffMemberId,detail.version.qualificationCode,assignmentId,principal.userId,at,guard,[assignmentId,target,at]));
    statements.push(conditionalAudit(this.db,event,guard,[assignmentId,target,at]));
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(cause){mapWrite(cause);}
  }

  private async requiredModule(id:TrainingModuleId):Promise<TrainingModule>{
    const row=await this.db.prepare(`SELECT id,module_key,status,created_at,updated_at FROM workforce_training_modules WHERE id=?`).bind(id).first<ModuleRow>();
    if(!row)notFound("TrainingModule was not found"); return this.moduleWithVersions(row);
  }

  private async moduleWithVersions(row:ModuleRow):Promise<TrainingModule>{
    const versions=await this.db.prepare(`SELECT * FROM workforce_training_module_versions WHERE module_id=? ORDER BY version_number DESC,id`).bind(row.id).all<VersionRow>();
    return {id:parseCanonicalId<"workforce_training_module">(row.id),moduleKey:row.module_key,status:row.status,createdAt:row.created_at,updatedAt:row.updated_at,versions:versions.results.map(mapVersion)};
  }

  private async requiredVersion(id:TrainingModuleVersionId):Promise<TrainingModuleVersion>{
    const row=await this.db.prepare(`SELECT * FROM workforce_training_module_versions WHERE id=?`).bind(id).first<VersionRow>();
    if(!row)notFound("TrainingModuleVersion was not found"); return mapVersion(row);
  }

  private async assignmentDetailsForStaff(staffMemberId:CanonicalId<"staff_member">):Promise<TrainingAssignmentDetail[]>{
    const rows=await this.db.prepare(`SELECT * FROM workforce_training_assignments WHERE staff_member_id=? ORDER BY CASE status WHEN 'COMPLETION_PENDING' THEN 0 WHEN 'IN_PROGRESS' THEN 1 WHEN 'ASSIGNED' THEN 2 ELSE 3 END,due_date,assigned_at DESC,id`).bind(staffMemberId).all<AssignmentRow>();
    const output:TrainingAssignmentDetail[]=[]; for(const row of rows.results)output.push(await this.assignmentDetailFromRow(row)); return output;
  }

  private async assignmentDetail(id:TrainingAssignmentId):Promise<TrainingAssignmentDetail>{
    const row=await this.db.prepare(`SELECT * FROM workforce_training_assignments WHERE id=?`).bind(id).first<AssignmentRow>();
    if(!row)notFound("TrainingAssignment was not found"); return this.assignmentDetailFromRow(row);
  }

  private async assignmentDetailFromRow(row:AssignmentRow):Promise<TrainingAssignmentDetail>{
    const version=await this.requiredVersion(parseCanonicalId<"workforce_training_module_version">(row.module_version_id));
    const [lessons,assessment,signOff,qualification]=await Promise.all([
      this.db.prepare(`SELECT lesson_key FROM workforce_training_lesson_completions WHERE assignment_id=? ORDER BY completed_at,lesson_key`).bind(row.id).all<{lesson_key:string}>(),
      this.db.prepare(`SELECT score,passed,attempted_at FROM workforce_training_assessment_results WHERE assignment_id=? ORDER BY attempted_at DESC,id DESC LIMIT 1`).bind(row.id).first<{score:number;passed:number;attempted_at:string}>(),
      this.db.prepare(`SELECT signed_off_by_user_id,note,signed_off_at FROM workforce_training_signoffs WHERE assignment_id=?`).bind(row.id).first<{signed_off_by_user_id:string;note:string|null;signed_off_at:string}>(),
      this.db.prepare(`SELECT id,staff_member_id,qualification_code,source_assignment_id,status,granted_at,expires_at FROM workforce_staff_qualifications WHERE source_assignment_id=?`).bind(row.id).first<QualificationRow>(),
    ]);
    return {
      assignment:mapAssignment(row),version,completedLessonKeys:lessons.results.map((item)=>item.lesson_key),
      latestAssessment:assessment?{score:assessment.score,passed:assessment.passed===1,attemptedAt:assessment.attempted_at}:null,
      signOff:signOff?{signedOffByUserId:parseCanonicalId<"access_user">(signOff.signed_off_by_user_id),note:signOff.note,signedOffAt:signOff.signed_off_at}:null,
      qualification:qualification?mapQualification(qualification):null,
    };
  }

  private async qualificationsForStaff(staffMemberId:CanonicalId<"staff_member">):Promise<StaffQualification[]>{
    const rows=await this.db.prepare(`SELECT id,staff_member_id,qualification_code,source_assignment_id,status,granted_at,expires_at FROM workforce_staff_qualifications WHERE staff_member_id=? ORDER BY granted_at DESC,id`).bind(staffMemberId).all<QualificationRow>();
    return rows.results.map(mapQualification);
  }

  private async requiredQualification(id:CanonicalId<"workforce_staff_qualification">):Promise<StaffQualification>{
    const row=await this.db.prepare(`SELECT id,staff_member_id,qualification_code,source_assignment_id,status,granted_at,expires_at FROM workforce_staff_qualifications WHERE id=?`).bind(id).first<QualificationRow>();
    if(!row)notFound("StaffQualification was not found"); return mapQualification(row);
  }

  private async requireActiveStaff(id:CanonicalId<"staff_member">):Promise<void>{
    const row=await this.db.prepare(`SELECT status FROM workforce_staff_members WHERE id=?`).bind(id).first<{status:string}>();
    if(!row)notFound("StaffMember was not found"); if(row.status!=="active")invalidState("Training can only be assigned to active StaffMembers");
  }

  private async replay<T>(scope:string,evidence:TrainingReplayEvidence):Promise<T|null>{
    const row=await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(scope,evidence.idempotencyKeyHash).first<{request_fingerprint:string;result_json:string}>();
    if(!row)return null; if(row.request_fingerprint!==evidence.requestFingerprint)idempotencyConflict();
    try{return JSON.parse(row.result_json) as T;}catch{idempotencyConflict();}
  }

  private now():string{return this.clock().toISOString();}
}

function mapVersion(row:VersionRow):TrainingModuleVersion{
  return {id:parseCanonicalId<"workforce_training_module_version">(row.id),moduleId:parseCanonicalId<"workforce_training_module">(row.module_id),versionNumber:row.version_number,status:row.status,title:row.title,summary:row.summary,track:row.track,lessons:parseLessons(row.lessons_json),assessmentThreshold:row.assessment_threshold,requiresSignoff:row.requires_signoff===1,qualificationCode:row.qualification_code,policyReference:row.policy_reference,revision:row.revision,publishedAt:row.published_at,createdAt:row.created_at,updatedAt:row.updated_at};
}

function mapAssignment(row:AssignmentRow):TrainingAssignment{
  return {id:parseCanonicalId<"workforce_training_assignment">(row.id),staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),moduleVersionId:parseCanonicalId<"workforce_training_module_version">(row.module_version_id),status:row.status,dueDate:row.due_date,assignmentReason:row.assignment_reason,assignedAt:row.assigned_at,completedAt:row.completed_at,updatedAt:row.updated_at};
}

function mapQualification(row:QualificationRow):StaffQualification{
  return {id:parseCanonicalId<"workforce_staff_qualification">(row.id),staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),qualificationCode:row.qualification_code,sourceAssignmentId:parseCanonicalId<"workforce_training_assignment">(row.source_assignment_id),status:row.status,grantedAt:row.granted_at,expiresAt:row.expires_at};
}

function normalizeDraft(input:TrainingDraftInput):Required<Omit<TrainingDraftInput,"summary"|"track"|"assessmentThreshold"|"qualificationCode"|"policyReference">>&{
  summary:string|null;track:string|null;assessmentThreshold:number|null;qualificationCode:string|null;policyReference:string|null;
}{
  if(!Array.isArray(input.lessons)||input.lessons.length<1||input.lessons.length>50)invalid("lessons must contain 1-50 items");
  const seen=new Set<string>();
  const lessons=input.lessons.map((item,index)=>{
    if(!item||typeof item!=="object")invalid(`lessons[${index}] is invalid`);
    const key=slug(item.key); if(seen.has(key))invalid("lesson keys must be unique"); seen.add(key);
    const kind=item.kind; if(kind!=="READ"&&kind!=="CHECKLIST"&&kind!=="QUIZ")invalid("lesson kind is invalid");
    const estimatedMinutes=item.estimatedMinutes===null?null:boundedInt(item.estimatedMinutes,1,480,"estimatedMinutes");
    return {key,title:text(item.title,"lesson title",160),kind,estimatedMinutes};
  });
  const threshold=input.assessmentThreshold===undefined||input.assessmentThreshold===null?null:boundedInt(input.assessmentThreshold,0,100,"assessmentThreshold");
  return {title:text(input.title,"title",160),summary:optionalText(input.summary,"summary",2000),track:optionalText(input.track,"track",120),lessons,assessmentThreshold:threshold,requiresSignoff:Boolean(input.requiresSignoff),qualificationCode:optionalCode(input.qualificationCode),policyReference:optionalText(input.policyReference,"policyReference",500)};
}

function parseLessons(value:string):TrainingLesson[]{
  let parsed:unknown; try{parsed=JSON.parse(value);}catch{integrity("Training lessons JSON is invalid");}
  if(!Array.isArray(parsed))integrity("Training lessons must be an array");
  return parsed.map((raw,index)=>{
    if(!raw||typeof raw!=="object"||Array.isArray(raw))integrity(`Training lesson ${index} is invalid`);
    const item=raw as Record<string,unknown>; const kind=item.kind;
    if(kind!=="READ"&&kind!=="CHECKLIST"&&kind!=="QUIZ")integrity("Training lesson kind is invalid");
    if(typeof item.key!=="string"||typeof item.title!=="string")integrity("Training lesson identity is invalid");
    const estimated=item.estimatedMinutes;
    if(estimated!==null&&typeof estimated!=="number")integrity("Training lesson duration is invalid");
    return {key:item.key,title:item.title,kind,estimatedMinutes:estimated};
  });
}

function insertVersion(db:D1Database,id:TrainingModuleVersionId,moduleId:TrainingModuleId,versionNumber:number,draft:ReturnType<typeof normalizeDraft>,at:string):D1PreparedStatement{
  return db.prepare(`INSERT INTO workforce_training_module_versions(id,module_id,version_number,status,title,summary,track,lessons_json,assessment_threshold,requires_signoff,qualification_code,policy_reference,revision,created_at,updated_at) VALUES(?,?,?,'DRAFT',?,?,?,?,?,?,?,?,1,?,?)`).bind(id,moduleId,versionNumber,draft.title,draft.summary,draft.track,JSON.stringify(draft.lessons),draft.assessmentThreshold,draft.requiresSignoff?1:0,draft.qualificationCode,draft.policyReference,at,at);
}

function qualificationInsert(db:D1Database,staffMemberId:CanonicalId<"staff_member">,code:string,assignmentId:TrainingAssignmentId,userId:CanonicalId<"access_user">,at:string):D1PreparedStatement{
  return db.prepare(`INSERT OR IGNORE INTO workforce_staff_qualifications(id,staff_member_id,qualification_code,source_assignment_id,status,granted_by_user_id,granted_at) VALUES(?,?,?,?,'ACTIVE',?,?)`).bind(createCanonicalId<"workforce_staff_qualification">(),staffMemberId,code,assignmentId,userId,at);
}

function conditionalQualificationInsert(db:D1Database,staffMemberId:CanonicalId<"staff_member">,code:string,assignmentId:TrainingAssignmentId,userId:CanonicalId<"access_user">,at:string,predicate:string,args:unknown[]):D1PreparedStatement{
  return db.prepare(`INSERT OR IGNORE INTO workforce_staff_qualifications(id,staff_member_id,qualification_code,source_assignment_id,status,granted_by_user_id,granted_at) SELECT ?,?,?,?,'ACTIVE',?,? WHERE ${predicate}`).bind(createCanonicalId<"workforce_staff_qualification">(),staffMemberId,code,assignmentId,userId,at,...args);
}

function receipt(db:D1Database,scope:string,evidence:TrainingReplayEvidence,subjectId:CanonicalId,result:unknown,at:string):D1PreparedStatement{
  return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId(),scope,evidence.idempotencyKeyHash,evidence.requestFingerprint,subjectId,JSON.stringify(result),at);
}

function conditionalReceipt(db:D1Database,scope:string,evidence:TrainingReplayEvidence,subjectId:CanonicalId,result:unknown,at:string,predicate:string,args:unknown[]):D1PreparedStatement{
  return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE ${predicate}`).bind(createCanonicalId(),scope,evidence.idempotencyKeyHash,evidence.requestFingerprint,subjectId,JSON.stringify(result),at,...args);
}

function audit(db:D1Database,event:ReturnType<typeof createAuditEvent>):D1PreparedStatement{
  return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion);
}

function conditionalAudit(db:D1Database,event:ReturnType<typeof createAuditEvent>,predicate:string,args:unknown[]):D1PreparedStatement{
  return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${predicate}`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,...args);
}

function validatePublishable(version:TrainingModuleVersion):void{
  if(version.lessons.length<1)invalid("A ModuleVersion requires at least one lesson before publish");
  if(version.qualificationCode&&version.qualificationCode.length>120)invalid("qualificationCode is invalid");
}
function validateReplay(value:TrainingReplayEvidence):void{if(!/^[0-9a-f]{64}$/.test(value.idempotencyKeyHash)||!/^[0-9a-f]{64}$/.test(value.requestFingerprint))invalid("Training replay evidence is invalid");}
function requireStaff(principal:AccessPrincipal):CanonicalId<"staff_member">{if(!principal.staffMemberId)forbidden("A linked StaffMember is required");return principal.staffMemberId;}
function requireOwn(assignment:TrainingAssignment,staffId:CanonicalId<"staff_member">):void{if(assignment.staffMemberId!==staffId)forbidden("TrainingAssignment does not belong to the authenticated StaffMember");}
function slug(value:string):string{const result=text(value,"code",120).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"");if(!result)invalid("code is invalid");return result;}
function optionalCode(value:unknown):string|null{const result=optionalText(value,"qualificationCode",120);if(result!==null&&!/^[A-Z0-9][A-Z0-9_.:-]*$/.test(result))invalid("qualificationCode must use canonical uppercase code syntax");return result;}
function text(value:unknown,field:string,max:number):string{if(typeof value!=="string")invalid(`${field} must be a string`);const result=value.trim();if(!result||result.length>max)invalid(`${field} must contain 1-${max} characters`);return result;}
function optionalText(value:unknown,field:string,max:number):string|null{if(value===undefined||value===null||value==="")return null;if(typeof value!=="string")invalid(`${field} must be a string or null`);const result=value.trim();if(result.length>max)invalid(`${field} is too long`);return result||null;}
function positiveInt(value:unknown,field:string):number{return boundedInt(value,1,Number.MAX_SAFE_INTEGER,field);}
function boundedInt(value:unknown,min:number,max:number,field:string):number{if(!Number.isSafeInteger(value)||Number(value)<min||Number(value)>max)invalid(`${field} must be an integer between ${min} and ${max}`);return Number(value);}
function isoDate(value:unknown,field:string):string{const result=text(value,field,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(result)||Number.isNaN(Date.parse(`${result}T00:00:00Z`)))invalid(`${field} must use YYYY-MM-DD`);return result;}

function mapWrite(cause:unknown):never{
  if(cause instanceof DomainError)throw cause; const message=String(cause);
  if(message.includes("WORKFORCE_TRAINING_PUBLISHED_VERSION_IMMUTABLE"))immutable();
  if(message.includes("WORKFORCE_TRAINING_ASSIGNMENT_VERSION_NOT_PUBLISHED"))notPublished();
  if(message.includes("UNIQUE constraint failed: command_receipts"))idempotencyConflict();
  if(message.includes("UNIQUE constraint failed"))conflict("Training command conflicts with existing canonical state");
  throw cause;
}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.WorkforceTrainingInvalidInput,message,category:"validation",httpStatus:400});}
function invalidState(message:string):never{throw new DomainError({code:ErrorCode.WorkforceTrainingInvalidState,message,category:"conflict",httpStatus:409});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.WorkforceTrainingConflict,message,category:"conflict",httpStatus:409});}
function stale():never{throw new DomainError({code:ErrorCode.WorkforceTrainingStaleRevision,message:"Training draft or assignment changed concurrently",category:"conflict",httpStatus:409});}
function immutable():never{throw new DomainError({code:ErrorCode.WorkforceTrainingImmutable,message:"Published training content is immutable",category:"conflict",httpStatus:409});}
function immutableAssignment():never{throw new DomainError({code:ErrorCode.WorkforceTrainingImmutable,message:"Completed TrainingAssignment is immutable",category:"conflict",httpStatus:409});}
function notPublished():never{throw new DomainError({code:ErrorCode.WorkforceTrainingInvalidState,message:"TrainingAssignment requires an exact PUBLISHED ModuleVersion",category:"conflict",httpStatus:409});}
function idempotencyConflict():never{throw new DomainError({code:ErrorCode.WorkforceTrainingIdempotencyConflict,message:"Idempotency key was reused with a different training command",category:"conflict",httpStatus:409});}
function notFound(message:string):never{throw new DomainError({code:ErrorCode.WorkforceTrainingNotFound,message,category:"not_found",httpStatus:404});}
function forbidden(message:string):never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message,category:"forbidden",httpStatus:403});}
function integrity(message:string):never{throw new DomainError({code:ErrorCode.Internal,message,category:"internal",httpStatus:500});}
