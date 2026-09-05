import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {receipt,replay,validateReplay,optionalText} from "../../participation/application/participation-support";
import type {PinoriaLearningEvidenceProvider} from "../../participation/application/pinoria-learning-evidence-provider";
import {companionProgressionRuleSnapshot,isCompanionProgressionRuleSatisfied,resolveCompanionProgressionRule} from "./pinoria-companion-progression-rules";

type Replay={idempotencyKeyHash:string;requestFingerprint:string};
interface WalletRow{balance:number;version:number;}
interface CompanionRow{id:string;student_profile_id:string;status:string;materialization_level:number;state:string;stage_feed_count:number;readiness_rule_key:string|null;version:number;species_metadata_json:string;}
interface GrantRow{id:string;resource_ledger_id:string;balance_after:number;}
interface CredentialRow{id:string;awarded_at:string;}
export interface FruitGrantResult{grantEventId:CanonicalId<"pinoria_fruit_grant_event">;ledgerId:CanonicalId<"pinoria_resource_ledger">;fruitBalanceAfter:number;}
export interface WaterSigilResult{credentialId:CanonicalId<"pinoria_competency_credential">;awardedAt:string;}
export interface CompanionFeedResult{feedEventId:CanonicalId<"pinoria_companion_feed_event">;ledgerId:CanonicalId<"pinoria_resource_ledger">;companionId:CanonicalId<"pinoria_companion">;fruitBalanceAfter:number;materializationLevel:number;stageFeedCount:number;state:"GROWING"|"READY_FOR_RITUAL";readinessRuleKey:string|null;}

export class PinoriaCompanionReadinessService{
  constructor(private readonly db:D1Database,private readonly evidence:Pick<PinoriaLearningEvidenceProvider,"activeDiary">,private readonly clock:()=>Date=()=>new Date()){}

  async state(studentProfileId:CanonicalId<"student_profile">){
    const wallet=await this.wallet(studentProfileId),sigil=await this.db.prepare(`SELECT id,awarded_at FROM pinoria_competency_credentials WHERE student_profile_id=? AND credential_key='WATER_SIGIL'`).bind(studentProfileId).first<{id:string;awarded_at:string}>();
    const companions=(await this.db.prepare(`SELECT c.id,c.student_profile_id,c.status,p.materialization_level,p.state,p.stage_feed_count,p.readiness_rule_key,p.version FROM pinoria_companions c JOIN pinoria_companion_progression p ON p.companion_id=c.id WHERE c.student_profile_id=? AND c.status='ACTIVE' ORDER BY c.acquired_at,c.id`).bind(studentProfileId).all<CompanionRow>()).results;
    return{fruitBalance:wallet?.balance??0,waterSigil:sigil?{credentialId:parseCanonicalId<"pinoria_competency_credential">(sigil.id),awardedAt:sigil.awarded_at}:null,companions:companions.map(projectCompanion)};
  }
  async grantFruit(context:RequestContext,input:Replay&{studentProfileId:CanonicalId<"student_profile">;classroomDiaryId:CanonicalId<"classroom_diary">}):Promise<FruitGrantResult>{
    validateReplay(input);const prior=await replay<FruitGrantResult>(this.db,"pinoria.fruit.grant",input);if(prior)return prior;
    const fact=await this.evidence.activeDiary(input.classroomDiaryId);if(!fact||fact.studentProfileId!==input.studentProfileId)evidenceInvalid();
    const existing=await this.existingGrant(input.studentProfileId,input.classroomDiaryId);if(existing)return this.receiptForExistingGrant(input,existing);
    const at=this.clock().toISOString(),grantEventId=createCanonicalId<"pinoria_fruit_grant_event">(),ledgerId=createCanonicalId<"pinoria_resource_ledger">();
    const ensure=this.db.prepare(`INSERT OR IGNORE INTO pinoria_resource_wallets(student_profile_id,resource_type,balance,version,last_mutation_id,created_at,updated_at) VALUES(?,'FRUIT',0,1,NULL,?,?)`).bind(input.studentProfileId,at,at);
    const update=this.db.prepare(`UPDATE pinoria_resource_wallets SET balance=balance+1,version=version+1,last_mutation_id=?,updated_at=? WHERE student_profile_id=? AND resource_type='FRUIT'`).bind(ledgerId,at,input.studentProfileId);
    const ledger=this.db.prepare(`INSERT INTO pinoria_resource_ledger(id,student_profile_id,resource_type,delta,reason,reference_type,reference_id,balance_after,created_at) SELECT ?,?,'FRUIT',1,'LEARNING_EVIDENCE','CLASSROOM_DIARY',?,w.balance,? FROM pinoria_resource_wallets w WHERE w.student_profile_id=? AND w.resource_type='FRUIT' AND w.last_mutation_id=?`).bind(ledgerId,input.studentProfileId,input.classroomDiaryId,at,input.studentProfileId,ledgerId);
    const event=this.db.prepare(`INSERT INTO pinoria_fruit_grant_events(id,student_profile_id,amount,resource_ledger_id,source_classroom_diary_id,granted_at) VALUES(?,?,1,?,?,?)`).bind(grantEventId,input.studentProfileId,ledgerId,input.classroomDiaryId,at);
    const audit=this.audit(context,"PINORIA_FRUIT_GRANTED","pinoria_fruit_grant_event",grantEventId,{studentProfileId:input.studentProfileId,classroomDiaryId:input.classroomDiaryId,amount:1},at);
    try{await this.db.batch([ensure,update,ledger,event,audit,this.grantReceipt(input,grantEventId,ledgerId,at)]);}catch(error){const raced=await replay<FruitGrantResult>(this.db,"pinoria.fruit.grant",input);if(raced)return raced;const duplicate=await this.existingGrant(input.studentProfileId,input.classroomDiaryId);if(duplicate)return this.receiptForExistingGrant(input,duplicate);mapReadinessError(error);}
    return(await replay<FruitGrantResult>(this.db,"pinoria.fruit.grant",input))??stateConflict("Fruit grant receipt was not committed");
  }

  async awardWaterSigil(context:RequestContext,input:Replay&{studentProfileId:CanonicalId<"student_profile">;classroomDiaryId:CanonicalId<"classroom_diary">;assessedByStaffId:CanonicalId<"staff_member">;assessmentNote?:string|null}):Promise<WaterSigilResult>{
    validateReplay(input);const prior=await replay<WaterSigilResult>(this.db,"pinoria.water_sigil.award",input);if(prior)return prior;
    const fact=await this.evidence.activeDiary(input.classroomDiaryId);if(!fact||fact.studentProfileId!==input.studentProfileId)evidenceInvalid();
    const existing=await this.existingSigil(input.studentProfileId);if(existing)return this.receiptForExistingSigil(input,existing);
    const credentialId=createCanonicalId<"pinoria_competency_credential">(),at=this.clock().toISOString(),note=optionalText(input.assessmentNote,2000),result:WaterSigilResult={credentialId,awardedAt:at};
    const credential=this.db.prepare(`INSERT INTO pinoria_competency_credentials(id,student_profile_id,credential_key,source_classroom_diary_id,assessed_by_staff_id,assessment_note,awarded_at) VALUES(?,?,'WATER_SIGIL',?,?,?,?)`).bind(credentialId,input.studentProfileId,input.classroomDiaryId,input.assessedByStaffId,note,at);
    const credentialKeys=new Set(await this.credentialKeys(input.studentProfileId));credentialKeys.add('WATER_SIGIL');
    const growing=await this.growingCompanions(input.studentProfileId);
    const readyUpdates=growing.flatMap((companion)=>{const rule=resolveCompanionProgressionRule(JSON.parse(companion.species_metadata_json) as Record<string,unknown>,companion.materialization_level);if(!rule||!isCompanionProgressionRuleSatisfied(rule,companion.stage_feed_count,credentialKeys))return[];const snapshot=JSON.stringify(companionProgressionRuleSnapshot(rule));return[this.db.prepare(`UPDATE pinoria_companion_progression SET state='READY_FOR_RITUAL',readiness_rule_key=?,readiness_rule_snapshot_json=?,updated_at=?,version=version+1 WHERE companion_id=? AND version=? AND state='GROWING'`).bind(rule.ruleKey,snapshot,at,companion.id,companion.version)];});
    const audit=this.audit(context,"PINORIA_WATER_SIGIL_AWARDED","pinoria_competency_credential",credentialId,{studentProfileId:input.studentProfileId,classroomDiaryId:input.classroomDiaryId,assessedByStaffId:input.assessedByStaffId},at);
    try{await this.db.batch([credential,...readyUpdates,audit,receipt(this.db,"pinoria.water_sigil.award",input,credentialId,result as unknown as Record<string,unknown>,at)]);}catch(error){const raced=await replay<WaterSigilResult>(this.db,"pinoria.water_sigil.award",input);if(raced)return raced;const duplicate=await this.existingSigil(input.studentProfileId);if(duplicate)return this.receiptForExistingSigil(input,duplicate);mapReadinessError(error);}
    return result;
  }
  async feedCompanion(context:RequestContext,input:Replay&{studentProfileId:CanonicalId<"student_profile">;centerId:CanonicalId<"center">;companionId:CanonicalId<"pinoria_companion">}):Promise<CompanionFeedResult>{
    validateReplay(input);const prior=await replay<CompanionFeedResult>(this.db,"pinoria.companion.feed",input);if(prior)return prior;
    const visits=await this.db.prepare(`SELECT id,center_id FROM student_visits WHERE student_profile_id=? AND checked_out_at IS NULL ORDER BY checked_in_at DESC,id DESC LIMIT 2`).bind(input.studentProfileId).all<{id:string;center_id:string}>();if(visits.results.length!==1||visits.results[0]!.center_id!==input.centerId)visitRequired();const visit=visits.results[0]!;
    const companion=await this.companion(input.companionId);if(!companion||companion.student_profile_id!==input.studentProfileId||companion.status!=="ACTIVE")feedUnavailable("Selected Companion is unavailable for this learner");
    const rule=resolveCompanionProgressionRule(JSON.parse(companion.species_metadata_json) as Record<string,unknown>,companion.materialization_level);if(!rule)readinessUndefined();if(companion.state!=="GROWING")feedUnavailable("Companion is already ready for ritual");
    const limit=rule.fruitRequired;if(limit<=0)feedUnavailable("Current Companion transition does not accept Fruit feeding");if(companion.stage_feed_count>=limit)feedUnavailable("Required stage feeds are already complete");
    const wallet=await this.wallet(input.studentProfileId);if(!wallet||wallet.balance<1)insufficientFruit();
    const stageFeedNumber=companion.stage_feed_count+1,at=this.clock().toISOString(),feedEventId=createCanonicalId<"pinoria_companion_feed_event">(),ledgerId=createCanonicalId<"pinoria_resource_ledger">(),visitId=parseCanonicalId<"student_visit">(visit.id);
    const credentials=new Set(await this.credentialKeys(input.studentProfileId));
    const ready=isCompanionProgressionRuleSatisfied(rule,stageFeedNumber,credentials);
    const snapshot=ready?JSON.stringify(companionProgressionRuleSnapshot(rule)):null;
    const walletUpdate=this.db.prepare(`UPDATE pinoria_resource_wallets SET balance=balance-1,version=version+1,last_mutation_id=?,updated_at=? WHERE student_profile_id=? AND resource_type='FRUIT' AND balance>=1 AND EXISTS(SELECT 1 FROM student_visits v WHERE v.id=? AND v.student_profile_id=? AND v.center_id=? AND v.checked_out_at IS NULL) AND 1=(SELECT count(*) FROM student_visits v2 WHERE v2.student_profile_id=? AND v2.checked_out_at IS NULL)`).bind(ledgerId,at,input.studentProfileId,visitId,input.studentProfileId,input.centerId,input.studentProfileId);
    const ledger=this.db.prepare(`INSERT INTO pinoria_resource_ledger(id,student_profile_id,resource_type,delta,reason,reference_type,reference_id,balance_after,created_at) SELECT ?,?,'FRUIT',-1,'COMPANION_FEED','COMPANION_FEED_EVENT',?,w.balance,? FROM pinoria_resource_wallets w WHERE w.student_profile_id=? AND w.resource_type='FRUIT' AND w.last_mutation_id=?`).bind(ledgerId,input.studentProfileId,feedEventId,at,input.studentProfileId,ledgerId);
    const feed=this.db.prepare(`INSERT INTO pinoria_companion_feed_events(id,student_profile_id,companion_id,visit_id,materialization_level,stage_feed_number,resource_ledger_id,fed_at) SELECT ?,?,?,?,?,?,?,? FROM pinoria_resource_ledger l WHERE l.id=?`).bind(feedEventId,input.studentProfileId,input.companionId,visitId,companion.materialization_level,stageFeedNumber,ledgerId,at,ledgerId);
    const progression=this.db.prepare(`UPDATE pinoria_companion_progression SET stage_feed_count=?,state=?,readiness_rule_key=?,readiness_rule_snapshot_json=?,updated_at=?,version=version+1 WHERE companion_id=? AND version=? AND materialization_level=? AND state='GROWING' AND stage_feed_count=? AND EXISTS(SELECT 1 FROM pinoria_companion_feed_events f WHERE f.id=? AND f.resource_ledger_id=?)`).bind(stageFeedNumber,ready?'READY_FOR_RITUAL':'GROWING',ready?rule.ruleKey:null,snapshot,at,input.companionId,companion.version,companion.materialization_level,companion.stage_feed_count,feedEventId,ledgerId);
    try{await this.db.batch([walletUpdate,ledger,feed,progression,this.feedAudit(context,feedEventId,at),this.feedReceipt(input,feedEventId,ledgerId,input.companionId,at)]);}catch(error){const raced=await replay<CompanionFeedResult>(this.db,"pinoria.companion.feed",input);if(raced)return raced;mapReadinessError(error);}
    return(await replay<CompanionFeedResult>(this.db,"pinoria.companion.feed",input))??stateConflict("Companion feed receipt was not committed");
  }

  private wallet(studentProfileId:CanonicalId<"student_profile">){return this.db.prepare(`SELECT balance,version FROM pinoria_resource_wallets WHERE student_profile_id=? AND resource_type='FRUIT'`).bind(studentProfileId).first<WalletRow>();}
  private async credentialKeys(studentProfileId:CanonicalId<"student_profile">){return (await this.db.prepare(`SELECT credential_key FROM pinoria_competency_credentials WHERE student_profile_id=?`).bind(studentProfileId).all<{credential_key:string}>()).results.map(x=>x.credential_key);}
  private async growingCompanions(studentProfileId:CanonicalId<"student_profile">){return (await this.db.prepare(`SELECT c.id,c.student_profile_id,c.status,p.materialization_level,p.state,p.stage_feed_count,p.readiness_rule_key,p.version,s.metadata_json species_metadata_json FROM pinoria_companions c JOIN pinoria_companion_progression p ON p.companion_id=c.id JOIN pinoria_companion_species s ON s.id=c.species_id WHERE c.student_profile_id=? AND c.status='ACTIVE' AND p.state='GROWING'`).bind(studentProfileId).all<CompanionRow>()).results;}
  private companion(companionId:CanonicalId<"pinoria_companion">){return this.db.prepare(`SELECT c.id,c.student_profile_id,c.status,p.materialization_level,p.state,p.stage_feed_count,p.readiness_rule_key,p.version,s.metadata_json species_metadata_json FROM pinoria_companions c JOIN pinoria_companion_progression p ON p.companion_id=c.id JOIN pinoria_companion_species s ON s.id=c.species_id WHERE c.id=?`).bind(companionId).first<CompanionRow>();}
  private existingGrant(studentProfileId:CanonicalId<"student_profile">,diaryId:CanonicalId<"classroom_diary">){return this.db.prepare(`SELECT g.id,g.resource_ledger_id,l.balance_after FROM pinoria_fruit_grant_events g JOIN pinoria_resource_ledger l ON l.id=g.resource_ledger_id WHERE g.student_profile_id=? AND g.source_classroom_diary_id=?`).bind(studentProfileId,diaryId).first<GrantRow>();}
  private existingSigil(studentProfileId:CanonicalId<"student_profile">){return this.db.prepare(`SELECT id,awarded_at FROM pinoria_competency_credentials WHERE student_profile_id=? AND credential_key='WATER_SIGIL'`).bind(studentProfileId).first<CredentialRow>();}
  private async receiptForExistingGrant(input:Replay,row:GrantRow):Promise<FruitGrantResult>{
    const result:FruitGrantResult={grantEventId:parseCanonicalId<"pinoria_fruit_grant_event">(row.id),ledgerId:parseCanonicalId<"pinoria_resource_ledger">(row.resource_ledger_id),fruitBalanceAfter:row.balance_after};
    try{await this.db.batch([receipt(this.db,"pinoria.fruit.grant",input,result.grantEventId,result as unknown as Record<string,unknown>,this.clock().toISOString())]);}catch(error){const prior=await replay<FruitGrantResult>(this.db,"pinoria.fruit.grant",input);if(prior)return prior;mapReadinessError(error);}return result;
  }
  private async receiptForExistingSigil(input:Replay,row:CredentialRow):Promise<WaterSigilResult>{
    const result:WaterSigilResult={credentialId:parseCanonicalId<"pinoria_competency_credential">(row.id),awardedAt:row.awarded_at};
    try{await this.db.batch([receipt(this.db,"pinoria.water_sigil.award",input,result.credentialId,result as unknown as Record<string,unknown>,this.clock().toISOString())]);}catch(error){const prior=await replay<WaterSigilResult>(this.db,"pinoria.water_sigil.award",input);if(prior)return prior;mapReadinessError(error);}return result;
  }
  private grantReceipt(input:Replay,grantEventId:CanonicalId<"pinoria_fruit_grant_event">,ledgerId:CanonicalId<"pinoria_resource_ledger">,at:string){
    return this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,'pinoria.fruit.grant',?,?,?,json_object('grantEventId',?,'ledgerId',?,'fruitBalanceAfter',l.balance_after),? FROM pinoria_resource_ledger l WHERE l.id=?`).bind(createCanonicalId<"command_receipt">(),input.idempotencyKeyHash,input.requestFingerprint,grantEventId,grantEventId,ledgerId,at,ledgerId);
  }
  private feedReceipt(input:Replay,feedEventId:CanonicalId<"pinoria_companion_feed_event">,ledgerId:CanonicalId<"pinoria_resource_ledger">,companionId:CanonicalId<"pinoria_companion">,at:string){
    return this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,'pinoria.companion.feed',?,?,?,json_object('feedEventId',?,'ledgerId',?,'companionId',?,'fruitBalanceAfter',l.balance_after,'materializationLevel',f.materialization_level,'stageFeedCount',p.stage_feed_count,'state',p.state,'readinessRuleKey',p.readiness_rule_key),? FROM pinoria_companion_feed_events f JOIN pinoria_resource_ledger l ON l.id=f.resource_ledger_id JOIN pinoria_companion_progression p ON p.companion_id=f.companion_id WHERE f.id=? AND l.id=? AND p.companion_id=?`).bind(createCanonicalId<"command_receipt">(),input.idempotencyKeyHash,input.requestFingerprint,feedEventId,feedEventId,ledgerId,companionId,at,feedEventId,ledgerId,companionId);
  }
  private feedAudit(context:RequestContext,feedEventId:CanonicalId<"pinoria_companion_feed_event">,at:string){
    const event=createAuditEvent(context,"PINORIA_COMPANION_FRUIT_FED","pinoria_companion_feed_event",feedEventId,{},undefined,at);
    return this.db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,json_object('studentProfileId',f.student_profile_id,'companionId',f.companion_id,'visitId',f.visit_id,'materializationLevel',f.materialization_level,'stageFeedCountBefore',f.stage_feed_number-1,'stageFeedCountAfter',p.stage_feed_count,'stateBefore','GROWING','stateAfter',p.state,'readinessRuleKey',p.readiness_rule_key,'fruitBalanceAfter',l.balance_after),? FROM pinoria_companion_feed_events f JOIN pinoria_resource_ledger l ON l.id=f.resource_ledger_id JOIN pinoria_companion_progression p ON p.companion_id=f.companion_id WHERE f.id=?`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,event.schemaVersion,feedEventId);
  }
  private audit(context:RequestContext,action:string,type:string,id:CanonicalId,payload:Record<string,unknown>,at:string){return new AuditRepository(this.db).prepareAppend(createAuditEvent(context,action,type,id,payload,undefined,at));}
}

function projectCompanion(row:CompanionRow){return{companionId:parseCanonicalId<"pinoria_companion">(row.id),materializationLevel:row.materialization_level,state:row.state,stageFeedCount:row.stage_feed_count,readinessRuleKey:row.readiness_rule_key,version:row.version};}
function evidenceInvalid():never{throw new DomainError({code:ErrorCode.PinoriaReadinessEvidenceInvalid,message:"Active learning evidence does not belong to this learner",category:"conflict",httpStatus:409});}
function insufficientFruit():never{throw new DomainError({code:ErrorCode.PinoriaFruitInsufficient,message:"Learner does not have enough Fruit",category:"conflict",httpStatus:409});}
function visitRequired():never{throw new DomainError({code:ErrorCode.PinoriaCompanionFeedUnavailable,message:"An OPEN Visit is required to feed a Companion",category:"conflict",httpStatus:409});}
function feedUnavailable(message:string):never{throw new DomainError({code:ErrorCode.PinoriaCompanionFeedUnavailable,message,category:"conflict",httpStatus:409});}
function readinessUndefined():never{throw new DomainError({code:ErrorCode.PinoriaCompanionReadinessUndefined,message:"Next Companion materialization readiness rule is undefined",category:"conflict",httpStatus:409});}
function stateConflict(message:string):never{throw new DomainError({code:ErrorCode.PinoriaCompanionReadinessConflict,message,category:"conflict",httpStatus:409});}
function mapReadinessError(error:unknown):never{const text=String(error);if(text.includes("PINORIA_READINESS_EVIDENCE_INVALID"))evidenceInvalid();if(text.includes("PINORIA_COMPANION_FEED")||text.includes("PINORIA_WATER_SIGIL")||text.includes("PINORIA_FRUIT_GRANT")||text.includes("UNIQUE constraint failed")||text.includes("FOREIGN KEY"))stateConflict("Companion readiness state conflicted with canonical history");throw error;}
